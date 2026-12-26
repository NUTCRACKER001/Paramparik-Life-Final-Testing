'use strict';
/* Running and handing over the system: health, backups, errors, maintenance access, the handover list and business emails. */
const crypto = require('crypto'); const pkg = require('../package.json');
const config = require('./config'); const D = require('./pg'); const { getSettings } = require('./db'); const migrate = require('./migrate'); const mailer = require('./mailer'); const B = require('./branches'); const SETTINGS = require('./settings');
class OpsError extends Error { constructor(m, extra) { super(m); this.extra = extra || {}; } }
const HOUR = 3600000; const text = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

/* ---------- maintenance access: off unless the owner has switched it on, for one person, for a limited time ---------- */
const MAX_HOURS = 72;
const activeGrant = (adminId) => D.one('SELECT * FROM portal.maintenance_grants WHERE admin_id=? AND ended_at IS NULL AND expires_at>? ORDER BY id DESC LIMIT 1', [adminId, Date.now()]);
const grants = () => D.all('SELECT * FROM portal.maintenance_grants ORDER BY id DESC LIMIT 50');
async function grant(owner, { admin_id, hours, reason }) {
  const h = Number(hours); const why = text(reason, 200); const a = await D.one("SELECT id, name, active FROM portal.admins WHERE id=? AND role='developer'", [Number(admin_id) || 0]);
  if (!a) throw new OpsError('Choose a developer account. Add one in Admin users first.'); if (!a.active) throw new OpsError('That account is turned off. Turn it on first.'); if (!(Number.isInteger(h) && h >= 1 && h <= MAX_HOURS)) throw new OpsError(`Choose between 1 and ${MAX_HOURS} hours.`); if (why.length < 5) throw new OpsError('Say what the access is for.'); if (await activeGrant(a.id)) throw new OpsError(`${a.name} already has access. End it first to change it.`);
  return D.one('INSERT INTO portal.maintenance_grants(admin_id, admin_name, reason, granted_by, granted_at, expires_at) VALUES(?,?,?,?,?,?) RETURNING id, admin_name, expires_at', [a.id, a.name, why, owner.name, Date.now(), Date.now() + h * HOUR]);
}
async function endGrant(owner, id) { return D.tx(async () => { const g = await D.one('SELECT * FROM portal.maintenance_grants WHERE id=? FOR UPDATE', [Number(id) || 0]); if (!g) throw new OpsError('Not found.', { status: 404 }); if (!g.ended_at) await D.run('UPDATE portal.maintenance_grants SET ended_at=?, ended_by=? WHERE id=?', [Date.now(), owner.name, g.id]); await D.run('DELETE FROM portal.sessions WHERE admin_id=?', [g.admin_id]); return g; }); }

/* ---------- health: what works and what doesn't. Names and states only, never a value or a secret ---------- */
async function health() {
  const out = []; const add = (group, name, ok, detail) => out.push({ group, name, ok, detail }); const c = config.check(); const st = await getSettings(); const v = config.build();
  let t = Date.now(); await D.one('SELECT 1 x'); add('Connections', 'Database', true, `Answers in ${Date.now() - t} ms`);
  const m = config.mail(); const lastMail = await D.one("SELECT value FROM portal.settings WHERE key='mail_checked'"); const lm = lastMail ? JSON.parse(lastMail.value) : null; add('Connections', 'Email', !m.host ? null : lm ? lm.ok : null, !m.host ? 'Not set up. Password links can still be made by the owner.' : lm ? `${lm.ok ? 'Worked' : 'Failed: ' + lm.why} when last tested, ${new Date(lm.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}` : 'Set up, not tested from here yet.');
  const fd = await require('./live').feeds(); for (const [k, l] of [['weather', 'Weather'], ['routing', 'Road distances'], ['traffic', 'Traffic']]) add('Connections', l, fd[k].state === 'ok' ? true : fd[k].state === 'failing' ? false : null, fd[k].state === 'ok' ? `${fd[k].name} answers.` : fd[k].problem || `${fd[k].name} is set up, not asked yet.`);
  add('Settings on the server', 'Required settings', !c.errors.length, c.errors.length ? c.errors.join(' ') : 'All present and well formed.'); if (c.warnings.length) add('Settings on the server', 'Worth a look', null, c.warnings.join(' '));
  const s = await migrate.status(); add('Database', 'Updates', !s.pending.length && !s.changed.length, s.pending.length ? `Waiting: ${s.pending.map((x) => x.id).join(', ')}` : s.changed.length ? `Edited after release: ${s.changed.join(', ')}` : `Up to date (${s.applied.length} applied).`);
  const dr = await B.drift(); if (await B.enabled()) add('Database', 'Branch stock', !dr.length, dr.length ? `${dr.length} size(s) don’t add up to the shop’s number. See Stores and branches.` : 'Branches add up to the shop’s stock.');
  const bk = await backups(st); add('Backups', 'Newest backup', bk.state, bk.message); const er = (await D.one('SELECT COUNT(*) n FROM portal.error_log WHERE at>?', [Date.now() - 24 * HOUR])).n; add('Errors', 'Last 24 hours', er ? null : true, er ? `${er} unexpected error(s). See below.` : 'None.');
  return { checks: out, version: { app: pkg.version, commit: v.commit || 'local', branch: v.branch, environment: c.env, region: v.region, node: process.version, storage: config.storage().provider }, errors: await D.all('SELECT at, route, message FROM portal.error_log ORDER BY id DESC LIMIT 20') };
}
async function checkMail() { let r; if (!mailer.configured()) throw new OpsError('Email isn’t set up on the server yet.'); try { await mailer.verify(); r = { ok: true, why: '' }; } catch (e) { r = { ok: false, why: text(config.redact(e.message), 160) }; } finally { mailer.close(); } await D.run("INSERT INTO portal.settings(key,value,updated_at) VALUES('mail_checked',?,?) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=EXCLUDED.updated_at", [JSON.stringify({ ...r, at: Date.now() }), Date.now()]); return r; }
// Unexpected errors, without anything private: the route's shape (no ids or searches) and a cleaned message.
async function logError(req, err) { try { const route = `${req.method} ${String(req.baseUrl || '')}${req.route ? req.route.path : String(req.path || '').split('/').slice(0, 4).join('/')}`; await D.run('INSERT INTO portal.error_log(at, route, message) VALUES(?,?,?)', [Date.now(), text(route, 120), text(config.redact((err && err.message) || err).replace(/\d{6,}/g, '…').replace(/[^\s@]+@[^\s@]+/g, '…@…'), 300)]); await D.run('DELETE FROM portal.error_log WHERE id <= (SELECT MAX(id) FROM portal.error_log) - 500'); } catch (e) { /* never makes things worse */ } }
const history = () => D.all('SELECT at, by, note FROM portal.maintenance_log ORDER BY id DESC LIMIT 100');
async function addHistory(by, note) { const n = text(note, 500); if (n.length < 5) throw new OpsError('Write what was done.'); await D.run('INSERT INTO portal.maintenance_log(at, by, note) VALUES(?,?,?)', [Date.now(), by, n]); }

/* ---------- backups reported by the backup tool (BACKUP_REPORT=true) ---------- */
async function backups(st) {
  const runs = await D.all('SELECT * FROM portal.backup_runs ORDER BY at DESC LIMIT 30'); const max = Number((st || (await getSettings())).backup_max_hours) || 48; const last = runs.find((r) => r.verified_at); const tested = runs.filter((r) => r.restored_at).sort((a, b) => b.restored_at - a.restored_at)[0]; const age = last ? (Date.now() - last.at) / HOUR : null;
  return { runs, maxHours: max, state: !last ? null : age <= max, message: !last ? 'No backup has been reported yet.' : `${age < 48 ? Math.round(age) + ' hours' : Math.round(age / 24) + ' days'} old, checked${age <= max ? '' : `. That is older than your limit of ${max} hours`}.`, tested: tested ? tested.restored_at : null };
}

/* ---------- handover list ---------- */
const STATUSES = { not_started: 'Not started', in_progress: 'In progress', waiting: 'Waiting for client', ready: 'Ready for transfer', completed: 'Completed', verified: 'Verified' };
const G = (group, guide, items) => items.map(([id, label, done]) => ({ id, group, guide, label, done }));
const ITEMS = [
  ...G('Hosting', 'DEPLOYMENT_GUIDE', [['vercel_admin', 'Admin portal project moved to the client’s Vercel team', 'The client’s team lists it, and a new deployment from there works.'], ['vercel_shop', 'Shop project moved to the client’s Vercel team', 'The same, for the shop.'], ['domain', 'Domain in the client’s name and connected', 'Both addresses open with a padlock.'], ['environments', 'Production and preview settings separated', 'Previews don’t have the live database address.'], ['deploy_access', 'Only the right people can deploy', 'The team’s members have been reviewed.']]),
  ...G('Database', 'DATABASE_SETUP', [['neon_project', 'Database project in the client’s Neon account', 'The client can open it and pays for it.'], ['db_backup', 'Automatic backups on, and a restore tested', 'Backup and recovery shows a recent tested backup.'], ['db_access', 'Database password replaced', 'Both sites work with the new password; the old one doesn’t.'], ['db_history', 'Database updates are recorded and current', 'Developer maintenance shows “Up to date”.']]),
  ...G('Communication', 'SMTP_CONFIGURATION', [['smtp', 'Email sent from the client’s own address', 'A password-reset email arrives from it.'], ['whatsapp', 'WhatsApp numbers belong to the client', 'A test order opens a chat with the right number.'], ['notify', 'Business emails go to the client', 'A test order sends one.']]),
  ...G('Payments', 'PAYMENT_CONFIGURATION', [['upi', 'UPI ID replaced with the client’s', '₹1 sent to it reached the client’s bank account.'], ['pay_people', 'The right people can record payments', 'Admin users has been reviewed.'], ['pay_note', 'Payment instructions checked by the client', 'They read correctly in the shop.']]),
  ...G('Source code', 'CLIENT_OWNERSHIP_TRANSFER', [['github', 'Both code repositories in the client’s GitHub account', 'The client is the owner of both.'], ['protection', 'The main branch is protected', 'Changes need a review before they go live.'], ['docs', 'The client has the guides and knows where they are', 'They have opened them.'], ['release', 'The live version is recorded', 'It matches the version in GitHub.']]),
  ...G('Access', 'SECURITY_GUIDE', [['owner', 'The client is the owner in this portal', 'They have signed in with their own password.'], ['developer', 'The developer’s old access has been removed', 'Not an owner here, and not in the client’s other accounts.'], ['secrets', 'Every password and key has been replaced', 'Each one in the security guide’s list.']])
];
async function handover() { const by = new Map((await D.all('SELECT * FROM portal.handover_items')).map((r) => [r.id, r])); const items = ITEMS.map((i) => ({ ...i, status: 'not_started', note: '', updated_at: null, updated_by: '', ...(by.get(i.id) || {}) })); return { items, statuses: STATUSES, done: items.filter((i) => i.status === 'verified').length, total: items.length }; }
async function setHandover(owner, id, b) {
  if (!ITEMS.some((i) => i.id === id)) throw new OpsError('Not found.', { status: 404 }); if (!STATUSES[b.status]) throw new OpsError('Choose a status.'); const note = text(b.note, 300);
  return D.tx(async () => { const cur = await D.one('SELECT status FROM portal.handover_items WHERE id=? FOR UPDATE', [id]); if (b.status === 'verified' && (!cur || !['completed', 'verified'].includes(cur.status))) throw new OpsError('Mark it Completed first. Verified means someone has checked it afterwards.'); await D.run('INSERT INTO portal.handover_items(id, status, note, updated_at, updated_by) VALUES(?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status, note=EXCLUDED.note, updated_at=EXCLUDED.updated_at, updated_by=EXCLUDED.updated_by', [id, b.status, note, Date.now(), owner.name]); return { from: cur ? cur.status : 'not_started', to: b.status }; });
}

/* ---------- business emails: each one at most once ---------- */
// There is no background worker, so this runs when staff have the portal open, and whenever a scheduler calls /api/cron/orders.
let lastRun = 0;
async function afterOrders({ force = false } = {}) {
  if (!force && Date.now() - lastRun < 20000) return { skipped: true }; lastRun = Date.now(); const st = await getSettings(); const placed = await B.assignNew(); await require('./dispatch').sweep(); try { const Z = require('./delivery'); if (await Z.on()) await require('./pricing').watch(await Z.shops()); } catch (e) { console.error('[pricing]', config.redact(e.message)); } let sent = 0; const to = st.notify_email; if (!to || !mailer.configured()) return { assigned: placed.length, sent };
  const portal = config.app().publicUrl; const link = (id) => (portal ? `\n\n${portal}/admin/#/orders/${encodeURIComponent(id)}` : ''); const todo = [];
  if (st.notify_held_order === '1' && (await B.enabled())) for (const h of await D.all("SELECT a.order_id, a.reason FROM portal.order_assignments a JOIN orders o ON o.order_id=a.order_id LEFT JOIN portal.notifications n ON n.kind='held' AND n.ref=a.order_id WHERE a.state='held' AND o.status='new' AND n.ref IS NULL ORDER BY a.at LIMIT 10")) todo.push(['held', h.order_id, `Order ${h.order_id} needs you: no branch assigned`, `Order ${h.order_id} is on hold.\n${h.reason}\n\nOpen it and choose what to do.${link(h.order_id)}`]);
  if (st.notify_new_order === '1') { const since = await D.one("SELECT at FROM portal.settings_history WHERE key='notify_new_order' AND new_value='1' ORDER BY id DESC LIMIT 1"); // only orders placed after it was switched on
    for (const o of await D.all("SELECT o.order_id, o.grand_total, o.payment_method FROM orders o LEFT JOIN portal.notifications n ON n.kind='new' AND n.ref=o.order_id WHERE n.ref IS NULL AND o.created_at>=? ORDER BY o.created_at LIMIT 10", [new Date(since ? Number(since.at) : Date.now()).toISOString().replace(/\.\d{3}Z$/, 'Z')])) todo.push(['new', o.order_id, `New order ${o.order_id}`, `A new order has come in: ${o.order_id}, ₹${Number(o.grand_total || 0).toLocaleString('en-IN')} (${o.payment_method === 'upi' ? 'UPI, check the payment' : 'pay later'}).${link(o.order_id)}`]); }
  for (const [kind, ref, subject, body] of todo) { // claimed first, so two servers can't both send it; released again if sending fails
    if ((await D.run('INSERT INTO portal.notifications(kind, ref, at) VALUES(?,?,?) ON CONFLICT DO NOTHING', [kind, ref, Date.now()])).changes !== 1) continue; const r = await mailer.send({ to, subject: `${st.business_name}: ${subject}`, text: sign(body, st) }); if (r.sent) { sent++; await D.run('UPDATE portal.notifications SET sent=1 WHERE kind=? AND ref=?', [kind, ref]); } else { await D.run('DELETE FROM portal.notifications WHERE kind=? AND ref=?', [kind, ref]); break; }
  }
  return { assigned: placed.length, sent };
}
const sign = (body, st) => `${body}\n\n${st.mail_signature || st.business_name}`;
const cronAllowed = (req) => { const want = config.app().cronSecret; const got = String(req.get('authorization') || '').replace(/^Bearer /, ''); return want.length >= 16 && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want)); };
module.exports = { OpsError, MAX_HOURS, activeGrant, grants, grant, endGrant, health, checkMail, logError, history, addHistory, backups, handover, setHandover, ITEMS, STATUSES, afterOrders, sign, cronAllowed, SETTINGS };
