'use strict';
/* The admin portal app (no listen): used by server/index.js locally and by api/index.js on Vercel.
   It manages the live shop's data in its Neon database. The shop itself is a separate app. */
const express = require('express');
const helmet = require('helmet');
const path = require('path');
const config = require('./config');
const { D, ensureSchema } = require('./db');
const storage = require('./storage');

const app = express();
const cfg = config.app();
config.report(); // names any missing or wrong setting in the server log (never its value)
// Vercel (and most hosts) sit behind one proxy; trust it so rate limits and cookies see the real visitor.
if (cfg.onVercel) app.set('trust proxy', 1);
else if (cfg.trustProxy) app.set('trust proxy', Number(cfg.trustProxy) || cfg.trustProxy);
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: { useDefaults: false, directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'"], scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'", "'unsafe-inline'"], fontSrc: ["'self'"],
    imgSrc: ["'self'", 'data:', 'blob:', 'https:'], connectSrc: ["'self'"],
    objectSrc: ["'none'"], baseUri: ["'self'"], frameAncestors: ["'none'"], formAction: ["'self'"]
  } },
  crossOriginEmbedderPolicy: false, referrerPolicy: { policy: 'same-origin' },
  hsts: cfg.env === 'production' || cfg.onVercel ? { maxAge: 15552000 } : false
}));
app.use((req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow'); next(); });

// Problems that are about settings or setup, not a passing fault: shown plainly so whoever runs the portal can fix them.
const SETUP_PROBLEMS = { NO_DB: 'not configured', BAD_DB: 'DATABASE_URL is not a connection string', DB_BLOCKED: 'blocked: not production', NO_SHOP: 'shop tables not found', MIGRATION_HELD: 'database update waiting for approval' };
// Health check: says whether the database answers. Never shows connection details.
app.get(['/api/health', '/api/portal-health'], async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { await ensureSchema(); await D.one('SELECT 1 x'); res.json({ ok: true, db: 'connected' }); }
  catch (e) { res.status(503).json({ ok: false, db: SETUP_PROBLEMS[e.code] || 'unreachable' }); }
});

// For a scheduler (Vercel Cron or any other): sends orders to branches and business emails, and carries on reading catalogues, when nobody has the portal open.
// Off unless CRON_SECRET is set; the caller must send it as “Authorization: Bearer …”.
app.get('/api/cron/orders', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try { const O = require('./ops'); if (!O.cronAllowed(req)) return res.status(404).json({ error: 'Not found.' }); await ensureSchema(); const orders = await O.afterOrders({ force: true }); res.json({ ok: true, ...orders, ...(await require('./catalogue/job').tick()) }); } catch (e) { next(e); }
});

// Product photos uploaded through the portal. Public on purpose: the shop shows them to customers.
app.get('/api/uploads/:name', async (req, res, next) => {
  try {
    if (!/^[a-z0-9]+-[a-f0-9]{10}\.(jpg|png|webp)$/.test(req.params.name)) return res.status(404).end();
    const f = await storage.get(req.params.name);
    if (!f) return res.status(404).end();
    res.set({ 'Content-Type': f.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin' }).send(f.data);
  } catch (e) { next(e); }
});

// Every other API call first makes sure the portal's own tables exist (once per server instance).
app.use('/api', (req, res, next) => ensureSchema().then(() => next(), (e) => {
  if (SETUP_PROBLEMS[e.code]) return res.status(503).json({ error: e.message });
  next(e);
}));
app.use('/api/delivery', require('./routes/shopfront'));
app.use('/api/admin', require('./routes/admin'));

app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
// Locally Express serves the admin pages too. On Vercel they are static files (see vercel.json and scripts/build-static.js).
app.use('/assets', express.static(path.join(__dirname, '..', 'public', 'assets'), { dotfiles: 'deny', maxAge: '1h' }));
app.use('/admin', express.static(path.join(__dirname, '..', 'admin'), { index: 'index.html', dotfiles: 'deny', maxAge: 0, etag: true }));
app.get('/', (req, res) => res.redirect('/admin/'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((err, req, res, next) => { // body-parse errors etc.
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That upload is too large.' });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request.' });
  console.error('[error]', config.redact(err && (err.stack || err.message || err)));
  if (!SETUP_PROBLEMS[err && err.code]) require('./ops').logError(req, err); // shown to the owner under Developer maintenance
  if (res.headersSent) return;
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

module.exports = app;
