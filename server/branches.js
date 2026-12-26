'use strict';
/* Branches: which one fills an order, and what each one has in stock.
 *
 * The rule: a whole order goes to the NEAREST active branch that has EVERY item in full. An order is never split. If no
 * branch can fill it, or the nearest can't be worked out, the order is HELD for a person to decide.
 *
 * Stock: product_variants.stock_qty stays the shop's number (what customers can buy). With branches on, it is always the sum of
 * the branches' own stock, and both are changed together in one transaction. Units promised to orders that aren't confirmed yet
 * are set aside, so two orders can't be promised the same units.
 *
 * Off by default. Until the owner switches branches on, nothing here runs and stock works exactly as it always has.
 * Locks are always taken in the same order (order, then sizes, then branch stock), so two people can't block each other.
 */
const D = require('./pg'); const { getSettings } = require('./db'); const { can } = require('./permissions');
class BranchError extends Error { constructor(m, extra) { super(m); this.extra = extra || {}; } }
const LOCK = 7265002; const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

async function enabled() { const r = await D.one("SELECT value FROM portal.settings WHERE key='branches_enabled'"); return !!r && r.value === '1'; }
const mainBranch = async () => { const r = await D.one("SELECT value FROM portal.settings WHERE key='branch_main'"); return r ? Number(r.value) || null : null; };
const list = () => D.all('SELECT b.*, COALESCE((SELECT SUM(qty) FROM portal.branch_stock s WHERE s.branch_id=b.id),0) AS units FROM portal.branches b ORDER BY b.active DESC, b.name');
const units = (items) => { const m = new Map(); for (const i of items) { const k = `${i.productId}|${i.variantId}`; m.set(k, { pid: i.productId, vid: i.variantId, name: `${i.displayName || i.name} (${i.label})`, qty: (m.get(k) || { qty: 0 }).qty + (Number(i.qty) || 0) }); } return [...m.values()].sort((a, b) => (a.pid + a.vid < b.pid + b.vid ? -1 : 1)); };
function km(a, b) { const r = Math.PI / 180; const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); }

/* ---------- choosing ---------- */
// Pure and testable. branches: [{ id, name, lat, lng, active, has: { "pid|vid": free units } }], order: { lat, lng, pickup }
function choose(branches, needs, order) {
  const ok = branches.filter((b) => b.active && needs.length && needs.every((n) => (b.has[`${n.pid}|${n.vid}`] || 0) >= n.qty));
  if (!ok.length) return { state: 'held', reason: branches.some((b) => b.active) ? 'No single branch has every item in stock.' : 'There is no active branch.' };
  if (ok.length === 1) { const b = ok[0]; const d = order.lat != null && b.lat != null ? km(order, b) : null; return { state: 'assigned', branch: b.id, km: d, reason: 'The only branch with every item in stock.' }; }
  if (order.pickup) return { state: 'held', reason: 'Store pickup: choose which branch the customer will visit.' };
  if (order.lat == null || order.lng == null) return { state: 'held', reason: 'The order has no map pin, so the nearest branch isn’t known.' };
  if (ok.some((b) => b.lat == null || b.lng == null)) return { state: 'held', reason: 'A branch that could fill this has no map position, so the nearest isn’t known.' };
  const best = ok.map((b) => ({ b, d: km(order, b) })).sort((x, y) => x.d - y.d || x.b.id - y.b.id)[0];
  return { state: 'assigned', branch: best.b.id, km: best.d, reason: 'The nearest branch with every item in stock.' };
}
// What each branch could still promise: its stock, less units already promised to other orders that haven't taken theirs yet.
async function freeStock(needs, exceptOrder) {
  const bs = (await D.all('SELECT id, name, lat, lng, active FROM portal.branches ORDER BY id')).map((b) => ({ ...b, has: {} })); const by = new Map(bs.map((b) => [b.id, b]));
  for (const n of needs) for (const r of await D.all('SELECT branch_id, CASE WHEN off=1 THEN 0 ELSE qty END qty FROM portal.branch_stock WHERE product_id=? AND variant_id=? ORDER BY branch_id FOR UPDATE', [n.pid, n.vid])) if (by.has(r.branch_id)) by.get(r.branch_id).has[`${n.pid}|${n.vid}`] = r.qty;
  const promised = await D.all(`SELECT a.branch_id, i->>'productId' pid, i->>'variantId' vid, SUM((i->>'qty')::numeric) q FROM portal.order_assignments a JOIN orders o ON o.order_id=a.order_id, jsonb_array_elements(o.items_json::jsonb) i
    WHERE a.state='assigned' AND a.stock_taken=0 AND o.status='new' AND a.order_id<>? GROUP BY 1,2,3`, [exceptOrder || '']);
  for (const p of promised) { const b = by.get(p.branch_id); const k = `${p.pid}|${p.vid}`; if (b && k in b.has) b.has[k] -= Number(p.q); }
  for (const h of await D.all("SELECT h.branch_id, i->>'productId' pid, i->>'variantId' vid, SUM((i->>'qty')::numeric) q FROM portal.delivery_holds h, jsonb_array_elements(h.items) i WHERE h.order_id IS NULL AND h.expires_at>? GROUP BY 1,2,3", [Date.now()])) { const b = by.get(h.branch_id); const k = `${h.pid}|${h.vid}`; if (b && k in b.has) b.has[k] -= Number(h.q); } return bs; // units reserved at a checkout that isn't finished
}
const locationOf = (row) => { let c = {}; try { c = JSON.parse(row.customer_json || '{}') || {}; } catch (e) { /* no location */ } const p = c.pinnedLocation || {}; return { lat: num(p.lat), lng: num(p.lng), area: c.area || '', pin: c.pin || '', pickup: (row.mode || c.mode) === 'Store Pickup' }; };
const itemsOf = (row) => { try { const a = JSON.parse(row.items_json || '[]'); return Array.isArray(a) ? a.filter((x) => x && x.productId && x.variantId) : []; } catch (e) { return []; } };
// Every decision is kept: the current one with the order, and each one ever made in assignment_log.
async function save(id, r, by) {
  const was = await D.one('SELECT branch_id FROM portal.order_assignments WHERE order_id=?', [id]); const s = r.snap || null; const p = (s && s.place) || {}; const at = Date.now(); const who = by || 'Automatic'; const fee = r.state === 'assigned' ? await require('./pricing').keep(id, s, r.source || 'portal') : null; // the first price an order was given stays
  await D.run(`INSERT INTO portal.order_assignments(order_id, branch_id, state, reason, distance_km, at, by, lat, lng, area, outside, fee, snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT (order_id) DO UPDATE SET branch_id=EXCLUDED.branch_id, state=EXCLUDED.state, reason=EXCLUDED.reason, distance_km=EXCLUDED.distance_km, at=EXCLUDED.at, by=EXCLUDED.by, lat=EXCLUDED.lat, lng=EXCLUDED.lng, area=EXCLUDED.area, outside=EXCLUDED.outside, fee=EXCLUDED.fee, snapshot=EXCLUDED.snapshot`,
    [id, r.branch || null, r.state, r.reason, r.km == null ? null : Math.round(r.km * 10) / 10, at, who, p.lat ?? null, p.lng ?? null, p.area || p.pin || '', r.outside ? 1 : 0, fee, s ? JSON.stringify(s) : null]);
  await D.run('INSERT INTO portal.assignment_log(order_id, at, by, state, from_branch, to_branch, reason, detail) VALUES(?,?,?,?,?,?,?,?)', [id, at, who, r.state, was ? was.branch_id : null, r.branch || null, r.reason, s ? JSON.stringify(s) : null]);
  const X = require('./dispatch'); if (r.state === 'assigned') await X.tell(await X.team(r.branch), 'new_order', id, `New order ${id}`); else if (!was) await X.tell(await X.heads(), 'held', id, `Order ${id} has no shop yet: ${r.reason}`); // in the portal, for whoever it concerns
}
/* Some shops take stock from the total the moment an order is placed, before the portal sees it (orders.stock_deducted=1 on a new order). Then the total
   is already right and only the branch's own count is still too high, so it is lowered when the branch is chosen. Orders from before branches were
   switched on had left the total before it was divided, so for those the count is right as well: 'done'. */
async function early(o) { if (!o.stock_deducted || o.status !== 'new') return ''; const s = await D.one("SELECT updated_at t FROM portal.settings WHERE key='branches_enabled'"); return Date.parse(o.created_at) + 999 < Number((s && s.t) || 0) ? 'done' : 'owed'; }
async function settle(orderId, needs, branchId, how) {
  if (!how) return ''; if (how === 'owed') for (const n of needs) { const r = await D.run('UPDATE portal.branch_stock SET qty=qty-? WHERE branch_id=? AND product_id=? AND variant_id=? AND qty>=?', [n.qty, branchId, n.pid, n.vid, n.qty]); if (r.changes !== 1) return n.name; } await D.run('UPDATE portal.order_assignments SET stock_taken=1 WHERE order_id=?', [orderId]); return '';
}
// With delivery zones on, the zone decides who may get it; otherwise any branch may, as before.
async function pickFor(o, needs, orderId, how) {
  const Z = require('./delivery'); const free = await freeStock(needs, orderId); if (how === 'done') for (const b of free) for (const n of needs) b.has[`${n.pid}|${n.vid}`] = 1e9; // its units were set aside long ago
  const at = locationOf(o); if (at.pickup || !(await Z.on())) return choose(free, needs, at);
  const has = (s) => { const b = free.find((x) => x.id === s.id); return !!b && needs.length > 0 && needs.every((n) => (b.has[`${n.pid}|${n.vid}`] || 0) >= n.qty); }; const r = Z.decide(await Z.shops(), at, has); return { ...r, snap: Z.snapshot(r, at, o.subtotal, r.shop ? await Z.priced(await require('./pricing').context(), r.shop, Z.where(at), o.subtotal) : null) };
}

const assignment = (id) => D.one('SELECT a.*, b.name AS branch_name FROM portal.order_assignments a LEFT JOIN portal.branches b ON b.id=a.branch_id WHERE a.order_id=?', [id]);
// Road distance and weather for the price are asked for before anything is locked.
async function ready(orderId, again) { const Z = require('./delivery'); if (D.inTx() || !(await enabled()) || !(await Z.on())) return; const o = await D.one("SELECT o.customer_json, o.mode FROM orders o LEFT JOIN portal.order_assignments a ON a.order_id=o.order_id WHERE o.order_id=? AND o.status='new' AND (a.order_id IS NULL OR (?::bool AND a.state='held'))", [orderId, !!again]); if (!o) return; const at = locationOf(o); if (!at.pickup) await Z.warm(at); }
// Decides once per order. `again` re-checks an order that is held (after a restock, say).
async function assign(orderId, { again = false, by = '' } = {}) {
  await ready(orderId, again);
  return D.tx(async () => {
    if (!(await enabled())) return null; const o = await D.one('SELECT * FROM orders WHERE order_id=? FOR UPDATE', [orderId]); if (!o) throw new BranchError('Order not found.', { status: 404 });
    const cur = await assignment(orderId); if (cur && (cur.state === 'assigned' || !again)) return cur; if (o.status !== 'new') return cur;
    const needs = units(itemsOf(o)); const how = await early(o); const r = await pickFor(o, needs, orderId, how); if (cur && cur.state === r.state && cur.reason === r.reason) return cur; await save(orderId, r, by); if (r.state === 'assigned') { const no = await settle(orderId, needs, r.branch, how); if (no) throw new BranchError(`The branch no longer has enough ${no}.`); } return { ...(await assignment(orderId)), fresh: true };
  });
}
// A person chooses. The same stock rule applies: a branch that can't fill the whole order can't be chosen by anyone.
async function assignTo(orderId, branchId, admin, why = '') {
  if (!can(admin, 'orders.assign')) throw new BranchError('You don’t have permission to choose the branch.', { status: 403 }); await ready(orderId, true);
  return D.tx(async () => {
    if (!(await enabled())) throw new BranchError('Branches are switched off.'); const o = await D.one('SELECT * FROM orders WHERE order_id=? FOR UPDATE', [orderId]); if (!o) throw new BranchError('Order not found.', { status: 404 });
    if (o.status !== 'new') throw new BranchError('This order has already been confirmed, so its branch can’t change. Cancel it first if it must move.');
    const needs = units(itemsOf(o)); let how = await early(o); const cur = await assignment(orderId); if (cur && cur.stock_taken) { for (const n of needs) await addTo(cur.branch_id, n.pid, n.vid, n.qty); await D.run('UPDATE portal.order_assignments SET stock_taken=0 WHERE order_id=?', [orderId]); how = 'owed'; } // back to the shop that had it, then taken from the new one
    const b = (await freeStock(needs, orderId)).find((x) => x.id === Number(branchId)); if (!b || !b.active) throw new BranchError('Choose an active branch.');
    const short = needs.filter((n) => (b.has[`${n.pid}|${n.vid}`] || 0) < n.qty); if (short.length) throw new BranchError(`${b.name} can’t fill the whole order: ${short.map((n) => `${n.name}: needs ${n.qty}, has ${Math.max(0, b.has[`${n.pid}|${n.vid}`] || 0)}`).join('; ')}.`);
    const at = locationOf(o); const Z = require('./delivery'); const note = String(why || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200); let snap = null;
    if (!at.pickup && (await Z.on())) { const s = (await Z.shops()).find((x) => x.id === b.id); const how = Z.covers(s, Z.where(at)); if ((!how || !s.ready) && note.length < 4) throw new BranchError(`${b.name} ${how ? 'isn’t delivering at the moment' : 'doesn’t normally deliver to this place'}. Write why it should take this order.`, { status: 409, needs_reason: true }); snap = Z.snapshot({ shop: s, how: how || 'by hand', km: at.lat != null && b.lat != null ? km(at, b) : null, serving: [] }, at, o.subtotal, await Z.priced(await require('./pricing').context(), s, Z.where(at), o.subtotal)); }
    await save(orderId, { state: 'assigned', branch: b.id, reason: `Chosen by hand.${note ? ' ' + note : ''}`, km: at.lat != null && b.lat != null ? km(at, b) : null, snap }, admin.name); const no = await settle(orderId, needs, b.id, how); if (no) throw new BranchError(`${b.name} can’t fill the whole order: not enough ${no}.`); return assignment(orderId);
  });
}
// For the order screen: every active branch, and what it is short of.
async function options(orderId) {
  return D.tx(async () => { const o = await D.one('SELECT * FROM orders WHERE order_id=?', [orderId]); if (!o) return []; const needs = units(itemsOf(o)); const at = locationOf(o); return (await freeStock(needs, orderId)).filter((b) => b.active).map((b) => ({ id: b.id, name: b.name, km: at.lat != null && b.lat != null ? Math.round(km(at, b) * 10) / 10 : null, short: needs.filter((n) => (b.has[`${n.pid}|${n.vid}`] || 0) < n.qty).map((n) => n.name) })).sort((a, b) => a.short.length - b.short.length || (a.km ?? 1e9) - (b.km ?? 1e9)); });
}

/* ---------- stock: called by lib.js inside the order's own transaction ---------- */
async function takeStock(orderId, items) { // returns a problem to show, or '' when the branch's stock has been taken
  if (!(await enabled())) return ''; let a = await assignment(orderId); if (!a || a.state !== 'assigned') a = await assign(orderId, { again: true });
  if (!a || a.state !== 'assigned') return `This order is on hold: ${a ? a.reason : 'it has no branch.'} Choose a branch first.`;
  for (const n of units(items)) { const r = await D.run('UPDATE portal.branch_stock SET qty=qty-? WHERE branch_id=? AND product_id=? AND variant_id=? AND qty>=?', [n.qty, a.branch_id, n.pid, n.vid, n.qty]); if (r.changes !== 1) return `${a.branch_name} no longer has enough ${n.name}.`; }
  await D.run('UPDATE portal.order_assignments SET stock_taken=1 WHERE order_id=?', [orderId]); return '';
}
async function returnStock(orderId, items) { // back to the branch it came from; orders from before branches go to the main branch
  if (!(await enabled())) return; const a = await assignment(orderId); const to = a && a.stock_taken ? a.branch_id : await mainBranch(); if (!to) return;
  for (const n of units(items)) await addTo(to, n.pid, n.vid, n.qty); if (a) await D.run('UPDATE portal.order_assignments SET stock_taken=0 WHERE order_id=?', [orderId]);
}
const addTo = (b, pid, vid, q) => D.run('INSERT INTO portal.branch_stock(branch_id, product_id, variant_id, qty) VALUES(?,?,?,?) ON CONFLICT (branch_id, product_id, variant_id) DO UPDATE SET qty=portal.branch_stock.qty+EXCLUDED.qty', [b, pid, vid, q]);
// One size at one branch. The shop's number becomes the new sum. Returns { before, after } of the shop's number.
async function setStock(branchId, pid, vid, qty) {
  if (!Number.isInteger(qty) || qty < 0 || qty > 100000) throw new BranchError('Enter the stock as a whole number (0 means none here).');
  return D.tx(async () => {
    if (!(await enabled())) throw new BranchError('Branches are switched off.'); const v = await D.one('SELECT stock_qty, price FROM product_variants WHERE product_id=? AND id=? FOR UPDATE', [pid, vid]); if (!v) throw new BranchError('Size not found.', { status: 404 });
    if (!(await D.one('SELECT 1 x FROM portal.branches WHERE id=?', [branchId]))) throw new BranchError('Branch not found.', { status: 404 });
    await D.run('INSERT INTO portal.branch_stock(branch_id, product_id, variant_id, qty) VALUES(?,?,?,?) ON CONFLICT (branch_id, product_id, variant_id) DO UPDATE SET qty=EXCLUDED.qty', [branchId, pid, vid, qty]); const after = await total(pid, vid);
    await D.run('UPDATE product_variants SET stock_qty=?, available=CASE WHEN ?=0 THEN 0 WHEN COALESCE(stock_qty,0)=0 AND price>0 THEN 1 ELSE available END WHERE product_id=? AND id=?', [after, after, pid, vid]); return { before: v.stock_qty || 0, after };
  });
}
const total = async (pid, vid) => Number((await D.one('SELECT COALESCE(SUM(qty),0) q FROM portal.branch_stock WHERE product_id=? AND variant_id=?', [pid, vid])).q);
const stockOf = (branchId) => D.all(`SELECT v.product_id, v.id variant_id, p.display_name, v.label, v.stock_qty total, COALESCE(s.qty,0) qty, COALESCE(s.off,0) off FROM product_variants v JOIN products p ON p.id=v.product_id LEFT JOIN portal.branch_stock s ON s.product_id=v.product_id AND s.variant_id=v.id AND s.branch_id=? ORDER BY p.display_name, v.sort_order`, [branchId]);
// Sizes where the branches don't add up to the shop's number: something changed stock without going through this portal.
const drift = async () => ((await enabled()) ? D.all(`SELECT v.product_id, v.id variant_id, p.display_name, v.label, COALESCE(v.stock_qty,0) shop, COALESCE((SELECT SUM(qty) FROM portal.branch_stock s WHERE s.product_id=v.product_id AND s.variant_id=v.id),0) branches FROM product_variants v JOIN products p ON p.id=v.product_id
  WHERE COALESCE(v.stock_qty,0) <> COALESCE((SELECT SUM(qty) FROM portal.branch_stock s WHERE s.product_id=v.product_id AND s.variant_id=v.id),0) ORDER BY 3,4`) : []);

/* ---------- managing ---------- */
async function saveBranch(id, b) {
  const s = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n); const x = { name: s(b.name, 60), address: s(b.address, 200), city: s(b.city, 60), pin: s(b.pin, 10).replace(/\s/g, ''), phone: s(b.phone, 30), hours: s(b.hours, 120), lat: num(b.lat), lng: num(b.lng), active: b.active === false || b.active === 0 || b.active === '' ? 0 : 1 }; const fields = {};
  if (x.name.length < 2) fields.name = 'Enter a name.'; if (x.pin && !/^[1-9]\d{5}$/.test(x.pin)) fields.pin = 'A PIN code has 6 digits.'; if ((x.lat == null) !== (x.lng == null)) fields.lat = 'Enter both latitude and longitude, or neither.'; else if (x.lat != null && (Math.abs(x.lat) > 90 || Math.abs(x.lng) > 180)) fields.lat = 'That isn’t a real position.';
  if (Object.keys(fields).length) throw new BranchError('Some details need fixing.', { fields }); const cols = Object.keys(x); const now = Date.now();
  return D.tx(async () => {
    await D.query('SELECT pg_advisory_xact_lock(?)', [LOCK]); if (await D.one('SELECT 1 x FROM portal.branches WHERE lower(name)=lower(?) AND id<>?', [x.name, id || 0])) throw new BranchError('Some details need fixing.', { fields: { name: 'Another branch has this name.' } });
    if (!id) return (await D.one(`INSERT INTO portal.branches(${cols.join(',')},created_at,updated_at) VALUES(${cols.map(() => '?').join(',')},?,?) RETURNING id`, [...cols.map((c) => x[c]), now, now])).id;
    const cur = await D.one('SELECT * FROM portal.branches WHERE id=? FOR UPDATE', [id]); if (!cur) throw new BranchError('Branch not found.', { status: 404 });
    if (cur.active && !x.active && (await enabled())) { // closing: nothing may be left behind
      if ((await D.one('SELECT COALESCE(SUM(qty),0) q FROM portal.branch_stock WHERE branch_id=?', [id])).q > 0) throw new BranchError('This branch still has stock. Move it to another branch first.');
      if (await D.one("SELECT 1 x FROM portal.order_assignments a JOIN orders o ON o.order_id=a.order_id WHERE a.branch_id=? AND o.status NOT IN ('completed','cancelled') LIMIT 1", [id])) throw new BranchError('This branch still has open orders. Finish or cancel them first.'); if ((await mainBranch()) === id) throw new BranchError('This is the main branch. Choose another main branch first.');
    }
    await D.run(`UPDATE portal.branches SET ${cols.map((c) => c + '=?').join(',')}, updated_at=? WHERE id=?`, [...cols.map((c) => x[c]), now, id]); return id;
  });
}
const put = (k, v, by) => D.run('INSERT INTO portal.settings(key,value,updated_at,updated_by) VALUES(?,?,?,?) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=EXCLUDED.updated_at, updated_by=EXCLUDED.updated_by', [k, v, Date.now(), by]);
async function switchOn(mainId, by) { // all current stock starts at the main branch, so the totals don't change by a single unit
  return D.tx(async () => {
    await D.query('SELECT pg_advisory_xact_lock(?)', [LOCK]); if (await enabled()) return; const b = await D.one('SELECT * FROM portal.branches WHERE id=? AND active=1', [Number(mainId) || 0]); if (!b) throw new BranchError('Choose the branch that holds the current stock.');
    const vs = await D.all('SELECT product_id, id, stock_qty FROM product_variants ORDER BY product_id, id FOR UPDATE'); await D.run('DELETE FROM portal.branch_stock'); for (const v of vs) if (v.stock_qty > 0) await addTo(b.id, v.product_id, v.id, v.stock_qty); await put('branch_main', String(b.id), by); await put('branches_enabled', '1', by);
  });
}
const switchOff = (by) => D.tx(async () => { await D.query('SELECT pg_advisory_xact_lock(?)', [LOCK]); await put('branches_enabled', '', by); }); // the shop's own numbers are already right, so nothing else changes
async function setMain(id, by) { if (!(await D.one('SELECT 1 x FROM portal.branches WHERE id=? AND active=1', [Number(id) || 0]))) throw new BranchError('Choose an active branch.'); await put('branch_main', String(Number(id)), by); }
// Orders that arrived since last time. Cheap when there is nothing to do.
async function assignNew(limit = 50) { if (!(await enabled())) return []; const out = []; const stop = Date.now() + 15000; /* the rest next time: a server request may not run for long */ for (const r of await D.all("SELECT o.order_id FROM orders o LEFT JOIN portal.order_assignments a ON a.order_id=o.order_id WHERE o.status='new' AND a.order_id IS NULL ORDER BY o.created_at LIMIT ?", [limit])) { if (Date.now() > stop) break; const a = await assign(r.order_id); if (a) out.push(a); } return out; }
module.exports = { units, freeStock, itemsOf, save, BranchError, enabled, mainBranch, list, choose, km, assign, assignTo, assignNew, assignment, options, takeStock, returnStock, setStock, stockOf, drift, saveBranch, switchOn, switchOff, setMain, addTo, total, getSettings };
