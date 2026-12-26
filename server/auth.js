'use strict';
/* Admin authentication: password hashing, sessions, lockout, CSRF guard, first-run setup code. */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('./config');
const { D } = require('./db');
const { permsOf } = require('./permissions');
const ops = () => require('./ops'); // (loaded when needed: ops also uses this app's settings)

const COOKIE = 'pl_admin';
const IDLE_MS = 2 * 60 * 60 * 1000;        // sign out after 2 h of inactivity
const ABSOLUTE_MS = 12 * 60 * 60 * 1000;   // and always after 12 h
// "Remember me" (ticked at sign-in): the same server-side session, just allowed to live longer on that device.
// Signing out, a password change and "sign out everywhere" still end it at once.
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;      // up to 30 days
const REMEMBER_IDLE_MS = 7 * 24 * 60 * 60 * 1000;  // but signed out after 7 days without use
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const RESET_MS = 30 * 60 * 1000;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const token = (n = 32) => crypto.randomBytes(n).toString('hex');
const hash = (pw) => bcrypt.hashSync(pw, 12);
const DUMMY = bcrypt.hashSync('not-a-real-password', 12);

const COMMON = new Set(['password', 'password1', 'password123', '1234567890', '12345678910', 'qwertyuiop', 'paramparik', 'paramparik1',
  'paramparik123', 'admin12345', 'welcome123', 'iloveyou12', 'letmein123', '0123456789']);
function passwordProblem(pw, email = '') {
  if (typeof pw !== 'string' || pw.length < 10) return 'Use at least 10 characters.';
  if (pw.length > 128) return 'Use 128 characters or fewer.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Include at least one letter and one number.';
  if (COMMON.has(pw.toLowerCase())) return 'That password is too common. Pick something harder to guess.';
  if (email && pw.toLowerCase().includes(String(email).split('@')[0].toLowerCase()) && String(email).split('@')[0].length >= 4) return 'Don’t use your email name inside the password.';
  return '';
}

/* ---------- cookies ---------- */
function readCookie(req, name) {
  const h = req.headers.cookie; if (!h) return '';
  for (const part of h.split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()); }
  return '';
}
function setSessionCookie(req, res, value, maxAgeMs) {
  const secure = req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https';
  const parts = [`${COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (secure) parts.push('Secure');
  if (maxAgeMs != null) parts.push(`Max-Age=${Math.floor(maxAgeMs / 1000)}`);
  res.append('Set-Cookie', parts.join('; '));
}

/* ---------- sessions ---------- */
async function startSession(req, res, adminId, remember = false) {
  const t = token(); const now = Date.now(); const life = remember ? REMEMBER_MS : ABSOLUTE_MS;
  await D.run('INSERT INTO portal.sessions(token_hash,admin_id,created_at,last_seen,expires_at,ip,ua,remember) VALUES(?,?,?,?,?,?,?,?)',
    [sha(t), adminId, now, now, now + life, req.ip || null, String(req.headers['user-agent'] || '').slice(0, 200), remember ? 1 : 0]);
  setSessionCookie(req, res, t, life);
  await D.run('DELETE FROM portal.sessions WHERE expires_at < ?', [now]);
}
async function endSession(req, res) {
  const t = readCookie(req, COOKIE); if (t) await D.run('DELETE FROM portal.sessions WHERE token_hash=?', [sha(t)]);
  setSessionCookie(req, res, '', 0);
}
async function currentAdmin(req) {
  const t = readCookie(req, COOKIE); if (!t) return null;
  const s = await D.one(`SELECT s.token_hash, s.last_seen, s.expires_at, s.remember, a.id, a.name, a.email, a.role, a.active, a.must_change, a.can_verify_payments, a.permissions
    FROM portal.sessions s LEFT JOIN portal.admins a ON a.id=s.admin_id WHERE s.token_hash=?`, [sha(t)]); if (!s) return null;
  const now = Date.now();
  if (s.expires_at < now || now - s.last_seen > (s.remember ? REMEMBER_IDLE_MS : IDLE_MS)) { await D.run('DELETE FROM portal.sessions WHERE token_hash=?', [s.token_hash]); return null; }
  const a = { id: s.id, name: s.name, email: s.email, role: s.role, active: s.active, must_change: s.must_change, can_verify_payments: s.can_verify_payments, permissions: s.permissions };
  if (!a.id || !a.active) { await D.run('DELETE FROM portal.sessions WHERE token_hash=?', [s.token_hash]); return null; }
  if (a.role === 'developer') { // checked on every request, so access ends the moment the owner ends it or the time is up
    const g = await ops().activeGrant(a.id); if (!g) { await D.run('DELETE FROM portal.sessions WHERE token_hash=?', [s.token_hash]); return null; }
    a.grant = { reason: g.reason, until: g.expires_at, by: g.granted_by };
  }
  if (['manager', 'staff'].includes(a.role)) { // read on every request, so a change works at once
    a.shops = await require('./shop-access').shopsOf(a.id); a.scoped = a.role === 'manager' || a.shops.length > 0 || (await require('./branches').enabled());
  }
  a.perms = permsOf(a);
  if (now - s.last_seen > 60000) await D.run('UPDATE portal.sessions SET last_seen=? WHERE token_hash=?', [now, s.token_hash]);
  return a;
}

/* ---------- middleware ---------- */
// Cross-site pages can't add a custom header without a CORS preflight (which we never allow),
// and the cookie is SameSite=Strict — together that blocks CSRF. Origin is checked too when present.
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'PL-Admin') return res.status(403).json({ error: 'Request blocked. Reload the page and try again.' });
  const o = req.get('origin');
  if (o) { try { if (new URL(o).host !== req.get('host')) return res.status(403).json({ error: 'Request blocked (origin mismatch).' }); } catch (e) { return res.status(403).json({ error: 'Request blocked.' }); } }
  next();
}
function requireAdmin(req, res, next) {
  currentAdmin(req).then((a) => {
    if (!a) return res.status(401).json({ error: 'Please sign in again.', code: 'signed_out' });
    if (a.must_change && !req.path.startsWith('/auth/')) return res.status(403).json({ error: 'Set a new password to continue.', code: 'must_change' });
    req.admin = a; next();
  }, next);
}
const requireOwner = (req, res, next) => (req.admin.role === 'owner' ? next() : res.status(403).json({ error: 'Only the owner can do this.' }));

/* ---------- first-run setup code ---------- */
// The very first account becomes the owner. To stop a stranger who finds the URL first from claiming it,
// setup needs SETUP_KEY from the environment. On a local server without one, a code is printed in the console instead.
// On Vercel there is no console to read and each request may run on a fresh instance, so SETUP_KEY is required there.
let setupCode = null;
const adminCount = async () => (await D.one('SELECT COUNT(*) n FROM portal.admins')).n;
async function ensureSetupCode() {
  if ((await adminCount()) > 0) { setupCode = null; return null; }
  const { setupKey, onVercel } = config.app();
  if (setupKey) return setupKey;
  if (onVercel) return null;
  if (!setupCode) setupCode = crypto.randomBytes(4).toString('hex').toUpperCase();
  return setupCode;
}
const checkSetupCode = async (c) => {
  const want = await ensureSetupCode(); if (!want) return false;
  const a = Buffer.from(String(c || '').trim().toUpperCase()); const b = Buffer.from(String(want).toUpperCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/* ---------- login / lockout ---------- */
async function attemptLogin(email, password) {
  const a = await D.one('SELECT * FROM portal.admins WHERE lower(email)=lower(?)', [String(email || '').trim()]);
  if (!a) { bcrypt.compareSync(String(password || ''), DUMMY); return { error: 'Email or password is incorrect.' }; }
  const now = Date.now();
  if (a.locked_until > now) return { error: `Too many attempts. Try again in ${Math.ceil((a.locked_until - now) / 60000)} minute(s), or reset your password.` };
  if (!a.active) { bcrypt.compareSync(String(password || ''), DUMMY); return { error: 'This account is turned off. Ask the owner to turn it back on.' }; }
  if (!bcrypt.compareSync(String(password || ''), a.password_hash)) {
    const fails = a.failed_attempts + 1;
    if (fails >= MAX_FAILS) await D.run('UPDATE portal.admins SET failed_attempts=0, locked_until=? WHERE id=?', [now + LOCK_MS, a.id]);
    else await D.run('UPDATE portal.admins SET failed_attempts=? WHERE id=?', [fails, a.id]);
    return { error: 'Email or password is incorrect.', failed: true, adminId: a.id };
  }
  if (a.role === 'developer' && !(await ops().activeGrant(a.id))) return { error: 'Maintenance access is switched off. Ask the owner to switch it on.', failed: true, adminId: a.id };
  await D.run('UPDATE portal.admins SET failed_attempts=0, locked_until=0, last_login=? WHERE id=?', [now, a.id]);
  return { admin: a };
}

/* ---------- password reset tokens ---------- */
async function createResetToken(adminId) {
  const t = token();
  await D.tx(async () => {
    await D.run('DELETE FROM portal.reset_tokens WHERE admin_id=?', [adminId]);
    await D.run('INSERT INTO portal.reset_tokens(token_hash,admin_id,expires_at) VALUES(?,?,?)', [sha(t), adminId, Date.now() + RESET_MS]);
  });
  return t;
}
async function useResetToken(t, newPassword) {
  const r = await D.one('SELECT * FROM portal.reset_tokens WHERE token_hash=?', [sha(String(t || ''))]);
  if (!r || r.used || r.expires_at < Date.now()) return { error: 'This reset link has expired or was already used. Request a new one.' };
  const a = await D.one('SELECT * FROM portal.admins WHERE id=?', [r.admin_id]);
  if (!a) return { error: 'This reset link is no longer valid.' };
  const problem = passwordProblem(newPassword, a.email); if (problem) return { error: problem };
  await D.tx(async () => {
    await D.run('UPDATE portal.admins SET password_hash=?, must_change=0, failed_attempts=0, locked_until=0 WHERE id=?', [hash(newPassword), a.id]);
    await D.run('DELETE FROM portal.reset_tokens WHERE admin_id=?', [a.id]);
    await D.run('DELETE FROM portal.sessions WHERE admin_id=?', [a.id]); // sign out everywhere
  });
  return { admin: a };
}

module.exports = { hash, token, sha, passwordProblem, startSession, endSession, currentAdmin, csrfGuard, requireAdmin, requireOwner,
  ensureSetupCode, checkSetupCode, adminCount, attemptLogin, createResetToken, useResetToken, setSessionCookie, readCookie };
