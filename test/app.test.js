// Runs the whole dashboard against a real Postgres.
// Only runs when TEST_DATABASE_URL is set; otherwise it is skipped.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createApp } from '../server/app.js';
import { migrate } from '../server/db.js';

const DB = process.env.TEST_DATABASE_URL;
const config = { password: 'right-password', extensionKey: 'k'.repeat(32), sessionSecret: 's'.repeat(32) };
const quiet = { info() {}, warn() {}, error() {} };
let pool, server, base;

before(async () => {
  if (!DB) return;
  pool = new pg.Pool({ connectionString: DB });
  await pool.query('DROP TABLE IF EXISTS readings');
  await migrate(pool);
  server = createApp({ config, pool, log: quiet }).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await pool?.end(); });

const send = (body, key = config.extensionKey) => fetch(`${base}/api/readings`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Extension-Key': key }, body: JSON.stringify(body),
});
const okReading = (label, installId, five, week, minutesAgo = 1) => ({
  label, installId, status: 'ok', method: 'api', readAt: new Date(Date.now() - minutesAgo * 60000).toISOString(),
  fiveHour: { percent: five, resetsAt: new Date(Date.now() + 3600000).toISOString() },
  weekly: { percent: week, resetsAt: new Date(Date.now() + 4 * 864e5).toISOString() },
  modelWeekly: null, duetCreditUsd: label === 'Account A' ? 312.4 : null,
});

async function login(password) {
  return fetch(`${base}/login`, { method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `password=${encodeURIComponent(password)}` });
}

test('full flow', { skip: !DB && 'set TEST_DATABASE_URL to run' }, async () => {
  // not logged in: page redirects, data is refused
  let r = await fetch(`${base}/`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/login');
  assert.equal((await fetch(`${base}/api/state`)).status, 401);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow');

  // wrong password
  r = await login('nope');
  assert.equal(r.status, 401);
  assert.match(await r.text(), /Wrong password/);

  // right password gives a cookie
  r = await login('right-password');
  assert.equal(r.status, 303);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const auth = { headers: { cookie } };

  // empty dashboard
  let state = await (await fetch(`${base}/api/state`, auth)).json();
  assert.deepEqual(state.accounts, []);

  // wrong key is refused and nothing is saved
  r = await send(okReading('Account A', 'install-aaaa', 42, 18), 'wrong-key');
  assert.equal(r.status, 401);

  // extra field is refused
  r = await send({ ...okReading('Account A', 'install-aaaa', 42, 18), cookie: 'x' });
  assert.equal(r.status, 400);

  // two good readings
  r = await send(okReading('Account A', 'install-aaaa', 40, 17, 5));
  assert.equal(r.status, 201);
  r = await send(okReading('Account A', 'install-aaaa', 42.4, 18));
  assert.deepEqual(await r.json(), { ok: true, duplicateLabel: false });
  r = await send(okReading('Account B', 'install-bbbb', 78, 64));
  assert.equal(r.status, 201);

  // B again, with the 5-hour window not started and every other Usage page figure
  r = await send({
    ...okReading('Account B', 'install-bbbb', 0, 64),
    fiveHour: { percent: 0, resetsAt: null },
    fiveHourBoost: 2, weeklyBoost: 2,
    holiday: { multiplier: 2, endsAt: new Date(Date.now() + 10 * 864e5).toISOString() },
    freeResetBy: new Date(Date.now() + 3 * 864e5).toISOString(),
    duet: { usedUsd: 24.15, limitUsd: 500, resetsAt: new Date(Date.now() + 6 * 864e5).toISOString() },
    duetDaily: { usedUsd: 24.15, limitUsd: 75, resetsAt: null },
  });
  assert.equal(r.status, 201);

  // a failed attempt for A
  r = await send({ label: 'Account A', installId: 'install-aaaa', status: 'error', reason: 'not signed in to Claude in this Chrome profile', readAt: new Date().toISOString() });
  assert.equal(r.status, 201);

  state = await (await fetch(`${base}/api/state`, auth)).json();
  assert.deepEqual(state.accounts.map((a) => a.label), ['Account A', 'Account B']);
  const a = state.accounts[0];
  assert.equal(a.last.fiveHour.percent, 42);
  assert.equal(a.last.duetCreditUsd, 312.4);
  assert.equal(a.attempt.status, 'error');
  assert.equal(state.accounts[1].last.duetCreditUsd, null);
  const b = state.accounts[1].last;
  assert.deepEqual(b.fiveHour, { percent: 0, resetsAt: null });
  assert.equal(b.fiveHourBoost, 2);
  assert.equal(b.weeklyBoost, 2);
  assert.equal(b.holiday.multiplier, 2);
  assert.ok(b.freeResetBy);
  assert.deepEqual({ ...b.duet, resetsAt: !!b.duet.resetsAt }, { usedUsd: 24.15, limitUsd: 500, resetsAt: true });
  assert.deepEqual(b.duetDaily, { usedUsd: 24.15, limitUsd: 75, resetsAt: null });
  assert.equal(a.last.duet, null);
  assert.equal(a.last.holiday, null);

  // second profile using the same name gets the warning
  r = await send(okReading('Account A', 'install-cccc', 50, 20));
  assert.equal((await r.json()).duplicateLabel, true);

  // history: newest first, filter, paging
  let h = await (await fetch(`${base}/api/history`, auth)).json();
  assert.equal(h.total, 6);
  assert.equal(h.rows[0].label, 'Account A');
  h = await (await fetch(`${base}/api/history?label=Account%20B`, auth)).json();
  assert.equal(h.total, 2);
  for (let i = 0; i < 25; i++) await send(okReading('Account B', 'install-bbbb', i, 64, 30 + i));
  h = await (await fetch(`${base}/api/history`, auth)).json();
  assert.equal(h.rows.length, 20);
  assert.equal(h.total, 31);
  h = await (await fetch(`${base}/api/history?offset=20`, auth)).json();
  assert.equal(h.rows.length, 11);

  // database holds only the allowed columns
  const cols = (await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='readings' ORDER BY ordinal_position`)).rows.map((c) => c.column_name);
  assert.deepEqual(cols, ['id', 'label', 'install_id', 'read_at', 'received_at', 'status', 'reason', 'method', 'five_pct', 'five_reset', 'week_pct', 'week_reset', 'model_name', 'model_pct', 'model_reset', 'duet_usd',
    'five_boost', 'week_boost', 'holiday_mult', 'holiday_ends', 'free_reset_by',
    'duet_used', 'duet_limit', 'duet_reset', 'duet24_used', 'duet24_limit', 'duet24_reset']);

  // running the migration again on an existing table changes nothing
  await migrate(pool);

  // dashboard page and logout
  r = await fetch(`${base}/`, auth);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /AI limits/);
  r = await fetch(`${base}/logout`, { method: 'POST', redirect: 'manual', ...auth });
  assert.equal(r.headers.get('location'), '/login');

  // lockout after 5 wrong passwords (one wrong try happened above)
  for (let i = 0; i < 5; i++) await login('bad');   // the good login above reset the count
  r = await login('right-password');
  assert.equal(r.status, 429);
  assert.match(await r.text(), /locked/);
});
