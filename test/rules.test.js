import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barClass, span, cardState, betterChoice } from '../public/rules.js';

const NOW = Date.parse('2026-12-22T09:05:00Z');
const iso = (min) => new Date(NOW + min * 60000).toISOString();
const acct = (label, five, week, agoMin = 10, attempt = null) => ({
  label,
  last: { id: 1, readAt: iso(-agoMin), status: 'ok', fiveHour: { percent: five, resetsAt: iso(90) }, weekly: { percent: week, resetsAt: iso(4000) }, modelWeekly: null },
  attempt: attempt || { id: 1, readAt: iso(-agoMin), status: 'ok' },
});

test('bar colors', () => {
  assert.equal(barClass(49), 'green'); assert.equal(barClass(50), 'amber');
  assert.equal(barClass(79), 'amber'); assert.equal(barClass(80), 'red');
});

test('time spans', () => {
  assert.equal(span(45 * 60000), '45m');
  assert.equal(span(134 * 60000), '2h 14m');
  assert.equal(span((4 * 24 + 19) * 3600000), '4d 19h');
});

test('card states', () => {
  assert.equal(cardState({ last: null, attempt: null }, NOW), 'none');
  assert.equal(cardState(acct('A', 1, 1, 10), NOW), 'ok');
  assert.equal(cardState(acct('A', 1, 1, 181), NOW), 'stale');
  assert.equal(cardState(acct('A', 1, 1, 30, { id: 2, readAt: iso(-1), status: 'error', reason: 'x' }), NOW), 'failed');
});

test('better to use now: lower 5-hour %', () => {
  const b = betterChoice([acct('A', 42, 18), acct('B', 78, 64)], NOW);
  assert.equal(b.label, 'A');
});

test('better to use now: skips 90%+ weekly', () => {
  const b = betterChoice([acct('A', 22, 93), acct('B', 61, 64)], NOW);
  assert.equal(b.label, 'B');
  assert.match(b.why, /A is at 93% of its weekly limit/);
});

test('better to use now: both near weekly limit', () => {
  assert.match(betterChoice([acct('A', 22, 93), acct('B', 61, 95)], NOW).text, /Both accounts are close/);
});

test('better to use now: asks to refresh when one is stale or a reset passed', () => {
  assert.equal(betterChoice([acct('A', 1, 1), acct('B', 1, 1, 200)], NOW).warn, true);
  const passed = acct('A', 1, 1); passed.last.fiveHour.resetsAt = iso(-5);
  assert.equal(betterChoice([passed, acct('B', 2, 2)], NOW).warn, true);
});

test('better to use now: tie goes to the lower weekly, then the left card', () => {
  assert.equal(betterChoice([acct('A', 40, 30), acct('B', 40, 20)], NOW).label, 'B');
  assert.equal(betterChoice([acct('A', 40, 20), acct('B', 40, 20)], NOW).label, 'A');
});

test('better to use now: a 5-hour window not started counts as 0% and is not a passed reset', () => {
  const idle = acct('A', 0, 30); idle.last.fiveHour = { percent: 0, resetsAt: null };
  const b = betterChoice([idle, acct('B', 10, 5)], NOW);
  assert.equal(b.warn, false);
  assert.equal(b.label, 'A');
  assert.match(b.why, /not started yet/);
});
