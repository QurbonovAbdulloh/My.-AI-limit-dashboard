// The web app: login, the dashboard page, and three small JSON endpoints.

import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SESSION_COOKIE, SESSION_DAYS, makeSession, isValidSession, readCookie, safeEqual, createLoginGuard,
} from './auth.js';
import { validateReading } from './validate.js';
import { insertReading, labelUsedByOtherInstall, latestState, history } from './db.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const PAGE_SIZE = 20;                                   // SPEC 4.6

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function loginPage(message = '') {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>AI limits · log in</title>
<link rel="stylesheet" href="/styles.css">
</head><body>
<form class="login" method="post" action="/login">
  <h1>AI limits</h1>
  <p>Private dashboard. Enter your password.</p>
  <div class="field"><label for="pw">Password</label>
    <input id="pw" name="password" type="password" autocomplete="current-password" autofocus required></div>
  ${message ? `<div class="form-msg">${esc(message)}</div>` : ''}
  <button class="btn" type="submit">Log in</button>
</form>
</body></html>`;
}

export function createApp({ config, pool, log = console }) {
  const app = express();
  const guard = createLoginGuard();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);                              // Railway sits in front of the app

  // Security headers on every response, and keep search engines out (SPEC 7).
  app.use((req, res, next) => {
    res.set({
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'",
    });
    next();
  });

  const loggedIn = (req) => isValidSession(readCookie(req, SESSION_COOKIE), config.sessionSecret);
  const requireLogin = (req, res, next) => (loggedIn(req) ? next() : res.status(401).json({ error: 'login_required' }));

  app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // ---------- login ----------
  app.get('/login', (req, res) => {
    if (loggedIn(req)) return res.redirect('/');
    const locked = guard.isLocked();
    res.type('html').send(loginPage(locked ? `Too many wrong tries. Login is locked for ${guard.lockedMinutesLeft()} more minutes.` : ''));
  });

  app.post('/login', express.urlencoded({ extended: false, limit: '2kb' }), (req, res) => {
    if (guard.isLocked()) {
      return res.status(429).type('html').send(loginPage(`Too many wrong tries. Login is locked for ${guard.lockedMinutesLeft()} more minutes.`));
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) return res.status(400).type('html').send(loginPage('Enter your password.'));
    if (!safeEqual(password, config.password)) {
      const nowLocked = guard.fail();
      log.warn(`[login] wrong password from ${req.ip}${nowLocked ? ', login locked for 15 minutes' : ''}`);
      return res.status(401).type('html').send(loginPage(nowLocked
        ? 'Too many wrong tries. Login is locked for 15 minutes.' : 'Wrong password.'));
    }
    guard.succeed();
    res.cookie(SESSION_COOKIE, makeSession(config.sessionSecret), {
      httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/',
      maxAge: SESSION_DAYS * 24 * 3600 * 1000,
    });
    res.redirect(303, '/');
  });

  app.post('/logout', (req, res) => {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.redirect(303, '/login');
  });

  // ---------- dashboard page ----------
  app.get('/', (req, res) => {
    if (!loggedIn(req)) return res.redirect('/login');
    res.set('Cache-Control', 'no-store').sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });
  // CSS and JS files hold no data, so they need no login.
  // no-cache: the browser checks for a newer copy every time, so an update shows at once.
  app.use(express.static(PUBLIC_DIR, { index: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));

  // ---------- data for the dashboard ----------
  app.get('/api/state', requireLogin, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store').json({ now: new Date().toISOString(), accounts: await latestState(pool) });
    } catch (e) { next(e); }
  });

  app.get('/api/history', requireLogin, async (req, res, next) => {
    try {
      const label = typeof req.query.label === 'string' && req.query.label ? req.query.label : null;
      const offset = Math.max(0, Math.min(1e6, parseInt(req.query.offset, 10) || 0));
      res.set('Cache-Control', 'no-store').json(await history(pool, { label, limit: PAGE_SIZE, offset }));
    } catch (e) { next(e); }
  });

  // ---------- the extension sends readings here ----------
  app.post('/api/readings', express.json({ limit: '10kb' }), async (req, res, next) => {
    try {
      const key = req.get('X-Extension-Key') || '';
      if (!key || !safeEqual(key, config.extensionKey)) {
        log.warn(`[readings] refused: wrong or missing secret key from ${req.ip}`);
        return res.status(401).json({ error: 'bad_key' });
      }
      const result = validateReading(req.body);
      if (!result.ok) {
        log.warn(`[readings] refused: ${result.errors.join('; ')}`);
        return res.status(400).json({ error: 'invalid', details: result.errors });
      }
      const r = result.value;
      const duplicate = await labelUsedByOtherInstall(pool, r.label, r.installId);
      await insertReading(pool, r);
      log.info(`[readings] saved ${r.status} reading for "${r.label}"${r.method ? ` (${r.method})` : ''}`);
      res.status(201).json({ ok: true, duplicateLabel: duplicate });
    } catch (e) { next(e); }
  });

  // Bad JSON from the extension, or any unexpected error.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid', details: ['Body is not valid JSON'] });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
    log.error('[error]', err);
    res.status(500).json({ error: 'server_error' });
  });

  return app;
}
