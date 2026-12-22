import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateReading } from '../server/validate.js';

const NOW = Date.parse('2026-12-22T09:05:00Z');
const good = () => ({
  label: 'Account A', installId: 'abcd1234-ef56', readAt: '2026-12-22T09:00:00Z', status: 'ok', method: 'api',
  fiveHour: { percent: 42.4, resetsAt: '2026-12-22T11:40:00Z' },
  weekly: { percent: 18, resetsAt: '2026-12-27T04:00:00Z' },
  modelWeekly: null, duetCreditUsd: 312.4,
});

test('accepts a good reading and rounds % to whole numbers', () => {
  const r = validateReading(good(), NOW);
  assert.equal(r.ok, true);
  assert.equal(r.value.fiveHour.percent, 42);
  assert.equal(r.value.weekly.percent, 18);
  assert.equal(r.value.duetCreditUsd, 312.4);
});

test('refuses any extra field, so a cookie can never be stored', () => {
  const r = validateReading({ ...good(), cookie: 'sessionKey=abc' }, NOW);
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /Unknown fields: cookie/);
  const r2 = validateReading({ ...good(), fiveHour: { percent: 1, resetsAt: '2026-12-22T11:40:00Z', token: 'x' } }, NOW);
  assert.equal(r2.ok, false);
});

test('refuses % outside 0..100 and missing weekly limit', () => {
  assert.equal(validateReading({ ...good(), fiveHour: { percent: 101, resetsAt: '2026-12-22T11:40:00Z' } }, NOW).ok, false);
  const { weekly, ...noWeekly } = good();
  assert.equal(validateReading(noWeekly, NOW).ok, false);
});

test('accepts an error reading with a reason and no numbers', () => {
  const r = validateReading({ label: 'Account A', installId: 'abcd1234', readAt: '2026-12-22T09:00:00Z', status: 'error', reason: 'not signed in' }, NOW);
  assert.equal(r.ok, true);
  const r2 = validateReading({ label: 'Account A', installId: 'abcd1234', readAt: '2026-12-22T09:00:00Z', status: 'error', reason: 'x', fiveHour: { percent: 1, resetsAt: '2026-12-22T11:40:00Z' } }, NOW);
  assert.equal(r2.ok, false);
});

test('refuses readings from the future or too old', () => {
  assert.equal(validateReading({ ...good(), readAt: '2026-12-22T10:00:00Z' }, NOW).ok, false);
  assert.equal(validateReading({ ...good(), readAt: '2026-12-18T10:00:00Z' }, NOW).ok, false);
});

test('one-model weekly limit is optional but checked', () => {
  const r = validateReading({ ...good(), modelWeekly: { name: 'Opus', percent: 30, resetsAt: '2026-12-27T04:00:00Z' } }, NOW);
  assert.equal(r.ok, true);
  assert.equal(r.value.modelWeekly.name, 'Opus');
  assert.equal(validateReading({ ...good(), modelWeekly: { name: '', percent: 30, resetsAt: 'x' } }, NOW).ok, false);
});
