// Pure functions that turn what Claude returns into the few numbers we send.
// No browser APIs here, so these can be tested on their own.
//
// IMPORTANT: Claude has no official API for these limits. The shapes below are
// best guesses about an internal request and about the Usage page's wording.
// Stage 1 checks them against the real page. If Claude changes either, this is
// the only file that should need changing.

const MODEL_NAMES = /^(opus|sonnet|haiku|fable)/i;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

function toIso(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') {                              // seconds or milliseconds
    const ms = v < 1e12 ? v * 1000 : v;
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  return null;
}

/** Reads one limit window like { utilization: 42, resets_at: "..." }. */
export function readWindow(obj) {
  if (!isObj(obj)) return null;
  let percent = null;
  for (const k of ['utilization', 'percent_used', 'used_percent', 'percent', 'usage_percent']) {
    if (num(obj[k]) !== null) { percent = num(obj[k]); break; }
  }
  if (percent === null && num(obj.remaining_percent) !== null) percent = 100 - num(obj.remaining_percent);
  let resetsAt = null;
  for (const k of ['resets_at', 'resetsAt', 'reset_at', 'resetAt', 'resets']) {
    if (obj[k] !== undefined) { resetsAt = toIso(obj[k]); break; }
  }
  if (percent === null || resetsAt === null || percent < 0 || percent > 100) return null;
  return { percent: Math.round(percent * 10) / 10, resetsAt };
}

/** Finds a remaining Duet credit amount in USD anywhere under a key that mentions "duet". */
export function findDuetCredit(json) {
  let found = null;
  const walk = (node, inDuet, depth) => {
    if (found !== null || depth > 5 || !isObj(node)) return;
    for (const [k, v] of Object.entries(node)) {
      const here = inDuet || /duet/i.test(k);
      if (here && /remain|left|balance|available/i.test(k) && num(v) !== null) {
        found = /cents/i.test(k) ? num(v) / 100 : num(v);
        return;
      }
      if (isObj(v)) walk(v, here, depth + 1);
    }
  };
  walk(json, false, 0);
  return found === null ? null : Math.round(found * 100) / 100;
}

/** Turns the internal usage response into our figures. Missing parts are null. */
export function parseApiUsage(json) {
  if (!isObj(json)) return { fiveHour: null, weekly: null, modelWeekly: null, duetCreditUsd: null };
  const fiveHour = readWindow(json.five_hour ?? json.fiveHour ?? json.session);
  const weekly = readWindow(json.seven_day ?? json.sevenDay ?? json.weekly);
  let modelWeekly = null;
  for (const [k, v] of Object.entries(json)) {
    const m = /^seven_day_(.+)$/i.exec(k) || /^weekly_(.+)$/i.exec(k);
    if (!m || !MODEL_NAMES.test(m[1])) continue;
    const w = readWindow(v);
    if (w) { modelWeekly = { name: cap(m[1].split('_')[0]), ...w }; break; }
  }
  return { fiveHour, weekly, modelWeekly, duetCreditUsd: findDuetCredit(json) };
}

/** Picks the account's chat organization from /api/organizations. */
export function pickOrganization(orgs) {
  if (!Array.isArray(orgs)) return null;
  const valid = orgs.filter((o) => isObj(o) && typeof o.uuid === 'string' && /^[0-9a-f-]{8,64}$/i.test(o.uuid));
  const caps = (o) => (Array.isArray(o.capabilities) ? o.capabilities : []);
  return valid.find((o) => caps(o).some((c) => /claude_(pro|max)/i.test(c)))
    || valid.find((o) => caps(o).includes('chat'))
    || valid[0] || null;
}

// ---------- page text fallback ----------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function applyTime(d, hh, mm, ampm) {
  let h = Number(hh);
  if (ampm) {
    const pm = /pm/i.test(ampm);
    if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12;
  }
  d.setHours(h, Number(mm || 0), 0, 0);
  return d;
}

/**
 * Turns "Resets in 3 hr 20 min", "Resets Sat 9:00 AM", "Resets Dec 27, 9:00 AM"
 * or "Resets at 14:30" into an ISO date, using the computer's own time zone.
 * Returns null when it can't tell.
 */
export function parseResetText(line, now = Date.now()) {
  if (typeof line !== 'string') return null;
  const s = line.replace(/^.*?\breset(s|ting)?\b\s*/i, '').replace(/^(at|on)\s+/i, '').trim();
  const rel = /\bin\s+(?:(\d+)\s*(?:d|days?)\b)?\s*(?:(\d+)\s*(?:h|hr|hrs|hours?)\b)?\s*(?:(\d+)\s*(?:m|min|mins|minutes?)\b)?/i.exec(s);
  if (rel && (rel[1] || rel[2] || rel[3])) {
    const ms = ((Number(rel[1] || 0) * 24 + Number(rel[2] || 0)) * 60 + Number(rel[3] || 0)) * 60000;
    return new Date(now + ms).toISOString();
  }
  const time = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/i;
  const md = new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?\\s+(\\d{1,2})\\b|\\b(\\d{1,2})\\s+(${MONTHS.join('|')})[a-z]*\\b`, 'i').exec(s);
  if (md) {
    const month = MONTHS.indexOf((md[1] || md[4]).slice(0, 3).toLowerCase());
    const day = Number(md[2] || md[3]);
    const rest = s.slice(md.index + md[0].length);
    const tm = time.exec(rest);
    const d = new Date(now);
    d.setMonth(month, day);
    applyTime(d, tm ? tm[1] : 0, tm ? tm[2] : 0, tm ? tm[3] : null);
    if (d.getTime() < now - 24 * 3600 * 1000) d.setFullYear(d.getFullYear() + 1);
    return d.toISOString();
  }
  const wd = new RegExp(`\\b(${DAYS.join('|')})[a-z]*\\b`, 'i').exec(s);
  const tm = time.exec(wd ? s.slice(wd.index + wd[0].length) : s);
  if (wd || (tm && (tm[2] || tm[3]))) {
    const d = new Date(now);
    applyTime(d, tm ? tm[1] : 0, tm ? tm[2] : 0, tm ? tm[3] : null);
    if (wd) {
      const target = DAYS.indexOf(wd[1].slice(0, 3).toLowerCase());
      let add = (target - d.getDay() + 7) % 7;
      if (add === 0 && d.getTime() <= now) add = 7;
      d.setDate(d.getDate() + add);
    } else if (d.getTime() <= now) {
      d.setDate(d.getDate() + 1);
    }
    return d.toISOString();
  }
  return null;
}

const HEADERS = {
  five: /current session|5[- ]?hour|five[- ]hour/i,
  allModels: /all models/i,
  weekly: /weekly|this week/i,
  model: /\b(opus|sonnet|haiku|fable)\b/i,
  duet: /\bduet\b/i,
};
const ANY_HEADER = new RegExp([HEADERS.five, HEADERS.weekly, HEADERS.allModels, HEADERS.duet].map((r) => r.source).join('|'), 'i');

function windowAfter(lines, i, now) {
  let percent = null;
  let resetsAt = null;
  for (let j = i; j < Math.min(lines.length, i + 8); j += 1) {
    if (j > i + 1 && ANY_HEADER.test(lines[j]) && !/reset/i.test(lines[j]) && !/%/.test(lines[j])) break;
    if (percent === null) {
      const p = /(\d{1,3}(?:\.\d+)?)\s*%/.exec(lines[j]);
      if (p) {
        percent = Number(p[1]);
        if (/\b(left|remaining)\b/i.test(lines[j])) percent = 100 - percent;
      }
    }
    if (resetsAt === null && /reset/i.test(lines[j])) resetsAt = parseResetText(lines[j], now);
  }
  return percent !== null && resetsAt !== null && percent <= 100 ? { percent, resetsAt } : null;
}

/** Reads the figures from the visible text of claude.ai/settings/usage. */
export function parsePageText(text, now = Date.now()) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const find = (re, from = 0, not) => {
    for (let i = from; i < lines.length; i += 1) if (re.test(lines[i]) && !(not && not.test(lines[i]))) return i;
    return -1;
  };
  const iFive = find(HEADERS.five);
  const fiveHour = iFive >= 0 ? windowAfter(lines, iFive, now) : null;

  let iWeek = find(HEADERS.allModels);
  if (iWeek < 0) iWeek = find(HEADERS.weekly, 0, HEADERS.model);
  const weekly = iWeek >= 0 ? windowAfter(lines, iWeek, now) : null;

  let modelWeekly = null;
  if (iWeek >= 0) {
    const iModel = find(HEADERS.model, iWeek + 1);
    if (iModel >= 0 && iModel - iWeek < 25) {
      const w = windowAfter(lines, iModel, now);
      if (w) modelWeekly = { name: cap(HEADERS.model.exec(lines[iModel])[1]), ...w };
    }
  }

  let duetCreditUsd = null;
  const iDuet = find(HEADERS.duet);
  if (iDuet >= 0) {
    for (let j = iDuet; j < Math.min(lines.length, iDuet + 6); j += 1) {
      const m = /\$\s?(\d[\d,]*(?:\.\d+)?)/.exec(lines[j]);
      // Only an amount described as left/remaining counts, so "used" is never shown as "left".
      if (m && /\b(left|remaining|available)\b/i.test(lines[j])) { duetCreditUsd = Number(m[1].replace(/,/g, '')); break; }
    }
  }
  return { fiveHour, weekly, modelWeekly, duetCreditUsd };
}

/** The few page lines worth showing in the popup's details when reading fails. */
export function debugLines(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && l.length < 160 && /%|reset|limit|session|weekly|duet|credit/i.test(l))
    .slice(0, 30);
}

/** Says which required figures are missing, or null when both are there. */
export function missingFigures(r) {
  const missing = [];
  if (!r || !r.fiveHour) missing.push('5-hour limit');
  if (!r || !r.weekly) missing.push('weekly limit');
  return missing.length ? missing : null;
}
