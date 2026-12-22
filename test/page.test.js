// Loads the dashboard page script with a tiny stand-in for the browser and
// checks that odd or broken saved data never blanks the whole page.
process.env.TZ = 'Asia/Tashkent';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const H = 3600e3;
const iso = (h) => new Date(Date.now() + h * H).toISOString();

async function renderPage(state, hist, n) {
  const els = {};
  const el = (id) => (els[id] ??= { innerHTML: '', textContent: '', querySelectorAll: () => [], onclick: null });
  globalThis.document = { getElementById: el, addEventListener() {}, visibilityState: 'visible' };
  globalThis.window = { addEventListener() {} };
  globalThis.location = {};
  globalThis.setInterval = () => 0;
  globalThis.fetch = async (u) => ({ ok: true, status: 200, json: async () => (u.startsWith('/api/state') ? state : hist) });
  const quiet = console.error;
  console.error = () => {};
  try {
    await import(`../public/app.js?run=${n}`);   // a fresh copy of the page each time
    await new Promise((r) => setTimeout(r, 30));
  } finally {
    console.error = quiet;
  }
  return els.main.innerHTML;
}

const full = (label, extra = {}) => ({
  id: 1, label, readAt: iso(-0.1), status: 'ok', reason: null, method: 'api',
  fiveHour: { percent: 1, resetsAt: iso(1) }, weekly: { percent: 0, resetsAt: iso(150) }, modelWeekly: null,
  duetCreditUsd: null, fiveHourBoost: 2, weeklyBoost: 2, holiday: { multiplier: 2, endsAt: iso(260) },
  freeResetBy: iso(60), duet: { usedUsd: 28.81, limitUsd: 500, resetsAt: iso(150) },
  duetDaily: { usedUsd: 28.81, limitUsd: 75, resetsAt: iso(17) }, ...extra,
});

test('page shows every Usage page figure', async () => {
  const a = full('My account');
  const html = await renderPage({ accounts: [{ label: a.label, last: a, attempt: a }] }, { total: 1, rows: [a] }, 1);
  assert.doesNotMatch(html, /Couldn't load your data/);
  assert.match(html, /\$28\.81 \/ \$500\.00 used/);
  assert.match(html, /24-hour limit/);
  assert.match(html, /2x as far/);
  assert.match(html, /Free limit reset available/);
  assert.match(html, /class="badge">2x/);
});

test('5-hour not started and readings from before the update', async () => {
  const idle = full('A', { fiveHour: { percent: 0, resetsAt: null } });
  const old = { id: 2, label: 'B', readAt: iso(-1), status: 'ok', reason: null, method: null,
    fiveHour: { percent: 5, resetsAt: iso(2) }, weekly: { percent: 7, resetsAt: iso(70) }, modelWeekly: null, duetCreditUsd: 12 };
  const err = { id: 3, label: 'B', readAt: iso(-0.5), status: 'error', reason: 'not signed in', fiveHour: null, weekly: null };
  const html = await renderPage(
    { accounts: [{ label: 'A', last: idle, attempt: idle }, { label: 'B', last: old, attempt: err }] },
    { total: 3, rows: [idle, err, old] }, 2);
  assert.doesNotMatch(html, /Couldn't load your data/);
  assert.match(html, /Not started/);
  assert.match(html, /\$12\.00/);
  assert.match(html, /Failed: not signed in/);
});

test('broken saved data shows a note for that part, not a blank page', async () => {
  const bad = full('Broken', { weekly: null, fiveHour: { percent: 3, resetsAt: 'not a date' }, holiday: { multiplier: null, endsAt: 'x' },
    duet: { usedUsd: null, limitUsd: 0, resetsAt: null }, freeResetBy: 'nope' });
  const good = full('Fine');
  const html = await renderPage(
    { accounts: [{ label: 'Broken', last: bad, attempt: bad }, { label: 'Fine', last: good, attempt: good }] },
    { total: 2, rows: [bad, { ...good, fiveHour: 'weird' }] }, 3);
  assert.doesNotMatch(html, /Couldn't load your data/);
  assert.match(html, /<h2>Fine<\/h2>/);
  assert.match(html, /<h2>Broken<\/h2>/);
});
