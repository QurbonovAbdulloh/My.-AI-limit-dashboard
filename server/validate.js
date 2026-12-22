// Checks a reading sent by the extension before anything is saved.
// Only the fields listed here are accepted. Anything else (for example a
// cookie or a token sent by mistake) makes the whole request fail, so it
// can never end up in the database. SPEC 4.2 and 5.

const TOP_OK = ['label', 'installId', 'readAt', 'status', 'method', 'fiveHour', 'weekly', 'modelWeekly', 'duetCreditUsd'];
const TOP_ERROR = ['label', 'installId', 'readAt', 'status', 'method', 'reason'];
const WINDOW_KEYS = ['percent', 'resetsAt'];
const MODEL_KEYS = ['name', 'percent', 'resetsAt'];
const MAX_FUTURE_MS = 10 * 60 * 1000;          // the extension's clock may be a little ahead
const MAX_PAST_MS = 2 * 24 * 3600 * 1000;      // a reading older than 2 days is refused

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function extraKeys(obj, allowed) {
  return Object.keys(obj).filter((k) => !allowed.includes(k));
}

function parseDate(v) {
  if (typeof v !== 'string' || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t) : null;
}

function parsePercent(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) return null;
  return Math.round(v);                         // SPEC 4.3: whole number, never estimated
}

function parseWindow(v, label, errors, now) {
  if (!isObj(v)) { errors.push(`${label} is missing`); return null; }
  const extra = extraKeys(v, WINDOW_KEYS);
  if (extra.length) errors.push(`${label} has unknown fields: ${extra.join(', ')}`);
  const percent = parsePercent(v.percent);
  if (percent === null) errors.push(`${label}.percent must be a number from 0 to 100`);
  const resetsAt = parseDate(v.resetsAt);
  if (!resetsAt) errors.push(`${label}.resetsAt must be a date`);
  else if (resetsAt.getTime() > now + 32 * 24 * 3600 * 1000) errors.push(`${label}.resetsAt is too far ahead`);
  return { percent, resetsAt };
}

/**
 * @returns {{ok: true, value: object} | {ok: false, errors: string[]}}
 */
export function validateReading(body, now = Date.now()) {
  const errors = [];
  if (!isObj(body)) return { ok: false, errors: ['Body must be a JSON object'] };

  const status = body.status;
  if (status !== 'ok' && status !== 'error') return { ok: false, errors: ['status must be "ok" or "error"'] };

  const extra = extraKeys(body, status === 'ok' ? TOP_OK : TOP_ERROR);
  if (extra.length) errors.push(`Unknown fields: ${extra.join(', ')}`);

  const label = typeof body.label === 'string' ? body.label.trim() : '';
  if (!label || label.length > 40) errors.push('label must be 1 to 40 characters');

  const installId = body.installId;
  if (typeof installId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(installId)) errors.push('installId is not valid');

  const readAt = parseDate(body.readAt);
  if (!readAt) errors.push('readAt must be a date');
  else if (readAt.getTime() > now + MAX_FUTURE_MS) errors.push('readAt is in the future: check the computer clock');
  else if (readAt.getTime() < now - MAX_PAST_MS) errors.push('readAt is more than 2 days old');

  let method = null;
  if (body.method !== undefined && body.method !== null) {
    if (body.method !== 'api' && body.method !== 'page') errors.push('method must be "api" or "page"');
    else method = body.method;
  }

  const value = { label, installId, readAt, status, method, reason: null,
    fiveHour: null, weekly: null, modelWeekly: null, duetCreditUsd: null };

  if (status === 'error') {
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!reason || reason.length > 200) errors.push('reason must be 1 to 200 characters');
    value.reason = reason;
  } else {
    value.fiveHour = parseWindow(body.fiveHour, 'fiveHour', errors, now);
    value.weekly = parseWindow(body.weekly, 'weekly', errors, now);

    if (body.modelWeekly !== undefined && body.modelWeekly !== null) {
      const m = body.modelWeekly;
      if (!isObj(m)) errors.push('modelWeekly must be an object or null');
      else {
        const mExtra = extraKeys(m, MODEL_KEYS);
        if (mExtra.length) errors.push(`modelWeekly has unknown fields: ${mExtra.join(', ')}`);
        const name = typeof m.name === 'string' ? m.name.trim() : '';
        if (!name || name.length > 30) errors.push('modelWeekly.name must be 1 to 30 characters');
        const w = parseWindow({ percent: m.percent, resetsAt: m.resetsAt }, 'modelWeekly', errors, now);
        value.modelWeekly = { name, ...w };
      }
    }

    if (body.duetCreditUsd !== undefined && body.duetCreditUsd !== null) {
      const d = body.duetCreditUsd;
      if (typeof d !== 'number' || !Number.isFinite(d) || d < 0 || d > 100000) errors.push('duetCreditUsd must be a number from 0 to 100000');
      else value.duetCreditUsd = Math.round(d * 100) / 100;
    }
  }

  return errors.length ? { ok: false, errors } : { ok: true, value };
}
