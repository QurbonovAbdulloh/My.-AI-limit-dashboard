// Reads this Chrome profile's Claude usage figures.
//
// Way 1 (tried first): the internal request the Usage page itself makes.
// Way 2 (fallback): open claude.ai/settings/usage in a background tab and read its text.
//
// Neither way touches cookies: Chrome attaches the existing sign-in to requests
// to claude.ai by itself, and this extension has no "cookies" permission, so it
// cannot read them. Only the parsed numbers leave this file.

import { parseApiUsage, pickOrganization, parsePageText, debugLines, missingFigures } from './parse.js';

const BASE = 'https://claude.ai';
const USAGE_PAGE = `${BASE}/settings/usage`;

export class ReadError extends Error {
  /** code: not_signed_in | cant_read | missing */
  constructor(code, message) { super(message); this.code = code; }
}

async function getJson(path, log) {
  let res;
  try {
    res = await fetch(BASE + path, { credentials: 'include', headers: { accept: 'application/json' }, cache: 'no-store' });
  } catch (e) {
    throw new Error(`could not reach claude.ai (${e.message})`);
  }
  const type = res.headers.get('content-type') || '';
  log(`GET ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/i, '{org}')} -> ${res.status} ${type.split(';')[0]}`);
  if (res.status === 401 || (res.status === 403 && type.includes('json'))) {
    throw new ReadError('not_signed_in', 'Not signed in to Claude in this profile');
  }
  if (!res.ok) throw new Error(`request returned ${res.status}`);
  if (!type.includes('json')) throw new Error('answer was not JSON (Claude may have shown a check page)');
  return res.json();
}

const describe = (r) => [
  r.fiveHour ? `5-hour ${r.fiveHour.percent}% resets ${r.fiveHour.resetsAt}` : '5-hour: not found',
  r.weekly ? `weekly ${r.weekly.percent}% resets ${r.weekly.resetsAt}` : 'weekly: not found',
  r.modelWeekly ? `${r.modelWeekly.name} weekly ${r.modelWeekly.percent}%` : 'one-model weekly: not shown',
  r.duetCreditUsd !== null ? `Duet $${r.duetCreditUsd}` : 'Duet credit: not shown',
].join(' | ');

export async function readViaApi(log) {
  const orgs = await getJson('/api/organizations', log);
  const org = pickOrganization(orgs);
  log(`organizations found: ${Array.isArray(orgs) ? orgs.length : 0}${org ? '' : ' (none usable)'}`);
  if (!org) throw new Error('no organization found for this account');
  const json = await getJson(`/api/organizations/${encodeURIComponent(org.uuid)}/usage`, log);
  log(`usage answer has fields: ${Object.keys(json || {}).join(', ') || '(none)'}`);
  const r = parseApiUsage(json);
  log(`way 1 found: ${describe(r)}`);
  return r;
}

function waitForTab(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(onUpd); reject(new Error('the Usage page took too long to load')); }, timeoutMs);
    function onUpd(id, info) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer); chrome.tabs.onUpdated.removeListener(onUpd); resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.get(tabId).then((t) => { if (t.status === 'complete') onUpd(tabId, { status: 'complete' }); }).catch(() => {});
  });
}

// Runs inside the claude.ai tab. Waits for the figures to appear, then returns the visible text.
async function grabPageText() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const text = document.body ? document.body.innerText : '';
    if (/\d\s*%/.test(text) && /reset/i.test(text)) break;
    if (/\/(login|logout)/.test(location.pathname)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  return { path: location.pathname, text: document.body ? document.body.innerText.slice(0, 50000) : '' };
}

export async function readViaPage(log) {
  const tab = await chrome.tabs.create({ url: USAGE_PAGE, active: false });
  try {
    await waitForTab(tab.id, 30000);
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabPageText });
    const { path, text } = injection.result || {};
    log(`way 2 opened ${path}`);
    if (/\/(login|logout)/.test(path || '')) throw new ReadError('not_signed_in', 'Not signed in to Claude in this profile');
    const r = parsePageText(text, Date.now());
    log(`way 2 found: ${describe(r)}`);
    if (missingFigures(r)) {
      log('lines on the page that look like usage:');
      for (const l of debugLines(text)) log(`  > ${l}`);
    }
    return r;
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

/**
 * Returns { method, fiveHour, weekly, modelWeekly, duetCreditUsd } or throws ReadError.
 * log(message) collects a step-by-step record for the popup's Details panel.
 */
export async function readUsage(log) {
  let api = null;
  try {
    api = await readViaApi(log);
    if (!missingFigures(api)) return { method: 'api', ...api };
    log('way 1 did not give both limits, trying way 2');
  } catch (e) {
    if (e.code === 'not_signed_in') throw e;
    log(`way 1 failed: ${e.message}`);
  }

  let page = null;
  try {
    page = await readViaPage(log);
    if (!missingFigures(page)) {
      // Keep the optional figures from way 1 if only way 1 had them.
      return {
        method: 'page', ...page,
        modelWeekly: page.modelWeekly ?? api?.modelWeekly ?? null,
        duetCreditUsd: page.duetCreditUsd ?? api?.duetCreditUsd ?? null,
      };
    }
  } catch (e) {
    if (e.code === 'not_signed_in') throw e;
    log(`way 2 failed: ${e.message}`);
  }

  const best = [api, page].filter(Boolean).sort((a, b) => (missingFigures(a)?.length ?? 0) - (missingFigures(b)?.length ?? 0))[0];
  const missing = missingFigures(best);
  if (!best || missing.length === 2) throw new ReadError('cant_read', 'couldn\u2019t read the usage figures');
  const found = missing[0] === '5-hour limit' ? 'weekly limit' : '5-hour limit';
  throw new ReadError('missing', `Found the ${found} but not the ${missing[0]}. Nothing was sent.`);
}
