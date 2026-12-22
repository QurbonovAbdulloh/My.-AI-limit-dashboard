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

const PERCENT_KEYS = ['utilization', 'percent_used', 'used_percent', 'percent', 'usage_percent'];
const RESET_KEYS = ['resets_at', 'resetsAt', 'reset_at', 'resetAt', 'resets'];

/**
 * Reads one limit window like { utilization: 42, resets_at: "..." }.
 * With { idleOk: true } (only the 5-hour limit), a window that hasn't started
 * yet counts as a valid reading: { percent: 0, resetsAt: null }. That is what
 * Claude returns when the account hasn't sent a message in the last 5 hours,
 * either as five_hour: null or as { utilization: 0 or null, resets_at: null }.
 */
export function readWindow(obj, { idleOk = false } = {}) {
  if (idleOk && obj === null) return { percent: 0, resetsAt: null };
  if (!isObj(obj)) return null;
  let percent = null;
  let percentKey = false;
  for (const k of PERCENT_KEYS) {
    if (k in obj) percentKey = true;
    if (num(obj[k]) !== null) { percent = num(obj[k]); break; }
  }
  if (percent === null && num(obj.remaining_percent) !== null) percent = 100 - num(obj.remaining_percent);
  let resetsAt = null;
  let resetKey = false;
  for (const k of RESET_KEYS) {
    if (obj[k] !== undefined) { resetKey = true; resetsAt = toIso(obj[k]); break; }
  }
  if (percent !== null && (percent < 0 || percent > 100)) return null;
  if (percent !== null && resetsAt !== null) return { percent: Math.round(percent * 10) / 10, resetsAt };
  if (!idleOk) return null;
  // No reset time: only a known shape with an empty reset counts as "no active window".
  const resetIsEmpty = RESET_KEYS.some((k) => k in obj && (obj[k] === null || obj[k] === ''));
  if (percent === null && percentKey && resetIsEmpty) return { percent: 0, resetsAt: null };
  if (percent !== null && (resetIsEmpty || (percent === 0 && !resetKey))) {
    return { percent: Math.round(percent * 10) / 10, resetsAt: null };
  }
  return null;
}

/**
 * Describes a value's shape for the popup's details, so an unknown answer can
 * be fixed quickly. Shows keys and types only. Numbers, null and booleans are
 * shown as they are; text is replaced by its length, so nothing private is logged.
 */
export function describeShape(v, depth = 0) {
  if (v === null) return 'null';
  if (v === undefined) return 'missing';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'number';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return `text(${v.length})`;
  if (Array.isArray(v)) return `list(${v.length})`;
  if (typeof v !== 'object') return typeof v;
  if (depth >= 2) return 'object';
  const entries = Object.entries(v).slice(0, 15).map(([k, x]) => `${k.slice(0, 40)}: ${describeShape(x, depth + 1)}`);
  return `{ ${entries.join(', ')}${Object.keys(v).length > 15 ? ', …' : ''} }`;
}

/** The raw 5-hour value from the usage answer, or undefined when the field is absent. */
export function rawFiveHour(json) {
  if (!isObj(json)) return undefined;
  for (const k of ['five_hour', 'fiveHour', 'session']) if (k in json) return json[k];
  return undefined;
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

export const NO_EXTRAS = Object.freeze({
  fiveHourBoost: null, weeklyBoost: null, holiday: null, freeResetBy: null, duet: null, duetDaily: null,
});

/** Turns the internal usage response into our figures. Missing parts are null. */
export function parseApiUsage(json) {
  if (!isObj(json)) return { fiveHour: null, weekly: null, modelWeekly: null, duetCreditUsd: null, ...NO_EXTRAS };
  const raw = rawFiveHour(json);
  // Field absent: real error. Field present but empty: no 5-hour window running yet.
  const fiveHour = raw === undefined ? null : readWindow(raw, { idleOk: true });
  const weekly = readWindow(json.seven_day ?? json.sevenDay ?? json.weekly);
  let modelWeekly = null;
  for (const [k, v] of Object.entries(json)) {
    const m = /^seven_day_(.+)$/i.exec(k) || /^weekly_(.+)$/i.exec(k);
    if (!m || !MODEL_NAMES.test(m[1])) continue;
    const w = readWindow(v);
    if (w) { modelWeekly = { name: cap(m[1].split('_')[0]), ...w }; break; }
  }
  // The other Usage page figures (2x, holiday, Duet limits) aren't mapped from this
  // answer yet: they come from the page text. describeFields() logs the shapes.
  return { fiveHour, weekly, modelWeekly, duetCreditUsd: findDuetCredit(json), ...NO_EXTRAS };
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

function windowAfter(lines, i, now, idleOk = false) {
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
  if (percent === null || percent > 100) return null;
  if (resetsAt !== null) return { percent, resetsAt };
  // 5-hour only: a figure with no reset line means no window is running yet.
  return idleOk ? { percent, resetsAt: null } : null;
}

/** Reads the figures from the visible text of claude.ai/settings/usage. */
export function parsePageText(text, now = Date.now()) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const find = (re, from = 0, not) => {
    for (let i = from; i < lines.length; i += 1) if (re.test(lines[i]) && !(not && not.test(lines[i]))) return i;
    return -1;
  };
  const iFive = find(HEADERS.five);
  const fiveHour = iFive >= 0 ? windowAfter(lines, iFive, now, true) : null;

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
  return { fiveHour, weekly, modelWeekly, duetCreditUsd, ...parseExtras(lines, now, iFive, iWeek) };
}

// ---------- the other figures on the Usage page ----------

const money = (s) => Number(String(s).replace(/,/g, ''));

/** "2x" badge right after a limit's name, as a number (2), or null. */
function boostAfter(lines, i) {
  if (i < 0) return null;
  for (let j = i; j < Math.min(lines.length, i + 3); j += 1) {
    const m = /^(?:.*\s)?(\d{1,2}(?:\.\d)?)\s?x$/i.exec(lines[j]);
    if (m && Number(m[1]) > 1 && Number(m[1]) <= 10) return Number(m[1]);
  }
  return null;
}

/** "$24.15 / $500 USD used" plus its reset line, from the few lines after a heading. */
function moneyWindowAfter(lines, i, now, stopRe) {
  let used = null;
  let limit = null;
  let resetsAt = null;
  for (let j = i; j < Math.min(lines.length, i + 5); j += 1) {
    if (j > i && stopRe && stopRe.test(lines[j])) break;
    if (used === null) {
      const m = /\$\s?(\d[\d,]*(?:\.\d+)?)\s*(?:USD\s*)?\/\s*\$\s?(\d[\d,]*(?:\.\d+)?)/i.exec(lines[j]);
      if (m) { used = money(m[1]); limit = money(m[2]); }
    }
    if (resetsAt === null && /reset/i.test(lines[j])) resetsAt = parseResetText(lines[j], now);
  }
  if (used === null || !Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return null;
  return { usedUsd: used, limitUsd: limit, resetsAt };
}

/**
 * "Dec 25, 12:59 PM GMT+5" with its own offset. Falls back to the computer's
 * time zone when no offset is given.
 */
export function parseDateWithOffset(text, now = Date.now()) {
  const re = new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?\\s+(\\d{1,2}),?\\s*(?:at\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?\\s*(?:GMT|UTC)\\s*([+-])(\\d{1,2})(?::?(\\d{2}))?`, 'i');
  const m = re.exec(String(text || ''));
  if (!m) return parseResetText(`Resets ${text}`, now);
  let h = Number(m[3]);
  if (m[5]) { const pm = /pm/i.test(m[5]); if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
  const offsetMin = (m[6] === '-' ? -1 : 1) * (Number(m[7]) * 60 + Number(m[8] || 0));
  const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
  let year = new Date(now).getUTCFullYear();
  const at = (y) => Date.UTC(y, month, Number(m[2]), h, Number(m[4] || 0)) - offsetMin * 60000;
  if (at(year) < now - 24 * 3600 * 1000) year += 1;
  return new Date(at(year)).toISOString();
}

/** 2x badges, holiday usage, the free limit reset and both Duet credit limits. */
export function parseExtras(lines, now = Date.now(), iFive = -1, iWeek = -1) {
  const find = (re, from = 0) => {
    for (let i = from; i < lines.length; i += 1) if (re.test(lines[i])) return i;
    return -1;
  };
  const fiveHourBoost = boostAfter(lines, iFive);
  const weeklyBoost = boostAfter(lines, iWeek);

  let holiday = null;
  const iHol = find(/^holiday usage/i);
  if (iHol >= 0) {
    let multiplier = null;
    let endsAt = null;
    for (let j = iHol; j < Math.min(lines.length, iHol + 4); j += 1) {
      const mult = /(\d{1,2}(?:\.\d)?)\s?x\s+as\s+far/i.exec(lines[j]);
      if (mult && multiplier === null) multiplier = Number(mult[1]);
      if (endsAt === null && /^ends\b/i.test(lines[j])) endsAt = parseResetText(lines[j].replace(/^ends\s*/i, ''), now);
    }
    if (multiplier !== null || endsAt !== null) holiday = { multiplier, endsAt };
  }

  // Shown only while the free reset is on offer. We only read it, never press it.
  let freeResetBy = null;
  const iFree = find(/reset for free/i);
  if (iFree >= 0) {
    const banner = lines.slice(Math.max(0, iFree - 4), iFree + 1).join(' ');
    const by = /reset to use by\s+(.+?)(?:\.\s|\.$|$)/i.exec(banner);
    freeResetBy = by ? parseDateWithOffset(by[1], now) : null;
  }

  const DAILY = /^24[- ]hour limit/i;
  const iCredit = find(/claude duet credit/i);
  const duet = iCredit >= 0 ? moneyWindowAfter(lines, iCredit, now, DAILY) : null;
  const iDaily = find(DAILY, Math.max(0, iCredit));
  const duetDaily = iDaily >= 0 ? moneyWindowAfter(lines, iDaily, now, /claude duet credit/i) : null;

  return { fiveHourBoost, weeklyBoost, holiday, freeResetBy, duet, duetDaily };
}

/** One line per top-level field of the usage answer: keys and types, no text values. */
export function describeFields(json) {
  if (!isObj(json)) return [`usage answer is ${describeShape(json)}`];
  return Object.entries(json).slice(0, 40).map(([k, v]) => `  ${k.slice(0, 40)}: ${describeShape(v)}`);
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
