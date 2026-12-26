'use strict';
/* Admin API, on the live shop's own tables. Everything except /auth/* needs a signed-in admin. */
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const config = require('../config');
const storage = require('../storage');
const { D, getSettings, isoNow } = require('../db');
const { ROLES, GRANTABLE, need, can, permsOf, listOf } = require('../permissions');
const SETTINGS = require('../settings');
const B = require('../branches');
const S = require('../shop-access');
const O = require('../ops');
const A = require('../auth');
const L = require('../lib');
const mailer = require('../mailer');
const PDF = require('../pdf');

const r = express.Router();
// Express 4 doesn't catch errors from async handlers: wrap every handler so a failed query becomes a 500, not a hang.
const wrap = (fn) => (req, res, next) => { try { const p = fn(req, res, next); if (p && typeof p.catch === 'function') p.catch(next); } catch (e) { next(e); } };
for (const m of ['get', 'post', 'put', 'patch', 'delete', 'use']) { const orig = r[m].bind(r); r[m] = (...args) => orig(...args.map((a) => (typeof a === 'function' && a.length < 4 ? wrap(a) : a))); }

const lim = (windowMin, max, msg) => rateLimit({ windowMs: windowMin * 60000, max, standardHeaders: true, legacyHeaders: false, message: { error: msg } });
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const baseUrl = (req) => (config.app().publicUrl || `${req.get('x-forwarded-proto') ? String(req.get('x-forwarded-proto')).split(',')[0] : req.protocol}://${req.get('host')}`).replace(/\/$/, '');
const safeAdmin = (a) => ({ id: a.id, name: a.name, email: a.email, role: a.role, must_change: !!a.must_change, can_verify_payments: L.canVerifyPayments(a), roleLabel: (ROLES[a.role] || {}).label || a.role, perms: permsOf(a), access: a.grant || null, scoped: S.isManager(a) });
let prefix = SETTINGS.DEFAULTS.name_prefix; // refreshed whenever settings are read for a list
const shortName = (s) => SETTINGS.shortName(s, prefix);

r.use(express.json({ limit: '200kb' }));
r.use(A.csrfGuard);

/* ======================= AUTH ======================= */
const loginLimit = lim(15, 20, 'Too many sign-in attempts. Wait a few minutes and try again.');
r.get('/auth/state', async (req, res) => {
  const [admins, a, st] = await D.together(() => A.adminCount(), () => A.currentAdmin(req), () => getSettings().catch(() => SETTINGS.DEFAULTS)); // the sign-in page must open even if the settings can’t be read
  const needsSetup = admins === 0; const setupPossible = needsSetup ? !!(await A.ensureSetupCode()) : false;
  res.json({ needsSetup, setupPossible, admin: a ? safeAdmin(a) : null, mailConfigured: mailer.configured(), shopUrl: L.shopUrl(), loginIntro: st.login_intro === '1' });
});
r.post('/auth/setup', loginLimit, async (req, res) => {
  if ((await A.adminCount()) > 0) return res.status(403).json({ error: 'Setup is already done. Sign in instead.' });
  const { name, email, password, code } = req.body || {};
  if (!(await A.checkSetupCode(code))) return res.status(403).json({ error: config.app().onVercel ? 'The setup code is wrong. Use the SETUP_KEY value saved in Vercel.' : 'The setup code is wrong. Find it in the terminal where the server is running.' });
  const n = L.clean(name, 80); const em = L.clean(email, 254).toLowerCase();
  if (n.length < 2) return res.status(400).json({ error: 'Enter your name.' });
  if (!EMAIL.test(em)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const p = A.passwordProblem(password, em); if (p) return res.status(400).json({ error: p });
  let id;
  try {
    id = await D.tx(async () => {
      await D.query('LOCK TABLE portal.admins IN EXCLUSIVE MODE');
      if ((await A.adminCount()) > 0) throw Object.assign(new Error('race'), { race: true });
      return (await D.one('INSERT INTO portal.admins(name,email,password_hash,role,can_verify_payments,created_at,last_login) VALUES(?,?,?,?,1,?,?) RETURNING id', [n, em, A.hash(password), 'owner', Date.now(), Date.now()])).id;
    });
  } catch (e) { if (e.race) return res.status(403).json({ error: 'Setup is already done. Sign in instead.' }); throw e; }
  await A.startSession(req, res, id);
  req.admin = { id, name: n }; await L.audit(req, 'setup', `Owner account created for ${em}`);
  res.json({ ok: true, admin: safeAdmin(await D.one('SELECT * FROM portal.admins WHERE id=?', [id])) });
});
r.post('/auth/login', loginLimit, async (req, res) => {
  const out = await A.attemptLogin((req.body || {}).email, (req.body || {}).password);
  if (out.error) { if (out.adminId) await L.audit({ ip: req.ip, admin: { id: out.adminId, name: '—' } }, 'login_failed', (req.body || {}).email); return res.status(401).json({ error: out.error }); }
  const remember = (req.body || {}).remember === true;
  await A.startSession(req, res, out.admin.id, remember); req.admin = out.admin; await L.audit(req, 'login', remember ? 'remember me' : '');
  res.json({ ok: true, admin: safeAdmin(out.admin) });
});
r.post('/auth/logout', async (req, res) => { const a = await A.currentAdmin(req); if (a) { req.admin = a; await L.audit(req, 'logout', ''); } await A.endSession(req, res); res.json({ ok: true }); });

// Always answers the same way so nobody can find out which emails have an account.
r.post('/auth/forgot', lim(30, 6, 'Too many requests. Please wait a while and try again.'), async (req, res) => {
  const em = L.clean((req.body || {}).email, 254).toLowerCase();
  const a = EMAIL.test(em) ? await D.one('SELECT * FROM portal.admins WHERE lower(email)=? AND active=1', [em]) : null;
  if (a) {
    const st = await getSettings(); const t = await A.createResetToken(a.id); const link = `${baseUrl(req)}/admin/#/reset?token=${t}`;
    await mailer.send({ to: a.email, subject: `Reset your ${st.business_name} admin password`,
      text: O.sign(`Hi ${a.name},\n\nUse this link to choose a new password. It works once and expires in 30 minutes:\n${link}\n\nIf you didn’t ask for this, ignore this email — your password stays the same.`, st) });
    await L.audit({ ip: req.ip, admin: { id: a.id, name: a.name } }, 'reset_requested', '');
  }
  res.json({ ok: true, message: 'If that email belongs to an admin account, a reset link is on its way. It expires in 30 minutes.', mailConfigured: mailer.configured() });
});
r.post('/auth/reset', loginLimit, async (req, res) => {
  const out = await A.useResetToken((req.body || {}).token, (req.body || {}).password);
  if (out.error) return res.status(400).json({ error: out.error });
  await L.audit({ ip: req.ip, admin: { id: out.admin.id, name: out.admin.name } }, 'password_reset', '');
  res.json({ ok: true });
});

/* ======================= everything below needs a session ======================= */
r.use(A.requireAdmin);
let prefixAt = 0;
r.use(async (req, res, next) => { res.set('Cache-Control', 'no-store'); if (Date.now() - prefixAt > 30000) { const cold = !prefixAt; prefixAt = Date.now(); const p = getSettings().then((st) => { prefix = st.name_prefix; }, () => { prefixAt = 0; }); if (cold) await p; } next(); }); // after the first time it is renewed alongside the request, not before it

r.use(S.gate); // shop managers: only the addresses on their list, only their own shops' orders
r.get('/auth/me', (req, res) => res.json({ admin: safeAdmin(req.admin) }));
r.post('/auth/change-password', loginLimit, async (req, res) => {
  const { current, password } = req.body || {};
  const a = await D.one('SELECT * FROM portal.admins WHERE id=?', [req.admin.id]);
  if (!bcrypt.compareSync(String(current || ''), a.password_hash)) return res.status(400).json({ error: 'Your current password is incorrect.' });
  const p = A.passwordProblem(password, a.email); if (p) return res.status(400).json({ error: p });
  if (password === current) return res.status(400).json({ error: 'Choose a password you haven’t used just now.' });
  await D.run('UPDATE portal.admins SET password_hash=?, must_change=0 WHERE id=?', [A.hash(password), a.id]);
  const keep = A.sha(A.readCookie(req, 'pl_admin')); await D.run('DELETE FROM portal.sessions WHERE admin_id=? AND token_hash<>?', [a.id, keep]);
  await L.audit(req, 'password_changed', ''); res.json({ ok: true });
});
r.post('/auth/logout-all', async (req, res) => { await D.run('DELETE FROM portal.sessions WHERE admin_id=?', [req.admin.id]); await A.endSession(req, res); await L.audit(req, 'logout_all', ''); res.json({ ok: true }); });

/* ======================= ADMIN USERS (owner) ======================= */
const genPassword = () => { const c = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; let s = ''; const b = crypto.randomBytes(14); for (const x of b) s += c[x % c.length]; return s + '7'; };
r.get('/admins', need('admins.manage'), async (req, res) => {
  res.json({ admins: (await D.all('SELECT id,name,email,role,active,created_at,last_login,must_change,can_verify_payments,permissions FROM portal.admins ORDER BY created_at')).map((a) => ({ ...a, permissions: listOf(a.permissions), roleLabel: (ROLES[a.role] || {}).label || a.role })), mailConfigured: mailer.configured(), grantable: GRANTABLE });
});
// Makes the account and sends the invitation. `more` adds what else belongs to it (shops, permissions), all or nothing.
async function addAccount(req, b, more) {
  let made;
  const n = L.clean(b.name, 80); const em = L.clean(b.email, 254).toLowerCase(); const role = Object.hasOwn(ROLES, b.role) ? b.role : 'admin';
  if (n.length < 2) return { status: 400, error: 'Enter a name.' };
  if (!EMAIL.test(em)) return { status: 400, error: 'Enter a valid email address.' };
  if (await D.one('SELECT 1 x FROM portal.admins WHERE lower(email)=?', [em])) return { status: 409, error: 'An admin with this email already exists.' };
  const temp = genPassword();
  await D.tx(async () => { made = await D.one('INSERT INTO portal.admins(name,email,password_hash,role,must_change,can_verify_payments,created_at) VALUES(?,?,?,?,1,?,?) RETURNING id', [n, em, A.hash(temp), role, role === 'owner' ? 1 : 0, Date.now()]); if (more) await more(made.id); });
  await L.audit(req, 'admin_created', `${em} (${role})`);
  const st = await getSettings(); const m = await mailer.send({ to: em, subject: `You’ve been added to ${st.business_name}`,
    text: O.sign(`Hi ${n},\n\n${req.admin.name} added you as ${role === 'owner' ? 'an owner' : role === 'admin' ? 'an admin' : role === 'staff' ? 'a staff member' : role === 'rider' ? 'a delivery person' : 'a ' + ROLES[role].label.toLowerCase()}.\nSign in at ${baseUrl(req)}/admin/\nEmail: ${em}\nTemporary password: ${temp}\n\nYou’ll be asked to choose your own password on first sign-in.${role === 'developer' ? ' You can only sign in while the owner has switched maintenance access on.' : ''}`, st) });
  return { id: made.id, tempPassword: temp, emailed: !!m.sent };
}
r.post('/admins', need('admins.manage'), async (req, res) => { const x = await addAccount(req, req.body || {}); if (x.error) return res.status(x.status).json({ error: x.error }); res.status(201).json({ ok: true, ...x }); });
async function guardAdminTarget(req, res) {
  const t = await D.one('SELECT * FROM portal.admins WHERE id=?', [Number(req.params.id) || 0]);
  if (!t) { res.status(404).json({ error: 'Admin not found.' }); return null; }
  return t;
}
const otherActiveOwners = async (id) => (await D.one("SELECT COUNT(*) n FROM portal.admins WHERE role='owner' AND active=1 AND id<>?", [id])).n;
r.patch('/admins/:id', need('admins.manage'), async (req, res) => {
  const t = await guardAdminTarget(req, res); if (!t) return;
  const b = req.body || {}; const active = b.active == null ? t.active : (b.active ? 1 : 0); const role = b.role == null ? t.role : b.role; if (!Object.hasOwn(ROLES, role)) return res.status(400).json({ error: 'Choose a role.' }); if (b.permissions != null && (!Array.isArray(b.permissions) || b.permissions.some((p) => !GRANTABLE.includes(p)))) return res.status(400).json({ error: 'That permission can’t be given.' });
  const extra = role === t.role && ['manager', 'staff'].includes(role) ? listOf(t.permissions) : role !== 'super_admin' ? [] : b.permissions != null ? [...new Set(b.permissions)] : t.role === role ? listOf(t.permissions) : []; // changing role always starts without extras
  const name = b.name != null ? L.clean(b.name, 80) : t.name; if (name.length < 2) return res.status(400).json({ error: 'Enter a name.' });
  if (t.id === req.admin.id && (!active || role !== 'owner')) return res.status(400).json({ error: 'You can’t turn off or demote your own account.' });
  if (t.role === 'owner' && (!active || role !== 'owner') && !(await otherActiveOwners(t.id))) return res.status(400).json({ error: 'There must be at least one active owner.' });
  if (t.role === 'rider' && (!active || role !== 'rider') && (await require('../dispatch').busy(t.id))) return res.status(409).json({ error: `${t.name} still has deliveries. Give them to someone else first.` });
  const canPay = !['admin', 'super_admin'].includes(role) ? (role === 'owner' ? 1 : 0) : b.can_verify_payments == null ? t.can_verify_payments : (b.can_verify_payments ? 1 : 0);
  await D.run('UPDATE portal.admins SET name=?, role=?, active=?, can_verify_payments=?, permissions=? WHERE id=?', [name, role, active, canPay, JSON.stringify(extra), t.id]);
  if (!active || role !== t.role) await D.run('DELETE FROM portal.sessions WHERE admin_id=?', [t.id]); if (role !== t.role) await D.run('DELETE FROM portal.manager_shops WHERE admin_id=?', [t.id]);
  await L.audit(req, 'admin_updated', `${t.email}: active=${active} role=${role} verify_payments=${canPay}${extra.length ? ' extras=' + extra.join('+') : ''}`); res.json({ ok: true });
});
async function resetLink(req, t) {
  const tok = await A.createResetToken(t.id); const link = `${baseUrl(req)}/admin/#/reset?token=${tok}`;
  const st = await getSettings(); const m = await mailer.send({ to: t.email, subject: `Reset your ${st.business_name} admin password`, text: O.sign(`Hi ${t.name},\n\nChoose a new password here (works once, expires in 30 minutes):\n${link}`, st) });
  await L.audit(req, 'reset_link_created', t.email); return { ok: true, link, emailed: !!m.sent };
}
r.post('/admins/:id/reset-link', need('admins.manage'), async (req, res) => { const t = await guardAdminTarget(req, res); if (t) res.json(await resetLink(req, t)); });
r.delete('/admins/:id', need('admins.manage'), async (req, res) => {
  const t = await guardAdminTarget(req, res); if (!t) return;
  if (t.id === req.admin.id) return res.status(400).json({ error: 'You can’t delete your own account.' });
  if (t.role === 'owner' && !(await otherActiveOwners(t.id))) return res.status(400).json({ error: 'There must be at least one active owner.' });
  if (t.role === 'rider' && (await require('../dispatch').busy(t.id))) return res.status(409).json({ error: `${t.name} still has deliveries. Give them to someone else first.` });
  await D.run('DELETE FROM portal.admins WHERE id=?', [t.id]); await L.audit(req, 'admin_deleted', t.email); res.json({ ok: true });
});
r.get('/audit', need('audit.view'), async (req, res) => res.json({ rows: await D.all('SELECT * FROM portal.audit ORDER BY id DESC LIMIT 200') }));

/* ======================= shared SQL ======================= */
// The shop's orders, with the portal's per-order extras. Times in the shop are ISO text ("2026-12-21T10:30:00Z"), so they compare as text.
const ORDER_FROM = 'FROM orders o LEFT JOIN portal.order_meta m ON m.order_id=o.order_id';
const ORDER_SELECT = `SELECT o.*, COALESCE(m.seen,0) seen, COALESCE(m.courier,'') courier, COALESCE(m.tracking_id,'') tracking_id ${ORDER_FROM}`;
const ITEMS = "jsonb_array_elements(CASE WHEN jsonb_typeof(COALESCE(NULLIF(o.items_json,''),'[]')::jsonb)='array' THEN o.items_json::jsonb ELSE '[]'::jsonb END)";
const CJ = (k) => `(CASE WHEN o.customer_json LIKE '{%' THEN o.customer_json::jsonb->>'${k}' END)`;
const asOrder = (row) => L.mapOrder(row, { seen: row.seen, courier: row.courier, tracking_id: row.tracking_id });
const listItems = (row) => L.itemsOf(row).map((i) => ({ name: shortName(i.displayName || i.name), variant: i.label, qty: Number(i.qty) || 0 }));

/* ======================= DASHBOARD ======================= */
const PERIODS = { today: 1, '7d': 7, '30d': 30 };
// Shop times are whole seconds, so "now" is rounded up past the current second (otherwise an order placed this second is missed).
const untilNow = () => Math.ceil(Date.now() / 1000) * 1000 + 1000;
function periodRange(p) {
  if (p === 'all') return { from: 0, to: untilNow(), prevFrom: null, prevTo: null };
  const days = PERIODS[p] || 7; const from = L.istStartOfDay(days - 1);
  return { from, to: untilNow(), prevFrom: from - days * 86400000, prevTo: from, days };
}
const summarize = async (from, to) => D.one(`SELECT COUNT(*) orders, COALESCE(SUM(CASE WHEN status<>'cancelled' THEN grand_total END),0) revenue,
  COUNT(*) FILTER (WHERE status='cancelled') cancelled, COUNT(*) FILTER (WHERE status='new') pending,
  COUNT(DISTINCT customer_phone) customers FROM orders WHERE created_at>=? AND created_at<?`, [L.isoOf(from), L.isoOf(to)]);
async function bestSellers(from, limit = 8) {
  const rows = await D.all(`SELECT it->>'productId' id, MAX(COALESCE(it->>'displayName', it->>'name')) name, SUM((it->>'qty')::numeric) units,
      SUM(COALESCE((it->>'lineTotal')::numeric, (it->>'unitPrice')::numeric * (it->>'qty')::numeric)) revenue, COUNT(DISTINCT o.order_id) orders
    FROM orders o, ${ITEMS} it WHERE o.status<>'cancelled' AND o.created_at>=? GROUP BY it->>'productId' ORDER BY units DESC, revenue DESC LIMIT ?`, [L.isoOf(from), limit]);
  const imgs = rows.length ? await D.all(`SELECT id, image FROM products WHERE id IN (${rows.map(() => '?').join(',')})`, rows.map((x) => x.id)) : [];
  const im = Object.fromEntries(imgs.map((x) => [x.id, x.image]));
  return rows.map((x) => ({ ...x, name: shortName(x.name), image: im[x.id] || null }));
}
function tierFor(orders, st) { const n = Number(st.loyal_orders) || 3; return orders >= n ? 'loyal' : orders >= 2 ? 'returning' : 'new'; }
async function customerRows(where = '', args = [], order = 'orders DESC, spent DESC', limit = 500) {
  const rows = await D.all(`SELECT o.customer_phone phone, (array_agg(o.customer_name ORDER BY o.created_at DESC))[1] name,
    (array_agg(${CJ('city')} ORDER BY o.created_at DESC))[1] city, (array_agg(${CJ('state')} ORDER BY o.created_at DESC))[1] state,
    COUNT(*) orders, SUM(o.grand_total) spent, MIN(o.created_at) first_order, MAX(o.created_at) last_order
    FROM orders o WHERE o.status<>'cancelled' ${where} GROUP BY o.customer_phone ORDER BY ${order} LIMIT ${Number(limit) || 500}`, args);
  return rows.map((c) => ({ ...c, spent: L.money(c.spent || 0), first_order: L.ms(c.first_order), last_order: L.ms(c.last_order) }));
}
r.get('/dashboard', need('orders.export'), async (req, res) => {
  const st = await getSettings(); const period = ['today', '7d', '30d', 'all'].includes(req.query.period) ? req.query.period : '7d';
  const R = periodRange(period); const seriesDays = period === 'today' ? 7 : (period === 'all' ? 30 : Math.max(R.days, 7)); const since = L.istStartOfDay(seriesDays - 1); const thr = Number(st.low_stock_threshold) || 0; const span = [L.isoOf(R.from), L.isoOf(R.to)];
  const [cur, prev, raw, statusRows, places, loyalRows, low, recentRows, tot, best7, best30, bestPeriod] = await D.together(
    () => summarize(R.from, R.to), () => (R.prevFrom != null ? summarize(R.prevFrom, R.prevTo) : null),
    () => D.all(`SELECT ${L.dayExpr('created_at')} d, COUNT(*) orders, COALESCE(SUM(CASE WHEN status<>'cancelled' THEN grand_total END),0) revenue FROM orders WHERE created_at>=? GROUP BY 1`, [L.isoOf(since)]),
    () => D.all('SELECT status, COUNT(*) n FROM orders WHERE created_at>=? AND created_at<? GROUP BY status', span),
    () => D.all(`SELECT ${CJ('state')} state, ${CJ('city')} city, COUNT(*) orders, SUM(o.grand_total) revenue FROM orders o WHERE o.status<>'cancelled' AND o.mode<>'Store Pickup' AND o.created_at>=? AND o.created_at<? GROUP BY 1, 2 ORDER BY orders DESC LIMIT 8`, span),
    () => customerRows('', [], 'orders DESC, spent DESC', 6),
    () => D.all(`SELECT p.id, p.display_name AS name, v.id vid, v.label, v.stock_qty stock FROM product_variants v JOIN products p ON p.id=v.product_id
      WHERE p.active=1 AND v.available=1 AND v.price IS NOT NULL AND v.stock_qty<=? ORDER BY v.stock_qty, p.display_name LIMIT 12`, [thr]),
    () => D.all(`${ORDER_SELECT} ORDER BY o.created_at DESC, o.order_id DESC LIMIT 6`),
    () => D.one(`SELECT (SELECT COUNT(*) ${ORDER_FROM} WHERE COALESCE(m.seen,0)=0) unseen, (SELECT COUNT(*) FROM product_variants) tracked, (SELECT COUNT(*) FROM products WHERE active=1) products, (SELECT COUNT(DISTINCT customer_phone) FROM orders) customers`),
    () => bestSellers(L.istStartOfDay(6)), () => bestSellers(L.istStartOfDay(29)), () => (period === '7d' || period === '30d' ? null : bestSellers(R.from)));
  const map = Object.fromEntries(raw.map((x) => [x.d, x])); const series = [];
  for (let i = seriesDays - 1; i >= 0; i--) { const d = new Date(L.istStartOfDay(i) + L.IST * 1000).toISOString().slice(0, 10); series.push({ day: d, orders: (map[d] || {}).orders || 0, revenue: (map[d] || {}).revenue || 0 }); }
  const recent = recentRows.map(asOrder).map((o) => ({ id: o.id, number: o.number, name: o.name, city: o.pickup ? 'Store pickup' : o.city, total: o.total, status: o.status, payment_status: o.payment_status, created_at: o.created_at, seen: o.seen }));
  res.json({ period, cur, prev, series, status: statusRows.map((x) => ({ status: L.FROM_SHOP[x.status] || x.status, n: x.n })), places, loyal: loyalRows.map((c) => ({ ...c, tier: tierFor(c.orders, st) })), low, recent, unseen: tot.unseen, threshold: thr, tracked: tot.tracked, loyalAt: Number(st.loyal_orders) || 3,
    best7, best30, bestPeriod: bestPeriod || (period === '7d' ? best7 : best30), totals: { products: tot.products, customers: tot.customers } });
});

/* ======================= ORDERS ======================= */
// Quick filters shown as chips on the Orders page (fixed SQL, no user input inside).
const VIEWS = {
  new: "o.status='new'",
  verify: "o.payment_method='upi' AND o.pay_status IN ('unpaid','processing') AND o.status<>'cancelled'",
  pending_payment: "o.pay_status IN ('unpaid','processing','failed') AND o.status<>'cancelled'",
  paid: "o.pay_status='paid'",
  preparing: "o.status IN ('confirmed','preparing')",
  packed: "o.status IN ('packed','ready')",
  dispatched: "o.status='dispatched'",
  delivered: "o.status='completed'",
  cancelled: "o.status='cancelled'"
};
// every chip's number in one question
const countEach = (sets) => D.one(`SELECT ${Object.entries(sets).map(([k, sql]) => `COUNT(*) FILTER (WHERE ${sql}) "${k}"`).join(', ')}, COUNT(*) "all" FROM orders o`);
function orderFilter(q) {
  const w = []; const a = [];
  if (q.status && L.TO_SHOP[q.status]) { w.push('o.status=?'); a.push(L.TO_SHOP[q.status]); }
  if (q.view && VIEWS[q.view]) w.push(VIEWS[q.view]);
  if (q.active === '1') w.push("o.status NOT IN ('completed','cancelled')");
  if (L.PAY_STATUSES.includes(q.payment)) { w.push('o.pay_status=?'); a.push(q.payment); }
  if (q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from)) { w.push('o.created_at>=?'); a.push(L.isoOf(Date.parse(q.from + 'T00:00:00+05:30'))); }
  if (q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to)) { w.push('o.created_at<?'); a.push(L.isoOf(Date.parse(q.to + 'T00:00:00+05:30') + 86400000)); }
  if (q.state) { w.push(`${CJ('state')}=?`); a.push(String(q.state).slice(0, 60)); }
  if (q.q) {
    const s = `%${String(q.q).trim().slice(0, 60).replace(/[%_\\]/g, '')}%`;
    w.push(`(o.order_id ILIKE ? OR o.customer_name ILIKE ? OR o.customer_phone LIKE ? OR ${CJ('city')} ILIKE ? OR ${CJ('pin')} LIKE ?)`); a.push(s, s, s, s, s);
  }
  return { where: w.length ? 'WHERE ' + w.join(' AND ') : '', args: a };
}
r.get('/orders', need('orders.view'), (req, res) => S.read(req.admin, () => listOrders(req, res)));
async function listOrders(req, res) {
  const { where, args } = orderFilter(req.query); const page = Math.max(1, parseInt(req.query.page) || 1); const limit = Math.min(100, Math.max(5, parseInt(req.query.limit) || 25));
  const [total, raw, byStatus, views] = await D.together(() => D.one(`SELECT COUNT(*) n ${ORDER_FROM} ${where}`, args).then((x) => x.n), () => D.all(`${ORDER_SELECT} ${where} ORDER BY o.created_at DESC, o.order_id DESC LIMIT ? OFFSET ?`, [...args, limit, (page - 1) * limit]),
    () => D.all('SELECT status, COUNT(*) n FROM orders GROUP BY status'), () => countEach(VIEWS));
  const rows = raw.map((row) => {
    const o = asOrder(row); const items = L.itemsOf(row); const prep = L.prepOf(row);
    return { id: o.id, number: o.number, created_at: o.created_at, status: o.status, payment_method: o.payment_method, payment_status: o.payment_status,
      name: o.name, phone: o.phone, city: o.pickup ? 'Store pickup' : o.city, state: o.state, total: o.total, seen: o.seen, coupon_code: null, pickup: o.pickup,
      items: items.reduce((n, i) => n + (Number(i.qty) || 0), 0), lines: items.length, prepared: items.filter((i) => prep[L.itemKey(i)]).length, products: listItems(row) };
  });
  const counts = Object.fromEntries(byStatus.map((x) => [L.FROM_SHOP[x.status] || x.status, x.n]));
  res.json({ rows, total, page, pages: Math.max(1, Math.ceil(total / limit)), counts, views });
}
// The admin screens poll this. "since" is the newest order time (ms) the screen already knows about.
r.get('/orders/poll', need('orders.view'), async (req, res) => {
  if (!S.isManager(req.admin)) await O.afterOrders().catch((e) => console.error('[orders]', config.redact(e.message))); // branches and business emails; never holds up the screen
  await S.read(req.admin, () => pollOrders(req, res));
});
async function pollOrders(req, res) {
  const since = Number(req.query.since) || 0;
  const [n, fresh] = await D.together(() => D.one(`SELECT (SELECT MAX(created_at) FROM orders) last, (SELECT COUNT(*) ${ORDER_FROM} WHERE COALESCE(m.seen,0)=0) unseen, (SELECT COUNT(*) FROM orders WHERE status='new') pending,
      (SELECT COUNT(*) FROM orders o WHERE ${VIEWS.verify}) verify, (SELECT COUNT(*) FROM portal.order_assignments a JOIN orders o ON o.order_id=a.order_id WHERE a.state='held' AND o.status='new') held`),
    () => (since ? D.all('SELECT order_id, customer_name, grand_total FROM orders WHERE created_at>? ORDER BY created_at DESC LIMIT 5', [L.isoOf(since)]) : []));
  res.json({ latest: L.ms(n.last) || 0, fresh: fresh.map((x) => ({ id: x.order_id, number: x.order_id, name: x.customer_name, total: L.money(x.grand_total) })), unseen: n.unseen, pending: n.pending, verify: can(req.admin, 'payments.view') ? n.verify : 0, held: n.held });
}
r.get('/orders/export.csv', need('orders.export'), async (req, res) => {
  const { where, args } = orderFilter(req.query);
  const rows = (await D.all(`${ORDER_SELECT} ${where} ORDER BY o.created_at DESC LIMIT 20000`, args)).map((row) => ({ o: asOrder(row), items: listItems(row) }));
  const esc = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const ist = (t) => (t ? new Date(t + L.IST * 1000).toISOString().replace('T', ' ').slice(0, 16) : '');
  const head = ['Order no', 'Placed (IST)', 'Status', 'Delivery mode', 'Payment', 'Payment status', 'Paid via', 'Transaction ID', 'Paid at (IST)', 'Customer', 'Phone', 'Address', 'City', 'State', 'PIN', 'Items', 'Subtotal', 'Delivery', 'Total', 'Courier', 'Tracking ID', 'Customer note', 'Admin note'];
  const lines = [head.join(',')].concat(rows.map(({ o, items }) => [o.number, ist(o.created_at), L.STATUS_LABEL[o.status] || o.status, o.mode, o.payment_method, L.PAY_LABEL[o.payment_status] || o.payment_status, o.paid_via ? L.PAID_VIA[o.paid_via] : '', o.payment_ref, ist(o.paid_at), o.name, o.phone,
    [o.flat, o.address, o.area].filter(Boolean).join(', '), o.city, o.state, o.pin, items.map((i) => `${i.name} (${i.variant}) x${i.qty}`).join('; '), o.subtotal, o.delivery == null ? 'TBC' : o.delivery, o.total, o.courier, o.tracking_id, o.instructions, o.admin_note].map(esc).join(',')));
  await L.audit(req, 'orders_exported', `${rows.length} rows`);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${SETTINGS.BRAND.slug}-orders-${new Date().toISOString().slice(0, 10)}.csv"` }).send('\ufeff' + lines.join('\r\n'));
});
// The uploaded logo for order sheets, when it is one of this portal's own files (nothing is fetched from elsewhere).
async function logoFile(st) { const m = /\/api\/uploads\/([a-z0-9-]+\.(?:jpg|png))$/.exec(st.brand_logo || ''); if (!m) return null; const f = await storage.get(m[1]).catch(() => null); return f ? f.data : null; }
const findOrder = async (req, res) => { const o = await L.loadOrder(req.params.id); if (!o) res.status(404).json({ error: 'Order not found.' }); return o; };
const orderError = (res, e) => { if (e instanceof L.OrderError) return res.status(e.extra.status || 400).json({ error: e.message }); throw e; };
const upsertMeta = (id, col, val) => D.run(`INSERT INTO portal.order_meta(order_id, ${col}) VALUES(?,?) ON CONFLICT (order_id) DO UPDATE SET ${col}=EXCLUDED.${col}`, [id, val]);
// Opening an order only marks it as seen — it never touches stock or payment.
r.get('/orders/:id', need('orders.view'), async (req, res) => {
  const o = await findOrder(req, res); if (!o) return;
  const [st] = await D.together(() => getSettings(), () => (o.seen ? null : upsertMeta(o.id, 'seen', 1))); if (st.branches_enabled === '1' && !S.isManager(req.admin)) await B.assign(o.id); const d = await S.read(req.admin, () => L.orderDetail(o.id, st));
  res.json({ branch: d.branch, order: { ...d.order, seen: 1 }, items: d.items, events: d.events, activity: d.activity, prep: d.prep, restock: d.restock,
    customer: { orders: d.history.n, spent: L.money(d.history.spent), tier: tierFor(d.history.n, st) },
    whatsapp: L.businessWhatsApp(st), lowThreshold: Number(st.low_stock_threshold) || 0,
    payments: [], canVerifyPayments: L.canVerifyPayments(req.admin), upi: { vpa: st.upi_vpa || '', payee: st.upi_payee || st.business_name, configured: !!st.upi_vpa } });
});
r.patch('/orders/:id', need('orders.prepare'), async (req, res) => {
  const o = await findOrder(req, res); if (!o) return;
  const b = req.body || {};
  try {
    if (b.status && b.status !== o.status) { await L.changeStatus(o.id, b.status, b.note, req.admin); await L.audit(req, 'order_status', `${o.number}: ${o.status} → ${b.status}`); }
    if (b.payment_status && b.payment_status !== o.payment_status) { await L.setPaymentStatus(o.id, b.payment_status, { reason: b.reason }, req.admin); await L.audit(req, 'order_payment', `${o.number}: ${b.payment_status}`); }
    let courier = o.courier; let tracking = o.tracking_id;
    if (b.courier !== undefined) { courier = L.clean(b.courier, 80); await upsertMeta(o.id, 'courier', courier); }
    if (b.tracking_id !== undefined) { tracking = L.clean(b.tracking_id, 80); await upsertMeta(o.id, 'tracking_id', tracking); }
    if (tracking && tracking !== o.tracking_id) await L.logActivity(o.id, 'note', req.admin, `Tracking ID ${tracking}${courier ? ' via ' + courier : ''}`);
    if (b.admin_note !== undefined) {
      const note = L.cleanMultiline(b.admin_note, 800);
      if (note !== o.admin_note) { await D.run('UPDATE orders SET admin_note=?, updated_at=? WHERE order_id=?', [note, isoNow(), o.id]); await L.logActivity(o.id, 'note', req.admin, 'Admin note updated'); }
    }
    res.json({ ok: true });
  } catch (e) { orderError(res, e); }
});

/* ---- preparation checklist ---- */
r.patch('/orders/:id/items/:itemId', need('orders.prepare'), async (req, res) => {
  const o = await findOrder(req, res); if (!o) return;
  try { await L.setItemPrepared(o.id, String(req.params.itemId), !!(req.body || {}).prepared, req.admin); res.json({ ok: true }); } catch (e) { orderError(res, e); }
});
r.post('/orders/:id/prepare-all', need('orders.prepare'), async (req, res) => {
  const o = await findOrder(req, res); if (!o) return;
  try { await L.prepareAll(o.id, req.admin); await L.audit(req, 'order_prepared', o.number); res.json({ ok: true }); } catch (e) { orderError(res, e); }
});

/* ---- payment: recorded by an admin from the bank / UPI statement ---- */
const payLimit = lim(10, 60, 'Too many payment updates. Wait a few minutes.');
r.post('/orders/:id/payment', need('payments.verify'), payLimit, async (req, res) => {
  const o = await findOrder(req, res); if (!o) return;
  const b = req.body || {};
  try {
    if (b.action === 'record') { await L.recordPayment(o.id, b, req.admin); await L.audit(req, 'payment_recorded', `${o.number}: ${b.via} ${L.clean(b.ref, 40)} ${b.amount}`); }
    else { await L.setPaymentStatus(o.id, b.status, b, req.admin); await L.audit(req, 'order_payment', `${o.number}: ${o.payment_status} → ${b.status}`); }
    res.json({ ok: true });
  } catch (e) { orderError(res, e); }
});
// Payments page: orders by payment state. The shop has no customer "I paid" step, so the list is orders, not claims.
const PAY_TABS = {
  awaiting: "o.payment_method='upi' AND o.pay_status IN ('unpaid','processing') AND o.status<>'cancelled'",
  later: "o.payment_method<>'upi' AND o.pay_status IN ('unpaid','processing') AND o.status<>'cancelled'",
  paid: "o.pay_status='paid'",
  problem: "o.pay_status IN ('failed','refunded','cancelled')"
};
// what a payment card shows, and nothing more: 200 whole orders were a slow download, and sent addresses this page never uses
const PAY_CARD = ['id', 'number', 'created_at', 'name', 'phone', 'status', 'total', 'delivery_known', 'payment_method', 'payment_status', 'upi_reference', 'paid_via', 'payment_ref', 'paid_amount', 'paid_at', 'payment_verified_by', 'payment_note'];
r.get('/payments', need('payments.view'), async (req, res) => {
  const tab = PAY_TABS[req.query.status] ? req.query.status : 'awaiting';
  const [raw, n, st] = await D.together(() => D.all(`${ORDER_SELECT} WHERE ${PAY_TABS[tab]} ORDER BY ${tab === 'paid' ? 'o.pay_at DESC NULLS LAST' : 'o.created_at ASC'} LIMIT 200`), () => countEach(PAY_TABS), () => getSettings());
  const rows = raw.map((row) => { const o = asOrder(row); return { ...Object.fromEntries(PAY_CARD.map((k) => [k, o[k]])), products: listItems(row) }; });
  const counts = Object.fromEntries(Object.keys(PAY_TABS).map((k) => [k, n[k]]));
  res.json({ rows, counts, status: tab, canVerify: L.canVerifyPayments(req.admin), upi: { vpa: st.upi_vpa || '', payee: st.upi_payee || st.business_name, configured: !!st.upi_vpa } });
});
r.get('/orders/:id/payments', need('payments.view'), async (req, res) => {
  const o = await findOrder(req, res); if (!o) return;
  const activity = (await D.all("SELECT * FROM order_activity WHERE order_id=? AND kind LIKE 'payment%' ORDER BY at DESC, id DESC", [o.id]))
    .map((a) => ({ id: a.id, at: L.ms(a.at), kind: a.kind, admin_name: a.admin_id || '', detail: a.detail || '' }));
  res.json({ number: o.number, payments: [], activity });
});

/* ---- WhatsApp: build the message; the admin reviews it and presses Send inside WhatsApp ---- */
r.get('/orders/:id/whatsapp', need('orders.view'), async (req, res) => {
  const o = await findOrder(req, res); if (!o) return;
  const st = await getSettings(); const d = await S.read(req.admin, () => L.orderDetail(o.id, st)); const wa = L.businessWhatsApp(st); const message = L.buildOrderMessage(d, st);
  const text = encodeURIComponent(message);
  await L.logActivity(o.id, 'whatsapp_prepared', req.admin, wa.number ? `Message prepared for +${wa.number}` : 'Message prepared (no business number configured)');
  res.json({ number: wa.number, source: wa.source, message,
    url: wa.number ? `https://wa.me/${wa.number}?text=${text}` : null,
    webUrl: wa.number ? `https://web.whatsapp.com/send?phone=${wa.number}&text=${text}` : null,
    appUrl: wa.number ? `whatsapp://send?phone=${wa.number}&text=${text}` : null });
});
// Only things the browser can honestly report. "Opened" ≠ sent or delivered: WhatsApp click-to-chat never reports back.
const CLIENT_EVENTS = { whatsapp_opened: 'WhatsApp opened with the order message (not a delivery confirmation)', whatsapp_copied: 'Order message copied to clipboard' };
r.post('/orders/:id/activity', need('orders.view'), async (req, res) => {
  const o = await findOrder(req, res); if (!o) return;
  const kind = String((req.body || {}).kind || ''); if (!CLIENT_EVENTS[kind]) return res.status(400).json({ error: 'Unknown event.' });
  const via = ['app', 'web', 'link'].includes(req.body.via) ? req.body.via : 'link';
  await L.logActivity(o.id, kind, req.admin, CLIENT_EVENTS[kind] + (kind === 'whatsapp_opened' ? ` · via ${via === 'web' ? 'WhatsApp Web' : via === 'app' ? 'WhatsApp app' : 'wa.me link'}` : ''));
  res.json({ ok: true });
});

/* ---- order sheet PDF ---- */
r.get('/orders/:id/pdf', need('orders.view'), lim(5, 60, 'Too many PDFs at once. Wait a minute.'), async (req, res) => {
  const o = await findOrder(req, res); if (!o) return;
  const st = await getSettings(); const d = await S.read(req.admin, () => L.orderDetail(o.id, st)); const download = req.query.download === '1'; const name = PDF.fileName(o, st);
  let doc; try { doc = PDF.orderPdf(d, st, await logoFile(st)); } catch (e) { console.error('[pdf]', e); return res.status(500).json({ error: 'Couldn’t create the PDF. Please try again.' }); }
  await L.logActivity(o.id, download ? 'pdf_downloaded' : 'pdf_generated', req.admin, download ? `${name} sent to the browser as a download` : `${name} generated and opened for preview`);
  await L.audit(req, 'order_pdf', `${o.number}${download ? ' (download)' : ''}`);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${name}"`, 'Cache-Control': 'no-store, private' });
  doc.pipe(res);
});

/* ---- stock history for one size ---- */
r.get('/stock-moves/:pid/:vid', need('orders.view'), async (req, res) => {
  const rows = await D.all('SELECT m.*, m.order_id AS number FROM portal.stock_moves m WHERE m.product_id=? AND m.variant_id=? ORDER BY m.id DESC LIMIT 100', [req.params.pid, req.params.vid]);
  res.json({ rows });
});

/* ======================= PRODUCTS & STOCK (the shop's catalogue) ======================= */
// Shop sections are product tags in the shop ("bestseller", "popular", "new arrival", "recommended").
const COL_TAG = { bestsellers: 'bestseller', popular: 'popular', newArrivals: 'new arrival', recommended: 'recommended' };
const TAG_COL = { bestseller: 'bestsellers', bestsellers: 'bestsellers', popular: 'popular', new: 'newArrivals', 'new arrival': 'newArrivals', 'new arrivals': 'newArrivals', recommended: 'recommended' };
const tagsOf = (p) => { const t = L.json(p.tags_json, []); return Array.isArray(t) ? t.map((x) => String(x).toLowerCase()) : []; };
const varOut = (v) => ({ ...(v.sku ? { sku: v.sku } : {}), ...(v.barcode ? { barcode: v.barcode } : {}), id: v.id, label: v.label, mrp: v.mrp, price: v.price, stock: v.stock_qty, available: v.available ? 1 : 0, sort: v.sort_order });
async function loadProducts() {
  const [catRows, prods, vars] = await D.together(() => D.all('SELECT id, name, sort_order FROM categories ORDER BY sort_order, name'), () => D.all('SELECT id, name, display_name, brand, category_id, image, intro, active, tags_json FROM products ORDER BY sort_order, display_name'), () => D.all('SELECT v.*, c.sku, c.barcode FROM product_variants v LEFT JOIN portal.variant_codes c ON c.product_id=v.product_id AND c.variant_id=v.id ORDER BY v.sort_order, v.label')); const cats = catRows.map((c) => ({ id: c.id, name: c.name, sort: c.sort_order }));
  const by = {}; vars.forEach((v) => (by[v.product_id] = by[v.product_id] || []).push(varOut(v)));
  return { categories: cats, products: prods.map((p) => ({ id: p.id, name: p.name, display_name: p.display_name, category_id: p.category_id, image: p.image || null,
    brand: p.brand || '', intro: p.intro || '', active: p.active ? 1 : 0, tag_label: '',
    collections: [...new Set(tagsOf(p).map((t) => TAG_COL[t]).filter(Boolean))], variants: by[p.id] || [] })) };
}
r.get('/products', need('products.edit'), async (req, res) => { const [p, st] = await D.together(() => loadProducts(), () => getSettings()); res.json({ ...p, lowThreshold: Number(st.low_stock_threshold) || 0, stockRequired: true }); });
// the long texts of one product, for the editor: with thousands of products they would make the list too heavy
r.get('/products/:id', need('products.edit'), async (req, res) => { const p = await D.one('SELECT id, description, details FROM products WHERE id=?', [req.params.id]); if (!p) return res.status(404).json({ error: 'Product not found.' }); res.json({ id: p.id, description: p.description || '', details: p.details || '' }); });
r.patch('/products/:id', need('products.edit'), async (req, res) => { const on = (req.body || {}).active; if (typeof on !== 'boolean') return res.status(400).json({ error: 'Choose show or hide.' }); const p = await D.one('UPDATE products SET active=?, updated_at=? WHERE id=? RETURNING name', [on ? 1 : 0, isoNow(), req.params.id]); if (!p) return res.status(404).json({ error: 'Product not found.' }); await L.audit(req, on ? 'product_shown' : 'product_hidden', p.name); res.json({ ok: true }); });
const numOrNull = (v) => (v === '' || v == null ? null : Number(v));
const slug = (s) => String(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const MAX_STOCK = 100000;
function parseVariants(list) {
  const seen = new Set(); const out = [];
  list.slice(0, 20).forEach((v, i) => {
    const label = L.clean(v.label, 60); if (!label) throw new Error('Every size needs a label, like “500 ml”.');
    const price = numOrNull(v.price); const mrp = numOrNull(v.mrp); const stock = numOrNull(v.stock);
    if (price != null && !(price >= 0 && price <= 1000000)) throw new Error(`The price for ${label} isn’t valid.`);
    if (mrp != null && !(mrp >= 0 && mrp <= 1000000)) throw new Error(`MRP for ${label} isn’t valid.`);
    // The shop needs a stock number for every size, and blocks a size at checkout once it reaches 0.
    if (stock == null || !(Number.isInteger(stock) && stock >= 0 && stock <= MAX_STOCK)) throw new Error(`Enter the stock for ${label} as a whole number (0 means sold out).`);
    const avail = !(v.available === false || v.available === 0 || v.available === '0');
    if (avail && !(price > 0)) throw new Error(`Enter a price for ${label}, or untick “Show” to hide that size.`);
    let id = (v.id && slug(v.id)) || slug(label) || 'size-' + (i + 1); while (seen.has(id)) id += '-' + (i + 1); seen.add(id);
    out.push({ id, label, mrp, price, stock, available: avail ? 1 : 0, sort: i });
  });
  if (!out.length) throw new Error('Add at least one size with a price.');
  return out;
}
async function writeVariants(pid, variants, by) {
  const list = parseVariants(variants); const split = await B.enabled(); // with branches on, stock belongs to a branch and is changed there
  const existing = Object.fromEntries((await D.all('SELECT * FROM product_variants WHERE product_id=? FOR UPDATE', [pid])).map((v) => [v.id, v]));
  for (const v of list) {
    const ex = existing[v.id];
    if (ex) {
      if (split && ex.stock_qty !== v.stock) throw new Error(`Stock for ${v.label} is kept per branch. Change it in Settings → Stores and branches; everything else here can be saved.`);
      await D.run('UPDATE product_variants SET label=?, mrp=?, price=?, stock_qty=?, available=?, sort_order=? WHERE product_id=? AND id=?', [v.label, v.mrp, v.price, v.stock, v.available, v.sort, pid, v.id]);
      if (ex.stock_qty !== v.stock) await L.logMove(pid, v.id, v.stock - (ex.stock_qty || 0), 'manual_set', { by, note: 'product edit' });
    } else {
      await D.run('INSERT INTO product_variants(id, product_id, label, mrp, price, available, stock_qty, sort_order) VALUES(?,?,?,?,?,?,?,?)', [v.id, pid, v.label, v.mrp, v.price, v.available, v.stock, v.sort]);
      await L.logMove(pid, v.id, v.stock, 'manual_set', { by, note: 'new size' }); if (split && v.stock > 0) await B.addTo(await B.mainBranch(), pid, v.id, v.stock);
    }
  }
  const keep = list.map((v) => v.id);
  // Removing a size only removes it from the catalogue. Past orders keep their own copy of the item.
  await D.run(`DELETE FROM product_variants WHERE product_id=? AND id NOT IN (${keep.map(() => '?').join(',')})`, [pid, ...keep]);
}
const IMAGE_OK = (s) => !s.includes('..') && (/^assets\/[A-Za-z0-9._/\-]+$/.test(s) || /^https:\/\/[^\s"'<>]+$/.test(s));
async function productFields(b, current) {
  const name = L.clean(b.name, 140); const dn = L.clean(b.display_name || b.name, 120);
  if (name.length < 2) throw new Error('Enter a product name.');
  if (!(await D.one('SELECT 1 x FROM categories WHERE id=?', [String(b.category_id || '')]))) throw new Error('Choose a category.');
  const image = b.image ? String(b.image).trim().slice(0, 500) : null; if (image && !IMAGE_OK(image)) throw new Error('That image isn’t valid. Upload it again.');
  const cols = (Array.isArray(b.collections) ? b.collections : []).filter((c) => COL_TAG[c]);
  // keep any other tags the shop's own admin set; replace only the four section tags
  const other = current ? tagsOf(current).filter((t) => !TAG_COL[t]) : [];
  const tags = [...new Set([...other, ...cols.map((c) => COL_TAG[c])])].slice(0, 12);
  const brand = b.brand === undefined ? (current ? current.brand : null) : L.clean(b.brand, 80); return { name, dn, brand: brand || (current && current.brand) || 'Paramparik Life', category_id: String(b.category_id), image, intro: L.clean(b.intro, 160), description: L.cleanMultiline(b.description, 2000), details: L.cleanMultiline(b.details, 1200), tags: JSON.stringify(tags), active: b.active === false || b.active === 0 ? 0 : 1 };
}
const bad = (res, e) => { if (e && e.code) throw e; res.status(400).json({ error: e.message }); };
r.post('/products', need('products.edit'), async (req, res) => {
  try {
    const f = await productFields(req.body || {}); const now = isoNow(); const base = slug(f.name) || 'product'; let id = base; let n = 1;
    while (await D.one('SELECT 1 x FROM products WHERE id=?', [id])) id = base + '-' + ++n;
    await D.tx(async () => {
      await D.run(`INSERT INTO products(id, name, display_name, brand, category_id, image, intro, description, details, tags_json, active, sort_order, created_at, updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [id, f.name, f.dn, f.brand, f.category_id, f.image, f.intro, f.description, f.details, f.tags, f.active, -1, now, now]);
      await writeVariants(id, Array.isArray(req.body.variants) ? req.body.variants : [], req.admin.name);
    });
    await L.audit(req, 'product_created', f.name); res.status(201).json({ ok: true, id });
  } catch (e) { bad(res, e); }
});
r.put('/products/:id', need('products.edit'), async (req, res) => {
  const p = await D.one('SELECT * FROM products WHERE id=?', [req.params.id]); if (!p) return res.status(404).json({ error: 'Product not found.' });
  try {
    const f = await productFields(req.body || {}, p);
    await D.tx(async () => {
      await D.run('UPDATE products SET name=?, display_name=?, brand=?, category_id=?, image=?, intro=?, description=?, details=?, tags_json=?, active=?, updated_at=? WHERE id=?',
        [f.name, f.dn, f.brand, f.category_id, f.image, f.intro, f.description, f.details, f.tags, f.active, isoNow(), p.id]);
      await writeVariants(p.id, Array.isArray(req.body.variants) ? req.body.variants : [], req.admin.name);
    });
    await L.audit(req, 'product_updated', f.name); res.json({ ok: true });
  } catch (e) { bad(res, e); }
});
// Deleting removes it from the live shop for good, so only the owner can. Past orders keep their own copy of the items.
r.delete('/products/:id', need('products.delete'), async (req, res) => {
  const p = await D.one('SELECT * FROM products WHERE id=?', [req.params.id]); if (!p) return res.status(404).json({ error: 'Product not found.' });
  await D.tx(async () => { await D.run('DELETE FROM product_variants WHERE product_id=?', [p.id]); await D.run('DELETE FROM products WHERE id=?', [p.id]); });
  await L.audit(req, 'product_deleted', `${p.id} ${p.name}`); res.json({ ok: true });
});
// quick edits from the product list: stock, price, availability
r.patch('/variants/:pid/:vid', need('products.edit'), async (req, res) => {
  const b = req.body || {};
  const out = await D.tx(async () => {
    const v = await D.one('SELECT * FROM product_variants WHERE product_id=? AND id=? FOR UPDATE', [req.params.pid, req.params.vid]);
    if (!v) return { status: 404, error: 'Size not found.' };
    const up = {};
    if (('stock' in b || 'delta' in b) && (await B.enabled())) return { status: 400, error: 'Stock is kept per branch. Change it in Settings → Stores and branches.' };
    if ('stock' in b) { const s = numOrNull(b.stock); if (s == null || !(Number.isInteger(s) && s >= 0 && s <= MAX_STOCK)) return { status: 400, error: 'Enter the stock as a whole number (0 means sold out).' }; up.stock_qty = s; }
    if ('delta' in b) { const d = Math.trunc(Number(b.delta)); if (!d) return { status: 400, error: 'Enter how many to add or remove.' }; up.stock_qty = Math.min(MAX_STOCK, Math.max(0, (v.stock_qty || 0) + d)); }
    if ('price' in b) { const p = Number(b.price); if (!(p >= 0 && p <= 1000000)) return { status: 400, error: 'Enter a valid price.' }; up.price = p; }
    if ('mrp' in b) { const m = numOrNull(b.mrp); if (m != null && !(m >= 0 && m <= 1000000)) return { status: 400, error: 'Enter a valid MRP.' }; up.mrp = m; }
    if ('available' in b) {
      if (b.available && !((up.price ?? v.price) > 0)) return { status: 400, error: 'Add a price before showing this size.' };
      up.available = b.available ? 1 : 0;
    } else if ('stock_qty' in up && (v.stock_qty || 0) === 0 && up.stock_qty > 0 && (up.price ?? v.price) > 0 && !v.available) {
      up.available = 1; // restocking a size that sold out shows it again (same as the shop's own admin)
    }
    const ks = Object.keys(up); if (!ks.length) return { variant: varOut(v) };
    await D.run(`UPDATE product_variants SET ${ks.map((k) => k + '=?').join(',')} WHERE product_id=? AND id=?`, [...ks.map((k) => up[k]), v.product_id, v.id]);
    await D.run('UPDATE products SET updated_at=? WHERE id=?', [isoNow(), v.product_id]);
    if ('stock_qty' in up && up.stock_qty !== v.stock_qty) await L.logMove(v.product_id, v.id, up.stock_qty - (v.stock_qty || 0), 'delta' in b ? 'manual_adjust' : 'manual_set', { by: req.admin.name });
    await L.audit(req, 'variant_updated', `${v.product_id}/${v.label}: ${JSON.stringify(up)}`);
    return { variant: varOut(await D.one('SELECT * FROM product_variants WHERE product_id=? AND id=?', [v.product_id, v.id])) };
  });
  if (out.error) return res.status(out.status).json({ error: out.error });
  res.json({ ok: true, variant: out.variant });
});
r.post('/categories', need('products.edit'), async (req, res) => {
  const n = L.clean((req.body || {}).name, 60); if (n.length < 2) return res.status(400).json({ error: 'Enter a category name.' });
  const id = slug(n); if (!id) return res.status(400).json({ error: 'Use letters or numbers in the category name.' });
  if (await D.one('SELECT 1 x FROM categories WHERE id=?', [id])) return res.status(409).json({ error: 'That category already exists.' });
  await D.run('INSERT INTO categories(id, name, sort_order, icon, image) VALUES(?,?,?,?,?)', [id, n, 50, 'bottle', null]);
  await L.audit(req, 'category_created', n); res.json({ ok: true, id });
});

// Product photos go to the configured file store (server/storage.js) and are always served from /api/uploads/<name>.
// The shop shows them through the full https address saved on the product.
const IMG = [['ffd8ff', 'jpg', 'image/jpeg'], ['89504e470d0a1a0a', 'png', 'image/png'], ['52494646', 'webp', 'image/webp']];
r.post('/upload', need('products.edit'), express.raw({ type: () => true, limit: '4mb' }), async (req, res) => {
  const buf = req.body; if (!Buffer.isBuffer(buf) || buf.length < 100) return res.status(400).json({ error: 'No image received.' });
  const head = buf.subarray(0, 12).toString('hex'); let hit = null;
  for (const x of IMG) if (head.startsWith(x[0])) hit = x;
  if (hit && hit[1] === 'webp' && buf.subarray(8, 12).toString() !== 'WEBP') hit = null;
  if (!hit) return res.status(400).json({ error: 'Upload a JPG, PNG or WebP photo (max 4 MB).' });
  const name = `${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}.${hit[1]}`;
  await storage.put(name, hit[2], buf, req.admin.name);
  await L.audit(req, 'image_uploaded', name);
  res.json({ ok: true, path: `${baseUrl(req)}/api/uploads/${name}` });
});

/* ======================= CUSTOMERS (from the shop's orders) ======================= */
r.get('/customers', need('customers.view'), async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60).replace(/[%_\\]/g, '');
  const sort = { spent: 'spent DESC', recent: 'last_order DESC', orders: 'orders DESC, spent DESC' }[req.query.sort] || 'orders DESC, spent DESC';
  const [st, found] = await D.together(() => getSettings(), () => customerRows(q ? `AND (o.customer_phone LIKE ? OR o.customer_name ILIKE ? OR ${CJ('city')} ILIKE ?)` : '', q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [], sort, 500)); let rows = found.map((c) => ({ ...c, tier: tierFor(c.orders, st) }));
  if (['loyal', 'returning', 'new'].includes(req.query.tier)) rows = rows.filter((c) => c.tier === req.query.tier);
  res.json({ customers: rows, loyalAt: Number(st.loyal_orders) || 3 });
});
r.get('/customers/:phone', need('customers.view'), async (req, res) => {
  const phone = String(req.params.phone || '').replace(/[^\d+]/g, '').slice(0, 15);
  const [rows, favs] = await D.together(() => D.all('SELECT order_id, created_at, status, grand_total, pay_status FROM orders WHERE customer_phone=? ORDER BY created_at DESC LIMIT 100', [phone]), () => D.all(`SELECT MAX(COALESCE(it->>'displayName', it->>'name')) AS name, SUM((it->>'qty')::numeric) units FROM orders o, ${ITEMS} it
    WHERE o.customer_phone=? AND o.status<>'cancelled' GROUP BY it->>'productId' ORDER BY units DESC LIMIT 5`, [phone]));
  const orders = rows.map((x) => ({ id: x.order_id, number: x.order_id, created_at: L.ms(x.created_at), status: L.FROM_SHOP[x.status] || x.status, total: L.money(x.grand_total), payment_status: x.pay_status }));
  const fav = favs.map((x) => ({ name: shortName(x.name), units: x.units }));
  res.json({ orders, favourites: fav });
});

/* ======================= NEON SERVICES (Auth + Realtime) ======================= */
r.get('/neon-auth', need('settings.view'), async (req, res) => {
  const na = config.neonAuth();
  res.json({ enabled: Boolean(na.baseUrl), baseUrl: na.baseUrl || null, jwksUrl: na.jwksUrl || null });
});
r.get('/realtime/config', need('orders.view'), async (req, res) => {
  const rt = config.realtime();
  res.json({ enabled: Boolean(rt.url && rt.secret), url: rt.url || null });
});
r.post('/realtime/live', need('orders.view'), async (req, res) => {
  const sealed = await require('../realtime').sealRecentOrders();
  if (!sealed) return res.status(503).json({ error: 'Neon Realtime is not configured.' });
  res.json(sealed);
});

/* ======================= SETTINGS, BRANCHES, MAINTENANCE, HANDOVER ======================= */
require('./catalogue')(r, (f) => f, baseUrl);
require('./delivery')(r);
require('./dispatch')(r, { lim, addAccount, resetLink });
r.use(require('./business'));

r.use((req, res) => res.status(404).json({ error: 'Not found.' }));
module.exports = r;
