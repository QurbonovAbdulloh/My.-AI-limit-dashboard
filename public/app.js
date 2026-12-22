// Dashboard page. Loads the saved readings when opened and again when you
// come back to the tab (SPEC decision 9). It never talks to Claude.

// The ?v= makes the browser fetch the new file after an update instead of reusing an old copy.
import { barClass, span, ago, cardState, betterChoice } from './rules.js?v=3';

const main = document.getElementById('main');
const updated = document.getElementById('updated');
const PAGE = 20;

let state = null;          // { now, accounts }
let hist = { filter: 'all', rows: [], total: 0 };
let loading = false;

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Formatting a bad date throws in the browser, so these show "?" instead.
const fmt = (opts) => { const f = new Intl.DateTimeFormat(undefined, opts); return (ms) => (Number.isFinite(ms) ? f.format(ms) : '?'); };
const fmtTime = fmt({ hour: '2-digit', minute: '2-digit' });
const fmtDay = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
const dayKey = (ms) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5; };
function whenLabel(iso, now) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'unknown time';
  const diff = dayKey(ms) - dayKey(now);
  if (diff === 0) return `today ${fmtTime(ms)}`;
  if (diff === 1) return `tomorrow ${fmtTime(ms)}`;
  if (diff === -1) return `yesterday ${fmtTime(ms)}`;
  return `${fmtDay(ms)}, ${fmtTime(ms)}`;
}
const money = (v) => (Number.isFinite(Number(v)) && v !== null ? `$${Number(v).toFixed(2)}` : '?');
const pctOf = (w) => (w && Number.isFinite(Number(w.percent)) ? Number(w.percent) : null);

async function getJson(url) {
  const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
  if (res.status === 401) { location.href = '/login'; throw new Error('login'); }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ---------- cards ----------
const badge = (boost) => (boost ? ` <span class="badge">${esc(boost)}x</span>` : '');

function resetSub(iso, now) {
  if (!iso) return '';
  const ms = Date.parse(iso);
  return ms <= now
    ? `<div class="metric-sub note">Reset ${whenLabel(iso, now)}. Refresh to see the new figure.</div>`
    : `<div class="metric-sub">Resets in ${span(ms - now)} · ${whenLabel(iso, now)}</div>`;
}

function metric(name, w, now, boost = null) {
  if (pctOf(w) === null) {
    return `<div class="metric"><div class="metric-row"><span class="metric-name">${esc(name)}</span><span class="metric-val grey">–</span></div><div class="metric-sub">Not in this reading.</div></div>`;
  }
  if (!w.resetsAt) {
    // Only the 5-hour limit: no window is running because no message was sent in the last 5 hours.
    return `<div class="metric">
    <div class="metric-row"><span class="metric-name">${esc(name)}${badge(boost)}</span><span class="metric-val">${w.percent}%</span></div>
    <div class="bar"><span class="${barClass(w.percent)}" data-pct="${w.percent}"></span></div>
    <div class="metric-sub">Not started. It starts with your next message.</div></div>`;
  }
  const passed = Date.parse(w.resetsAt) <= now;
  const sub = passed
    ? `<div class="metric-sub note">Reset ${whenLabel(w.resetsAt, now)}. Refresh to see the new figure.</div>`
    : `<div class="metric-sub">Resets in ${span(Date.parse(w.resetsAt) - now)} · ${whenLabel(w.resetsAt, now)}</div>`;
  return `<div class="metric">
    <div class="metric-row"><span class="metric-name">${esc(name)}${badge(boost)}</span><span class="metric-val ${passed ? 'grey' : ''}">${w.percent}%</span></div>
    <div class="bar"><span class="${passed ? 'grey' : barClass(w.percent)}" data-pct="${w.percent}"></span></div>${sub}</div>`;
}

/** A dollar limit like "$24.15 / $500 used", with a bar. */
function moneyMetric(name, d, now, sub = false) {
  const ratio = Number(d.usedUsd) / Number(d.limitUsd);
  const pct = Number.isFinite(ratio) ? Math.max(0, Math.min(100, Math.round(ratio * 100))) : 0;
  return `<div class="metric${sub ? ' sub-metric' : ''}">
    <div class="metric-row"><span class="metric-name">${esc(name)}</span><span class="metric-money">${money(d.usedUsd)} / ${money(d.limitUsd)} used</span></div>
    <div class="bar"><span class="${barClass(pct)}" data-pct="${pct}"></span></div>${resetSub(d.resetsAt, now)}</div>`;
}

/** Holiday usage, Duet credit, the 24-hour limit and the free reset offer, as the Usage page shows them. */
function covered(r, now) {
  let html = '';
  if (r.freeResetBy) {
    const by = Date.parse(r.freeResetBy) || 0;
    html += by > now
      ? `<div class="offer">Free limit reset available. Use it on Claude's Usage page by ${whenLabel(r.freeResetBy, now)}.</div>`
      : `<div class="offer grey">The free limit reset offer ended ${whenLabel(r.freeResetBy, now)}.</div>`;
  }
  if (r.holiday) {
    const parts = [];
    if (r.holiday.multiplier) parts.push(`${r.holiday.multiplier}x as far`);
    if (r.holiday.endsAt) parts.push(`ends ${fmtDay(Date.parse(r.holiday.endsAt))}`);
    html += `<div class="duet"><span>Holiday usage</span><span class="v">${esc(parts.join(' · '))}</span></div>`;
  }
  if (r.duet) html += moneyMetric('Claude Duet credit', r.duet, now);
  if (r.duetDaily) html += moneyMetric('24-hour limit', r.duetDaily, now, true);
  if (!r.duet && !r.duetDaily) {
    html += `<div class="duet"><span>Claude Duet credit left</span>${r.duetCreditUsd == null
      ? '<span class="v grey">not shown for this account</span>'
      : `<span class="v">${money(r.duetCreditUsd)}</span>`}</div>`;
  }
  return `<div class="covered"><div class="covered-title">Usage covered for you</div>${html}</div>`;
}

function failBox(a, now) {
  return `<div class="fail-box">Last refresh failed ${whenLabel(a.attempt.readAt, now)}: ${esc(a.attempt.reason)}.${a.last ? ` Showing figures from ${whenLabel(a.last.readAt, now)}.` : ''}</div>`;
}

function card(a, now) {
  try {
    return cardHtml(a, now);
  } catch (e) {
    console.error('card', a && a.label, e);
    return `<div class="card"><div class="card-head"><h2>${esc(a && a.label)}</h2><span class="pill failed">Display problem</span></div>
      <div class="fail-box">Couldn't show this account's figures (${esc(e.message)}). They are saved; the history below still lists them.</div></div>`;
  }
}

function cardHtml(a, now) {
  const st = cardState(a, now);
  const [pillClass, pillText] = {
    ok: ['ok', 'Up to date'], stale: ['stale', 'Old data'], failed: ['failed', 'Last refresh failed'],
    'failed-empty': ['failed', 'Last refresh failed'], none: ['none', 'Not refreshed'],
  }[st] || ['none', st];
  let body;
  if (!a.last) {
    body = `<div class="empty-card"><div class="big">No data yet</div>Open the Chrome profile for this account and click <b>Refresh</b> in the extension.</div>`;
    if (st === 'failed-empty') body += failBox(a, now);
  } else {
    const r = a.last;
    body = metric('5-hour limit', r.fiveHour, now, r.fiveHourBoost) + metric('Weekly limit', r.weekly, now, r.weeklyBoost)
      + (r.modelWeekly ? metric(`Weekly limit (${r.modelWeekly.name})`, r.modelWeekly, now) : '')
      + covered(r, now)
      + `<div class="card-foot ${st === 'stale' ? 'stale' : ''}">Last refreshed ${ago(r.readAt, now)} (${whenLabel(r.readAt, now)})${st === 'stale' ? '. Data is more than 3 hours old.' : ''}</div>`
      + (st === 'failed' ? failBox(a, now) : '');
  }
  return `<div class="card"><div class="card-head"><h2>${esc(a.label)}</h2><span class="pill ${pillClass}">${pillText}</span></div>${body}</div>`;
}

// ---------- history ----------
function duetCell(r) {
  if (r.duet) return `${money(r.duet.usedUsd)} / ${money(r.duet.limitUsd)}`;
  if (r.duetCreditUsd != null) return `${money(r.duetCreditUsd)} left`;
  return '<span class="dash">–</span>';
}

function historyHtml(now) {
  const labels = state.accounts.map((a) => a.label);
  const chip = (v, text) => `<button class="chip ${hist.filter === v ? 'on' : ''}" data-filter="${esc(v)}">${esc(text)}</button>`;
  let html = `<section class="history"><div class="hist-head"><h3>History</h3><div class="chips">${chip('all', 'All')}${labels.map((l) => chip(l, l)).join('')}</div></div>`;
  if (!hist.total) {
    return `${html}<div class="table-wrap"><div class="empty-card">No refreshes yet. Each click on Refresh in the extension adds a row here.</div></div></section>`;
  }
  html += '<div class="table-wrap"><table><thead><tr><th>Time</th><th>Account</th><th class="num">5-hour</th><th class="num">Weekly</th><th class="num">Duet credit</th><th class="num">Duet 24-hour</th><th>Status</th></tr></thead><tbody>';
  for (const r of hist.rows) {
    try {
      html += historyRow(r, now);
    } catch (e) {
      console.error('history row', r && r.id, e);
      html += `<tr><td>${whenLabel(r && r.readAt, now)}</td><td>${esc(r && r.label)}</td><td colspan="5" class="err">Couldn't show this row (${esc(e.message)})</td></tr>`;
    }
  }
  html += '</tbody></table></div>';
  if (hist.rows.length < hist.total) html += '<button class="more" id="more">Show more</button>';
  html += `<div class="hist-count">Showing ${hist.rows.length} of ${hist.total}</div></section>`;
  return html;
}

function cell(w) {
  const p = pctOf(w);
  if (p === null) return '<span class="dash">–</span>';
  return `${p}%${w.resetsAt ? '' : ' <span class="dash">(not started)</span>'}`;
}

function historyRow(r, now) {
  return r.status === 'ok'
      ? `<tr><td>${whenLabel(r.readAt, now)}</td><td>${esc(r.label)}</td><td class="num">${cell(r.fiveHour)}</td><td class="num">${cell(r.weekly)}${r.modelWeekly ? ` <span class="dash">(${esc(r.modelWeekly.name)} ${r.modelWeekly.percent}%)</span>` : ''}</td><td class="num">${duetCell(r)}</td><td class="num">${r.duetDaily ? `${money(r.duetDaily.usedUsd)} / ${money(r.duetDaily.limitUsd)}` : '<span class="dash">–</span>'}</td><td>OK</td></tr>`
      : `<tr><td>${whenLabel(r.readAt, now)}</td><td>${esc(r.label)}</td><td class="num dash">–</td><td class="num dash">–</td><td class="num dash">–</td><td class="num dash">–</td><td class="err">Failed: ${esc(r.reason)}</td></tr>`;
}

// ---------- page ----------
function render() {
  const now = Date.now();
  if (!state.accounts.length) {
    main.innerHTML = `<div class="better warn">Refresh both accounts to compare them.</div>
      <div class="cards">${card({ label: 'Account 1', last: null, attempt: null }, now)}${card({ label: 'Account 2', last: null, attempt: null }, now)}</div>${historyHtml(now)}`;
  } else {
    let b;
    try { b = betterChoice(state.accounts, now); } catch (e) { console.error('better', e); b = { warn: true, text: 'Refresh both accounts to compare them.' }; }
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

function showError(e) {
  if (e) console.error(e);
  const detail = e && e.message ? `<div class="d">Details: ${esc(e.message)}</div>` : '';
  main.innerHTML = `<div class="error-page"><div class="t">Couldn't load your data</div>
    <div class="d">Check your internet connection and try again. Your saved readings are not lost.</div>${detail}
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
    if (e.message !== 'login') showError(e);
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
