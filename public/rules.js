// The SPEC's calculation rules, kept apart from the page so they can be tested.
// Nothing here calculates usage: every % is what Claude showed (SPEC 4.3).

export const MIN = 60 * 1000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const STALE_AFTER = 3 * HOUR;     // SPEC 4.3
export const WEEKLY_SKIP = 90;           // SPEC 4.5

const t = (iso) => (iso ? Date.parse(iso) : NaN);

/** Bar color class from % used: green < 50, amber 50-79, red 80+. */
export function barClass(percent) {
  if (percent >= 80) return 'red';
  if (percent >= 50) return 'amber';
  return 'green';
}

/** "45m", "2h 14m" under a day, "4d 19h" from a day up. */
export function span(ms) {
  const m = Math.max(0, Math.round(ms / MIN));
  if (m < 60) return `${m}m`;
  if (m < 24 * 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  const h = Math.floor(m / 60);
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function ago(iso, now) {
  const ms = now - t(iso);
  return ms < MIN ? 'just now' : `${span(ms)} ago`;
}

/**
 * none: never refreshed; failed-empty: only failed attempts;
 * failed: newest attempt failed after the last good reading;
 * stale: last good reading older than 3 hours; ok: fresh.
 */
export function cardState(account, now) {
  const { last, attempt } = account;
  if (!last && !attempt) return 'none';
  if (!last) return 'failed-empty';
  const lastAttemptFailed = attempt && attempt.status === 'error'
    && (t(attempt.readAt) > t(last.readAt) || (t(attempt.readAt) === t(last.readAt) && attempt.id > last.id));
  if (lastAttemptFailed) return 'failed';
  if (now - t(last.readAt) > STALE_AFTER) return 'stale';
  return 'ok';
}

// A 5-hour limit with no reset time has no window running, so nothing can have reset.
const anyResetPassed = (r, now) => [r.fiveHour, r.weekly, r.modelWeekly]
  .some((w) => w && w.resetsAt && t(w.resetsAt) <= now);

/**
 * SPEC 4.5. Returns {warn, text} or {warn: false, label, why}.
 */
export function betterChoice(accounts, now) {
  if (accounts.length < 2) return { warn: true, text: 'Refresh both accounts to compare them.' };
  const notComparable = accounts.some((a) => cardState(a, now) !== 'ok' || anyResetPassed(a.last, now));
  if (notComparable) return { warn: true, text: 'Refresh both accounts to compare them.' };
  const candidates = accounts.filter((a) => a.last.weekly.percent < WEEKLY_SKIP);
  if (!candidates.length) return { warn: true, text: 'Both accounts are close to their weekly limit.' };
  // stable sort: on a full tie the first (left) account stays first
  const best = [...candidates].sort((x, y) =>
    x.last.fiveHour.percent - y.last.fiveHour.percent || x.last.weekly.percent - y.last.weekly.percent)[0];
  let why = best.last.fiveHour.resetsAt
    ? `5-hour limit ${best.last.fiveHour.percent}% used`
    : `5-hour limit ${best.last.fiveHour.percent}% used, not started yet`;
  for (const a of accounts) {
    if (!candidates.includes(a)) why += `; ${a.label} is at ${a.last.weekly.percent}% of its weekly limit`;
  }
  return { warn: false, label: best.label, why };
}
