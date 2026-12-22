// Login cookie, password check, login lockout and extension key check.
// Uses only Node's built-in crypto module.

import crypto from 'node:crypto';

export const SESSION_COOKIE = 'ald_session';
export const SESSION_DAYS = 30;          // SPEC 7
const MAX_WRONG = 5;                     // SPEC 6
const LOCK_MINUTES = 15;                 // SPEC 6

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

/** Compares two secrets in constant time, whatever their length. */
export function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha(a), sha(b));
}

function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

/** Makes a cookie value that expires SESSION_DAYS from now. */
export function makeSession(secret, now = Date.now()) {
  const expires = String(now + SESSION_DAYS * 24 * 3600 * 1000);
  return `${expires}.${sign(expires, secret)}`;
}

/** True when the cookie value was made by us and has not expired. */
export function isValidSession(value, secret, now = Date.now()) {
  if (typeof value !== 'string') return false;
  const [expires, sig] = value.split('.');
  if (!expires || !sig || !/^\d+$/.test(expires)) return false;
  if (!safeEqual(sig, sign(expires, secret))) return false;
  return Number(expires) > now;
}

export function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/**
 * One dashboard, one person: a single shared counter is enough.
 * After MAX_WRONG wrong passwords the login is closed for LOCK_MINUTES.
 */
export function createLoginGuard() {
  let wrong = 0;
  let lockedUntil = 0;
  return {
    isLocked(now = Date.now()) {
      if (lockedUntil && now >= lockedUntil) { lockedUntil = 0; wrong = 0; }
      return lockedUntil > now;
    },
    lockedMinutesLeft(now = Date.now()) {
      return Math.max(1, Math.ceil((lockedUntil - now) / 60000));
    },
    fail(now = Date.now()) {
      wrong += 1;
      if (wrong >= MAX_WRONG) lockedUntil = now + LOCK_MINUTES * 60000;
      return this.isLocked(now);
    },
    succeed() { wrong = 0; lockedUntil = 0; },
  };
}
