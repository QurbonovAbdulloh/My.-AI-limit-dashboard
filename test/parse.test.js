process.env.TZ = 'Asia/Tashkent';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { parseApiUsage, pickOrganization, parsePageText, parseResetText, missingFigures, findDuetCredit } = await import('../extension/parse.js');

const NOW = Date.parse('2026-12-22T09:05:00Z'); // Tue 22 Dec, 14:05 in Tashkent

test('way 1: reads the usage answer shape', () => {
  const r = parseApiUsage({
    five_hour: { utilization: 42, resets_at: '2026-12-22T09:35:00+00:00' },
    seven_day: { utilization: 18.4, resets_at: '2026-12-27T04:00:00+00:00' },
    seven_day_oauth_apps: null,
    seven_day_opus: { utilization: 30, resets_at: '2026-12-27T04:00:00+00:00' },
  });
  assert.deepEqual(r.fiveHour, { percent: 42, resetsAt: '2026-12-22T09:35:00.000Z' });
  assert.equal(r.weekly.percent, 18.4);
  assert.equal(r.modelWeekly.name, 'Opus');
  assert.equal(r.duetCreditUsd, null);
  assert.equal(missingFigures(r), null);
});

test('way 1: missing weekly is reported, null model is ignored', () => {
  const r = parseApiUsage({ five_hour: { utilization: 5, resets_at: '2026-12-22T09:35:00Z' }, seven_day: null, seven_day_opus: null });
  assert.deepEqual(missingFigures(r), ['weekly limit']);
  assert.equal(r.modelWeekly, null);
});

test('Duet credit is read only from a remaining amount', () => {
  assert.equal(findDuetCredit({ duet: { remaining_usd: 312.4, used_usd: 187.6 } }), 312.4);
  assert.equal(findDuetCredit({ duet_credit: { remaining_cents: 31240 } }), 312.4);
  assert.equal(findDuetCredit({ duet: { used_usd: 187.6 } }), null);
});

test('picks the Pro organization', () => {
  const org = pickOrganization([
    { uuid: '11111111-1111-1111-1111-111111111111', capabilities: ['api'] },
    { uuid: '22222222-2222-2222-2222-222222222222', capabilities: ['chat', 'claude_pro'] },
  ]);
  assert.equal(org.uuid.startsWith('2222'), true);
  assert.equal(pickOrganization('nope'), null);
});

test('reset text: relative and absolute forms', () => {
  assert.equal(parseResetText('Resets in 2 hr 30 min', NOW), '2026-12-22T11:35:00.000Z');
  assert.equal(parseResetText('Resets in 45 min', NOW), '2026-12-22T09:50:00.000Z');
  assert.equal(parseResetText('Resets Sat 9:00 AM', NOW), '2026-12-26T04:00:00.000Z');
  assert.equal(parseResetText('Resets Sunday at 9:00 AM', NOW), '2026-12-27T04:00:00.000Z');
  assert.equal(parseResetText('Resets Dec 27, 9:00 AM', NOW), '2026-12-27T04:00:00.000Z');
  assert.equal(parseResetText('Resets at 4:40 PM', NOW), '2026-12-22T11:40:00.000Z');
  assert.equal(parseResetText('Resets at 1:00 PM', NOW), '2026-12-23T08:00:00.000Z'); // already passed today -> tomorrow
  assert.equal(parseResetText('Resets Tue 9:00 AM', NOW), '2026-12-29T04:00:00.000Z'); // today but passed -> next week
  assert.equal(parseResetText('Resets soon', NOW), null);
});

test('way 2: reads the Usage page text', () => {
  const text = `Settings
Usage
Plan usage limits
Current session
Resets in 2 hr 30 min
42% used
Weekly limits
All models
Resets Sun 9:00 AM
18% used
Opus only
Resets Sun 9:00 AM
30% used
Claude Duet credit
$312.40 left of $500.00
Last updated: less than a minute ago`;
  const r = parsePageText(text, NOW);
  assert.deepEqual(r.fiveHour, { percent: 42, resetsAt: '2026-12-22T11:35:00.000Z' });
  assert.deepEqual(r.weekly, { percent: 18, resetsAt: '2026-12-27T04:00:00.000Z' });
  assert.deepEqual(r.modelWeekly, { name: 'Opus', percent: 30, resetsAt: '2026-12-27T04:00:00.000Z' });
  assert.equal(r.duetCreditUsd, 312.4);
});

test('way 2: no Duet line, no model line, "used" amount is not taken as left', () => {
  const text = `Current session\n10% used\nResets in 4 hr\nWeekly limits\nAll models\n55% used\nResets Fri 9:00 PM\nClaude Duet\n$40.00 used`;
  const r = parsePageText(text, NOW);
  assert.equal(r.fiveHour.percent, 10);
  assert.equal(r.weekly.percent, 55);
  assert.equal(r.modelWeekly, null);
  assert.equal(r.duetCreditUsd, null);
});

test('way 2: page without figures gives nothing', () => {
  const r = parsePageText('Log in to Claude\nContinue with Google', NOW);
  assert.deepEqual(missingFigures(r), ['5-hour limit', 'weekly limit']);
});
