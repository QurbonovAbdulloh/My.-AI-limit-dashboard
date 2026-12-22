// Does the work when Refresh (or Test read) is clicked, so it keeps going
// even if the popup closes. Nothing runs on a timer: only a click starts it.

import { readUsage } from './reader.js';

const LOG_LIMIT = 80;

async function getInstallId() {
  const { installId } = await chrome.storage.local.get('installId');
  if (installId) return installId;
  const id = crypto.randomUUID();                  // random, says nothing about you
  await chrome.storage.local.set({ installId: id });
  return id;
}

const setStage = (stage) => chrome.storage.session.set({ running: !!stage, stage: stage || '', stageAt: Date.now() });
const STUCK_MS = 2 * 60 * 1000;   // a refresh never takes this long, so an older flag is left over

async function postReading(settings, body) {
  const url = `${settings.dashboardUrl.replace(/\/+$/, '')}/api/readings`;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json', 'X-Extension-Key': settings.secretKey },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return { outcome: 'unreachable', detail: e.message };
  }
  if (res.status === 401) return { outcome: 'bad_key' };
  let data = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 201 || res.ok) return { outcome: 'saved', duplicateLabel: !!data.duplicateLabel };
  return { outcome: 'refused', detail: (data.details || [data.error || `HTTP ${res.status}`]).join('; ') };
}

async function run(kind) {
  const { running, stageAt } = await chrome.storage.session.get(['running', 'stageAt']);
  if (running && Date.now() - (stageAt || 0) < STUCK_MS) return;   // SPEC 6: one refresh at a time
  const { settings } = await chrome.storage.local.get('settings');
  if (kind === 'refresh' && !settings) {
    await chrome.storage.local.set({ lastResult: { at: new Date().toISOString(), outcome: 'not_configured' } });
    return;
  }

  const lines = [];
  const log = (m) => lines.push(`${new Date().toLocaleTimeString()} ${m}`);
  const finish = async (result) => {
    log(`result: ${result.outcome}`);
    // A test read is kept apart, so the last real refresh result stays on screen.
    await chrome.storage.local.set(result.outcome === 'test' ? { lastTest: result } : { lastResult: result });
    await chrome.storage.session.set({ lastLog: lines.slice(-LOG_LIMIT) });
    await setStage(null);
  };

  try {
    await setStage('Reading Claude usage…');
    log(kind === 'test' ? 'test read started (nothing will be sent)' : 'refresh started');
    const readAt = new Date().toISOString();
    let figures = null;
    let readError = null;
    try {
      figures = await readUsage(log);
    } catch (e) {
      readError = e;
      log(`reading stopped: ${e.message}`);
    }

    if (kind === 'test') {
      return finish({ at: readAt, outcome: 'test', figures, error: readError ? { code: readError.code || 'cant_read', message: readError.message } : null });
    }

    if (readError && readError.code === 'missing') {
      return finish({ at: readAt, outcome: 'missing', message: readError.message });
    }

    const installId = await getInstallId();
    let body;
    if (readError) {
      const reason = readError.code === 'not_signed_in'
        ? 'not signed in to Claude in this Chrome profile'
        : 'couldn\u2019t read the usage figures';
      // Only these fields are ever sent. The dashboard refuses any other field.
      body = { label: settings.label, installId, readAt, status: 'error', reason };
    } else {
      body = {
        label: settings.label, installId, readAt, status: 'ok', method: figures.method,
        fiveHour: figures.fiveHour, weekly: figures.weekly,
        modelWeekly: figures.modelWeekly ?? null, duetCreditUsd: figures.duetCreditUsd ?? null,
        fiveHourBoost: figures.fiveHourBoost ?? null, weeklyBoost: figures.weeklyBoost ?? null,
        holiday: figures.holiday ?? null, freeResetBy: figures.freeResetBy ?? null,
        duet: figures.duet ?? null, duetDaily: figures.duetDaily ?? null,
      };
    }

    await setStage('Sending to your dashboard…');
    const sent = await postReading(settings, body);
    log(`dashboard answered: ${sent.outcome}${sent.detail ? ` (${sent.detail})` : ''}`);
    return finish({
      at: readAt,
      outcome: sent.outcome,
      detail: sent.detail || null,
      duplicateLabel: sent.duplicateLabel || false,
      label: settings.label,
      readError: readError ? (readError.code || 'cant_read') : null,
      figures: readError ? null : body,
    });
  } catch (e) {
    log(`unexpected problem: ${e.message}`);
    return finish({ at: new Date().toISOString(), outcome: 'crashed', detail: e.message });
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (msg && (msg.type === 'refresh' || msg.type === 'test')) {
    run(msg.type);
    sendResponse({ started: true });
  }
  return false;
});

// If Chrome stopped the worker mid-refresh, don't leave the button stuck.
chrome.runtime.onStartup.addListener(() => setStage(null));
chrome.runtime.onInstalled.addListener(() => setStage(null));
