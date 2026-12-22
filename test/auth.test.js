import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSession, isValidSession, createLoginGuard, safeEqual } from '../server/auth.js';

const SECRET = 'x'.repeat(32);

test('session cookie is valid for 30 days, then not', () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  const s = makeSession(SECRET, now);
  assert.equal(isValidSession(s, SECRET, now + 29 * 864e5), true);
  assert.equal(isValidSession(s, SECRET, now + 31 * 864e5), false);
  assert.equal(isValidSession(s, 'y'.repeat(32), now), false);
  assert.equal(isValidSession(s.replace(/^\d/, '9'), SECRET, now), false);
});

test('5 wrong passwords lock the login for 15 minutes', () => {
  const g = createLoginGuard();
  const t0 = 1_000_000;
  for (let i = 0; i < 4; i++) assert.equal(g.fail(t0), false);
  assert.equal(g.fail(t0), true);
  assert.equal(g.isLocked(t0 + 14 * 60000), true);
  assert.equal(g.isLocked(t0 + 15 * 60000), false);
});

test('safeEqual compares secrets of any length', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abcd'), false);
});
