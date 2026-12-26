'use strict';
/* Deliveries, the delivery person's screen, notices, and the people who work in the shops. */
const express = require('express'); const { need, can, permsOf, TICKS, START, ROLES, listOf } = require('../permissions'); const { D } = require('../db'); const X = require('../dispatch'); const L = require('../lib');
module.exports = function mount(r, { lim, addAccount, resetLink }) {
  const w = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { if (e instanceof L.OrderError) { const { status, ...extra } = e.extra; return res.status(status || 400).json({ error: e.message, ...extra }); } throw e; } };
  const oid = (req) => String(req.params.id || '').slice(0, 40); const say = (req, what, detail) => L.audit(req, what, detail); const bad = (m, extra) => new L.OrderError(m, extra);

  /* ---------- the shop's side. shop-access.js has already checked that the order is one of theirs ---------- */
  r.get('/dispatch', need('dispatch.view'), w(async (req, res) => res.json(await X.board(req.admin, req.query))));
  r.get('/orders/:id/delivery', need('dispatch.view'), w(async (req, res) => { if (!(await L.loadRow(oid(req)))) throw bad('Order not found.', { status: 404 }); res.json(await X.forOrder(oid(req), req.admin)); }));
  r.post('/orders/:id/delivery', need('dispatch.assign'), w(async (req, res) => { const d = await X.assign(oid(req), req.body || {}, req.admin); await say(req, 'delivery_assigned', `${oid(req)} to ${d.rider_name}`); res.status(201).json(await X.forOrder(oid(req), req.admin)); }));
  r.patch('/orders/:id/delivery', need('dispatch.assign'), w(async (req, res) => { await X.edit(oid(req), req.body || {}, req.admin); await say(req, 'delivery_edited', oid(req)); res.json({ ok: true }); }));
  r.post('/orders/:id/delivery/cancel', need('dispatch.move'), w(async (req, res) => { await X.callOff(oid(req), req.body || {}, req.admin); await say(req, 'delivery_called_off', oid(req)); res.json({ ok: true }); }));
  r.post('/orders/:id/delivery/returned', need('dispatch.move'), w(async (req, res) => { await X.returned(oid(req), req.admin); await say(req, 'delivery_returned', oid(req)); res.json({ ok: true }); }));
  r.post('/orders/:id/delivery/code', need('dispatch.assign'), w(async (req, res) => { const c = await X.newCode(oid(req), req.admin); await say(req, 'delivery_code', `${oid(req)}: new code`); res.json({ code: c.code }); }));
  r.get('/orders/:id/delivery/photo', need('dispatch.view'), w(async (req, res) => { const p = await X.photo(oid(req)); if (!p) throw bad('No photo.', { status: 404 }); res.set({ 'Content-Type': p.photo_mime, 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' }).send(p.photo); }));

  /* ---------- the delivery person's side: always their own id from the session, never one from the request ---------- */
  const trips = need('shop.trips');
  r.get('/rider', trips, w(async (req, res) => res.json(await X.home(req.admin))));
  r.post('/rider/duty', trips, w(async (req, res) => { const on = (req.body || {}).on === true; await X.duty(on, req.admin); await say(req, on ? 'duty_on' : 'duty_off', ''); res.json({ ok: true, on_duty: on }); }));
  r.post('/rider/location', trips, lim(1, 40, 'Too many locations at once.'), w(async (req, res) => res.json(await X.location(req.body || {}, req.admin))));
  r.put('/rider/orders/:id/photo', trips, express.raw({ type: 'image/*', limit: '3mb' }), w(async (req, res) => { await X.savePhoto(oid(req), req.body, req.admin); res.json({ ok: true }); }));
  r.post('/rider/orders/:id/:step', trips, w(async (req, res) => { const step = String(req.params.step); const x = await X.rider(oid(req), step, req.body || {}, req.admin); if (!x.again) await say(req, 'rider_' + step, oid(req)); res.json(x); }));

  /* ---------- notices: only ever your own ---------- */
  r.get('/notices', w(async (req, res) => res.json(await X.noticesFor(req.admin.id, req.query.after))));
  r.post('/notices/read', w(async (req, res) => { await X.readNotices(req.admin.id, (req.body || {}).upto); res.json({ ok: true }); }));

  /* ---------- the team: managers, staff and delivery people. A manager may only look after their own shops' staff ---------- */
  const KINDS = ['manager', 'staff', 'rider']; const team = (req, res, next) => (can(req.admin, 'team.manage') || can(req.admin, 'shop.team') ? next() : res.status(403).json({ error: 'You don’t have permission to manage the team. Ask the owner.', code: 'forbidden' }));
  const SELECT = `SELECT a.id, a.name, a.email, a.role, a.active, a.permissions, a.last_login, a.must_change, COALESCE(r.phone,'') phone, COALESCE(r.vehicle,'') vehicle, COALESCE(r.on_duty,0) on_duty, (SELECT COALESCE(array_agg(m.branch_id ORDER BY m.branch_id),'{}') FROM portal.manager_shops m WHERE m.admin_id=a.id) shops, (SELECT COUNT(*) FROM portal.deliveries d WHERE d.rider_id=a.id AND d.active=1) carrying FROM portal.admins a LEFT JOIN portal.riders r ON r.admin_id=a.id`;
  const defaults = async () => { const out = { ...START }; for (const x of await D.all('SELECT role, permissions FROM portal.role_permissions')) out[x.role] = listOf(x.permissions).filter((p) => Object.hasOwn(TICKS[x.role], p)); return out; };
  const boss = (a) => can(a, 'team.manage'); const within = (a, shops) => shops.length > 0 && shops.every((s) => a.shops.includes(s)); const grantable = (a, role) => Object.entries(TICKS[role] || {}).filter(([, [, ps]]) => boss(a) || ps.every((p) => permsOf(a).includes(p))).map(([k]) => k); // nobody can give what they don't have
  const manages = (a, t) => boss(a) || (t.role === 'staff' && within(a, t.shops) && listOf(t.permissions).every((p) => grantable(a, 'staff').includes(p))); // a sign-in link for someone who may do more would be a way up
  async function target(req) { const t = await D.one(`${SELECT} WHERE a.id=? AND a.role IN ('manager','staff','rider')`, [Number(req.params.id) || 0]); if (!t || !manages(req.admin, t)) throw bad('Not found.', { status: 404 }); return t; }
  async function check(req, role, b, was) { // cleans shops, ticks and contact details, and refuses anything the person asking may not give
    const x = {}; const me = req.admin;
    if (b.shops !== undefined) { x.shops = [...new Set((Array.isArray(b.shops) ? b.shops : []).map(Number).filter(Number.isInteger))]; if (x.shops.length && (await D.one('SELECT COUNT(*) n FROM portal.branches WHERE id=ANY(?)', [x.shops])).n !== x.shops.length) throw bad('One of those shops doesn’t exist.'); if (!boss(me) && !within(me, x.shops)) throw bad('Choose one or more of your own shops.', { status: 403 }); }
    if (b.permissions !== undefined) { x.permissions = [...new Set((Array.isArray(b.permissions) ? b.permissions : []).filter((p) => Object.hasOwn(TICKS[role] || {}, p)))]; const may = grantable(me, role); if (x.permissions.some((p) => !may.includes(p))) throw bad('You can’t give a permission you don’t have yourself.', { status: 403 }); }
    if (role === 'rider' && (b.phone !== undefined || !was)) { x.phone = L.normPhone(b.phone); if (!L.validPhone(x.phone)) throw bad('Enter the delivery person’s 10-digit mobile number.'); } if (role === 'rider' && b.vehicle !== undefined) x.vehicle = L.clean(b.vehicle, 40); return x;
  }
  async function save(id, role, x, by) {
    if (x.shops) { await D.run('DELETE FROM portal.manager_shops WHERE admin_id=?', [id]); for (const s of x.shops) await D.run('INSERT INTO portal.manager_shops(admin_id, branch_id, at, by) VALUES(?,?,?,?)', [id, s, Date.now(), by]); } if (x.permissions) await D.run('UPDATE portal.admins SET permissions=? WHERE id=?', [JSON.stringify(x.permissions), id]);
    if (role === 'rider') await D.run("INSERT INTO portal.riders(admin_id, phone, vehicle) VALUES(?,COALESCE(?,''),COALESCE(?,'')) ON CONFLICT (admin_id) DO UPDATE SET phone=COALESCE(?,portal.riders.phone), vehicle=COALESCE(?,portal.riders.vehicle)", [id, x.phone ?? null, x.vehicle ?? null, x.phone ?? null, x.vehicle ?? null]);
  }
  r.get('/team', team, w(async (req, res) => {
    const me = req.admin; const [rows, shops, def] = await D.together(() => D.all(`${SELECT} WHERE a.role IN ('manager','staff','rider') ORDER BY a.active DESC, a.name`), () => D.all('SELECT id, name, active FROM portal.branches ORDER BY active DESC, name'), defaults); const mine = rows.filter((t) => manages(me, t));
    res.json({ people: mine.map((t) => ({ ...t, permissions: listOf(t.permissions), roleLabel: ROLES[t.role].label })), shops: boss(me) ? shops : shops.filter((s) => me.shops.includes(s.id)), roles: boss(me) ? KINDS : ['staff'], ticks: Object.fromEntries(Object.entries(TICKS).map(([k, t]) => [k, grantable(me, k).map((p) => [p, t[p][0]])])), defaults: Object.fromEntries(Object.entries(def).map(([k, ps]) => [k, ps.filter((p) => grantable(me, k).includes(p))])), canDefaults: boss(me) });
  }));
  r.post('/team', team, w(async (req, res) => {
    const b = req.body || {}; if (!KINDS.includes(b.role) || (!boss(req.admin) && b.role !== 'staff')) throw bad(boss(req.admin) ? 'Choose manager, staff or delivery person.' : 'You can add staff for your own shops.', { status: boss(req.admin) ? 400 : 403 }); if (!boss(req.admin) && b.shops === undefined) b.shops = []; const x = await check(req, b.role, b);
    if (b.role !== 'staff' && (x.shops || []).length === 0 && (await D.one('SELECT 1 x FROM portal.branches LIMIT 1'))) throw bad('Choose at least one shop.'); if (b.role !== 'rider' && !x.permissions) x.permissions = (await defaults())[b.role].filter((p) => grantable(req.admin, b.role).includes(p));
    const made = await addAccount(req, { name: b.name, email: b.email, role: b.role }, (id) => save(id, b.role, x, req.admin.name)); if (made.error) return res.status(made.status).json({ error: made.error }); res.status(201).json({ ok: true, ...made });
  }));
  r.put('/team/:id', team, w(async (req, res) => {
    const b = req.body || {}; const t = await target(req); if (t.id === req.admin.id) throw bad('You can’t change your own access.', { status: 403 }); const x = await check(req, t.role, b, t); const name = b.name === undefined ? t.name : L.clean(b.name, 80); if (name.length < 2) throw bad('Enter a name.'); const active = b.active === undefined ? t.active : b.active ? 1 : 0;
    await D.tx(async () => { await D.one('SELECT id FROM portal.admins WHERE id=? FOR UPDATE', [t.id]); if (t.role === 'rider' && !active && (await X.busy(t.id))) throw bad(`${t.name} still has deliveries. Give them to someone else first.`, { status: 409 }); await save(t.id, t.role, x, req.admin.name); await D.run('UPDATE portal.admins SET name=?, active=? WHERE id=?', [name, active, t.id]); if (!active) { await D.run('DELETE FROM portal.sessions WHERE admin_id=?', [t.id]); await D.run('UPDATE portal.riders SET on_duty=0 WHERE admin_id=?', [t.id]); } });
    await say(req, 'team_updated', `${t.email}: ${x.shops ? 'shops ' + JSON.stringify(x.shops) + ' ' : ''}${x.permissions ? x.permissions.join(', ') || 'nothing ticked' : ''}${active === t.active ? '' : active ? ' turned on' : ' turned off'}`); res.json({ ok: true });
  }));
  r.post('/team/:id/reset-link', team, w(async (req, res) => { const t = await target(req); res.json(await resetLink(req, t)); }));
  r.put('/team/roles/:role', need('team.manage'), w(async (req, res) => { const role = req.params.role; if (!Object.hasOwn(TICKS, role)) throw bad('Not found.', { status: 404 }); const ps = [...new Set((Array.isArray((req.body || {}).permissions) ? req.body.permissions : []).filter((p) => Object.hasOwn(TICKS[role], p)))]; await D.run('INSERT INTO portal.role_permissions(role, permissions, updated_at, updated_by) VALUES(?,?::jsonb,?,?) ON CONFLICT (role) DO UPDATE SET permissions=EXCLUDED.permissions, updated_at=EXCLUDED.updated_at, updated_by=EXCLUDED.updated_by', [role, JSON.stringify(ps), Date.now(), req.admin.name]); await say(req, 'role_defaults', `${role}: ${ps.join(', ') || 'nothing ticked'}`); res.json({ ok: true }); }));
};
