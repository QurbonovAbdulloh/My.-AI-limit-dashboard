// Dashboard page. Loads the saved readings when opened and again when you
// come back to the tab (SPEC decision 9). It never talks to Claude.

import { barClass, span, ago, cardState, betterChoice } from './rules.js';

const main = document.getElementById('main');
const updated = document.getElementById('updated');
const PAGE = 20;

let state = null;          // { now, accounts }
let hist = { filter: 'all', rows: [], total: 0 };
let loading = false;

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (ms) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(ms);
const fmtDay = (ms) => new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(ms);
const dayKey = (ms) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5; };
function whenLabel(iso, now) {
  const ms = Date.parse(iso);
  const diff = dayKey(ms) - dayKey(now);
  if (diff === 0) return `today ${fmtTime(ms)}`;
  if (diff === 1) return `tomorrow ${fmtTime(ms)}`;
  if (diff === -1) return `yesterday ${fmtTime(ms)}`;
  return `${fmtDay(ms)}, ${fmtTime(ms)}`;
}
const money = (v) => `$${Number(v).toFixed(2)}`;

async function getJson(url) {
  const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
  if (res.status === 401) { location.href = '/login'; throw new Error('login'); }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ---------- cards ----------
function metric(name, w, now) {
  const passed = Date.parse(w.resetsAt) <= now;
  const sub = passed
    ? `<div class="metric-sub note">Reset ${whenLabel(w.resetsAt, now)}. Refresh to see the new figure.</div>`
    : `<div class="metric-sub">Resets in ${span(Date.parse(w.resetsAt) - now)} · ${whenLabel(w.resetsAt, now)}</div>`;
  return `<div class="metric">
    <div class="metric-row"><span class="metric-name">${esc(name)}</span><span class="metric-val ${passed ? 'grey' : ''}">${w.percent}%</span></div>
    <div class="bar"><span class="${passed ? 'grey' : barClass(w.percent)}" data-pct="${w.percent}"></span></div>${sub}</div>`;
}

function failBox(a, now) {
  return `<div class="fail-box">Last refresh failed ${whenLabel(a.attempt.readAt, now)}: ${esc(a.attempt.reason)}.${a.last ? ` Showing figures from ${whenLabel(a.last.readAt, now)}.` : ''}</div>`;
}

function card(a, now) {
  const st = cardState(a, now);
  const [pillClass, pillText] = {
    ok: ['ok', 'Up to date'], stale: ['stale', 'Old data'], failed: ['failed', 'Last refresh failed'],
    'failed-empty': ['failed', 'Last refresh failed'], none: ['none', 'Not refreshed'],
  }[st];
  let body;
  if (!a.last) {
    body = `<div class="empty-card"><div class="big">No data yet</div>Open the Chrome profile for this account and click <b>Refresh</b> in the extension.</div>`;
    if (st === 'failed-empty') body += failBox(a, now);
  } else {
    const r = a.last;
    body = metric('5-hour limit', r.fiveHour, now) + metric('Weekly limit', r.weekly, now)
      + (r.modelWeekly ? metric(`Weekly limit (${r.modelWeekly.name})`, r.modelWeekly, now) : '')
      + `<div class="duet"><span>Claude Duet credit left</span>${r.duetCreditUsd == null
        ? '<span class="v grey">not shown for this account</span>'
        : `<span class="v">${money(r.duetCreditUsd)}</span>`}</div>`
      + `<div class="card-foot ${st === 'stale' ? 'stale' : ''}">Last refreshed ${ago(r.readAt, now)} (${whenLabel(r.readAt, now)})${st === 'stale' ? '. Data is more than 3 hours old.' : ''}</div>`
      + (st === 'failed' ? failBox(a, now) : '');
  }
  return `<div class="card"><div class="card-head"><h2>${esc(a.label)}</h2><span class="pill ${pillClass}">${pillText}</span></div>${body}</div>`;
}

// ---------- history ----------
function historyHtml(now) {
  const labels = state.accounts.map((a) => a.label);
  const chip = (v, text) => `<button class="chip ${hist.filter === v ? 'on' : ''}" data-filter="${esc(v)}">${esc(text)}</button>`;
  let html = `<section class="history"><div class="hist-head"><h3>History</h3><div class="chips">${chip('all', 'All')}${labels.map((l) => chip(l, l)).join('')}</div></div>`;
  if (!hist.total) {
    return `${html}<div class="table-wrap"><div class="empty-card">No refreshes yet. Each click on Refresh in the extension adds a row here.</div></div></section>`;
  }
  html += '<div class="table-wrap"><table><thead><tr><th>Time</th><th>Account</th><th class="num">5-hour</th><th class="num">Weekly</th><th class="num">Duet credit</th><th>Status</th></tr></thead><tbody>';
  for (const r of hist.rows) {
    html += r.status === 'ok'
      ? `<tr><td>${whenLabel(r.readAt, now)}</td><td>${esc(r.label)}</td><td class="num">${r.fiveHour.percent}%</td><td class="num">${r.weekly.percent}%${r.modelWeekly ? ` <span class="dash">(${esc(r.modelWeekly.name)} ${r.modelWeekly.percent}%)</span>` : ''}</td><td class="num">${r.duetCreditUsd == null ? '<span class="dash">–</span>' : money(r.duetCreditUsd)}</td><td>OK</td></tr>`
      : `<tr><td>${whenLabel(r.readAt, now)}</td><td>${esc(r.label)}</td><td class="num dash">–</td><td class="num dash">–</td><td class="num dash">–</td><td class="err">Failed: ${esc(r.reason)}</td></tr>`;
  }
  html += '</tbody></table></div>';
  if (hist.rows.length < hist.total) html += '<button class="more" id="more">Show more</button>';
  html += `<div class="hist-count">Showing ${hist.rows.length} of ${hist.total}</div></section>`;
  return html;
}

// ---------- page ----------
function render() {
  const now = Date.now();
  if (!state.accounts.length) {
    main.innerHTML = `<div class="better warn">Refresh both accounts to compare them.</div>
      <div class="cards">${card({ label: 'Account 1', last: null, attempt: null }, now)}${card({ label: 'Account 2', last: null, attempt: null }, now)}</div>${historyHtml(now)}`;
  } else {
    const b = betterChoice(state.accounts, now);
    const better = b.warn
      ? `<div class="better warn">${esc(b.text)}</div>`
      : `<div class="better">Better to use now: <b>${esc(b.label)}</b> (${esc(b.why)}).</div>`;
    main.innerHTML = better + `<div class="cards">${state.accounts.map((a) => card(a, now)).join('')}</div>` + historyHtml(now);
  }
  // Bar widths are set here, not in the HTML, because the page's security rules block inline styles.
  main.querySelectorAll('.bar > span[data-pct]').forEach((el) => { el.style.width = `${el.dataset.pct}%`; });
  main.querySelectorAll('[data-filter]').forEach((el) => {
    el.onclick = () => { hist.filter = el.dataset.filter; loadHistory(false).then(render).catch(showError); };
  });
  const more = document.getElementById('more');
  if (more) more.onclick = () => loadHistory(true).then(render).catch(showError);
  updated.textContent = `Loaded ${fmtTime(now)}`;
}

function showLoading() {
  const sk = '<div class="card"><div class="skeleton sk-title"></div><div class="skeleton sk-line"></div><div class="skeleton sk-bar"></div><div class="skeleton sk-line"></div><div class="skeleton sk-bar"></div></div>';
  main.innerHTML = `<div class="cards">${sk}${sk}</div>`;
}

function showError() {
  main.innerHTML = `<div class="error-page"><div class="t">Couldn't load your data</div>
    <div class="d">Check your internet connection and try again. Your saved readings are not lost.</div>
    <button class="btn inline" id="retry">Try again</button></div>`;
  document.getElementById('retry').onclick = () => load(true);
}

async function loadHistory(append) {
  const params = new URLSearchParams({ offset: append ? hist.rows.length : 0 });
  if (hist.filter !== 'all') params.set('label', hist.filter);
  const page = await getJson(`/api/history?${params}`);
  hist.rows = append ? hist.rows.concat(page.rows) : page.rows;
  hist.total = page.total;
}

async function load(showSkeleton) {
  if (loading) return;
  loading = true;
  if (showSkeleton || !state) showLoading();
  try {
    state = await getJson('/api/state');
    if (hist.filter !== 'all' && !state.accounts.some((a) => a.label === hist.filter)) hist.filter = 'all';
    await loadHistory(false);
    render();
  } catch (e) {
    if (e.message !== 'login') showError();
  } finally {
    loading = false;
  }
}

load(true);
// Coming back to the tab shows anything the extension sent meanwhile.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(false); });
window.addEventListener('focus', () => load(false));
// Keep "resets in" and "ago" correct while the page stays open, without asking the server.
setInterval(() => { if (state && document.visibilityState === 'visible') render(); }, 60 * 1000);
