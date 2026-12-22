process.env.TZ = 'Asia/Tashkent';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { parseApiUsage, pickOrganization, parsePageText, parseResetText, missingFigures, findDuetCredit, describeShape, describeFields, rawFiveHour, parseDateWithOffset } = await import('../extension/parse.js');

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

const WEEK = { utilization: 3, resets_at: '2026-12-29T04:00:00+00:00' };

test('5-hour not started: five_hour null counts as 0% with no reset time', () => {
  const r = parseApiUsage({ five_hour: null, seven_day: WEEK });
  assert.deepEqual(r.fiveHour, { percent: 0, resetsAt: null });
  assert.equal(missingFigures(r), null);
});

test('5-hour not started: utilization 0 or null with resets_at null', () => {
  assert.deepEqual(parseApiUsage({ five_hour: { utilization: 0, resets_at: null }, seven_day: WEEK }).fiveHour, { percent: 0, resetsAt: null });
  assert.deepEqual(parseApiUsage({ five_hour: { utilization: null, resets_at: null }, seven_day: WEEK }).fiveHour, { percent: 0, resetsAt: null });
  assert.deepEqual(parseApiUsage({ five_hour: { utilization: 0 }, seven_day: WEEK }).fiveHour, { percent: 0, resetsAt: null });
});

test('5-hour field absent or unknown shape is still an error', () => {
  assert.deepEqual(missingFigures(parseApiUsage({ seven_day: WEEK })), ['5-hour limit']);
  assert.deepEqual(missingFigures(parseApiUsage({ five_hour: { something: 1 }, seven_day: WEEK })), ['5-hour limit']);
  assert.deepEqual(missingFigures(parseApiUsage({ five_hour: 'soon', seven_day: WEEK })), ['5-hour limit']);
});

test('weekly limit with no reset time is still an error', () => {
  const r = parseApiUsage({ five_hour: null, seven_day: { utilization: 0, resets_at: null } });
  assert.deepEqual(missingFigures(r), ['weekly limit']);
});

test('shape log shows keys and types, never text values', () => {
  const json = { five_hour: { utilization: 0, resets_at: null, note: 'secret text', nested: { a: true } }, seven_day: WEEK, list: [1, 2] };
  assert.equal(describeShape(rawFiveHour(json)), '{ utilization: 0, resets_at: null, note: text(11), nested: { a: true } }');
  assert.equal(describeShape(rawFiveHour({})), 'missing');
  const lines = describeFields(json).join('\n');
  assert.match(lines, /seven_day: \{ utilization: 3, resets_at: text\(25\) \}/);
  assert.match(lines, /list: list\(2\)/);
  assert.doesNotMatch(lines, /secret/);
});

test('way 2: 5-hour figure with no reset line means not started', () => {
  const r = parsePageText('Current session\n0%\nThis week\nResets Dec 29, 9:00 AM\n3%', NOW);
  assert.deepEqual(r.fiveHour, { percent: 0, resetsAt: null });
  assert.equal(r.weekly.percent, 3);
});

const USAGE_PAGE = `Your usage
Pro
2x usage and a free reset
As a holiday gift, you get up to 2x usage until Jan 3, 4 PM PT, plus a limit reset to use by Dec 25, 12:59 PM GMT+5. Usage limits and terms apply.
Reset for free
Current session
2x
Resets at 10:20 PM
Now: 4 hr 1 min of 5 hr
1%
This week
2x
Resets Dec 29, 9:00 AM
Now: day 1 of 7
0%
Usage we’re covering for you
Holiday usage
Ends Jan 3
2x as far
Claude Duet credit
Resets Dec 29, 9:00 AM
$24.15 / $500 USD used
24-hour limit
Resets Wed 2:14 PM
$24.15 / $75 USD used`;

test('way 2: every figure on the Usage page', () => {
  const r = parsePageText(USAGE_PAGE, Date.parse('2026-12-22T16:19:00Z'));
  assert.deepEqual(r.fiveHour, { percent: 1, resetsAt: '2026-12-22T17:20:00.000Z' });
  assert.deepEqual(r.weekly, { percent: 0, resetsAt: '2026-12-29T04:00:00.000Z' });
  assert.equal(r.fiveHourBoost, 2);
  assert.equal(r.weeklyBoost, 2);
  assert.deepEqual(r.holiday, { multiplier: 2, endsAt: '2027-01-02T19:00:00.000Z' });
  assert.equal(r.freeResetBy, '2026-12-25T07:59:00.000Z');
  assert.deepEqual(r.duet, { usedUsd: 24.15, limitUsd: 500, resetsAt: '2026-12-29T04:00:00.000Z' });
  assert.deepEqual(r.duetDaily, { usedUsd: 24.15, limitUsd: 75, resetsAt: '2026-12-23T09:14:00.000Z' });
  assert.equal(r.duetCreditUsd, null);
});

test('way 2: no offer, no badges, no Duet', () => {
  const r = parsePageText('Current session\nResets in 2 hr\n10%\nThis week\nResets Dec 29, 9:00 AM\n5%', NOW);
  assert.equal(r.fiveHourBoost, null);
  assert.equal(r.weeklyBoost, null);
  assert.equal(r.holiday, null);
  assert.equal(r.freeResetBy, null);
  assert.equal(r.duet, null);
  assert.equal(r.duetDaily, null);
});

test('date with its own GMT offset', () => {
  assert.equal(parseDateWithOffset('Dec 25, 12:59 PM GMT+5', NOW), '2026-12-25T07:59:00.000Z');
  assert.equal(parseDateWithOffset('Dec 25, 9:00 AM GMT-8', NOW), '2026-12-25T17:00:00.000Z');
});

test('way 1 leaves the page-only figures empty', () => {
  const r = parseApiUsage({ five_hour: null, seven_day: WEEK });
  assert.equal(r.duet, null);
  assert.equal(r.fiveHourBoost, null);
});
