'use strict';
/* Shop managers and their staff see one thing: their own shop. Delivery people see one thing: the orders they are carrying. Three walls, each enough by itself:
 *   1. they may only call the addresses in ALLOWED or RIDER (everything else is refused, including anything added later and forgotten here);
 *   2. everything they read is read as a separate database role that can see nothing but views and rows of their own shops, or of their own deliveries;
 *   3. before anything is changed, the order must be visible through that same role.
 * Which shops and which permissions a manager has is read on every request, so taking one away works at once.
 */
const D = require('./pg'); const ROLE = 'portal_shop_reader'; const RIDER_ROLE = 'portal_rider_reader'; const { can } = require('./permissions');
const MINE = 'ANY(portal.my_shops())'; const ROWS = [...['branch_stock', 'order_assignments', 'delivery_shops', 'delivery_zones', 'delivery_areas', 'delivery_rates'].map((t) => [t, `branch_id = ${MINE}`]), ['branches', `id = ${MINE}`], ['order_meta', `order_id IN (SELECT a.order_id FROM portal.order_assignments a WHERE a.branch_id = ${MINE})`], ['deliveries', `branch_id = ${MINE}`], ...['delivery_log', 'delivery_trips'].map((t) => [t, `delivery_id IN (SELECT d.id FROM portal.deliveries d WHERE d.branch_id = ${MINE})`])];
const RIDES = [['deliveries', 'rider_id = portal.my_rider()'], ['delivery_trips', 'rider_id = portal.my_rider()']]; // the portal itself owns these tables, so the rules bind only the restricted role
let ready = null;
// Roles belong to the whole database server and can't be created twice, so this isn't a numbered migration. It can run any number of times.
function ensureRole() {
  if (!ready) ready = D.tx(async () => {
    await D.query('SELECT pg_advisory_xact_lock(?)', [7265004]); if (!(await D.one('SELECT 1 x FROM pg_roles WHERE rolname=?', [ROLE]))) await D.query(`CREATE ROLE ${ROLE} NOLOGIN NOINHERIT`); if (!(await D.one('SELECT 1 x FROM pg_roles WHERE rolname=?', [RIDER_ROLE]))) await D.query(`CREATE ROLE ${RIDER_ROLE} NOLOGIN NOINHERIT`);
    for (const [t, rule] of ROWS) if (!(await D.one("SELECT 1 x FROM pg_policies WHERE schemaname='portal' AND tablename=? AND policyname='own_shop'", [t]))) { await D.query(`ALTER TABLE portal.${t} ENABLE ROW LEVEL SECURITY`); await D.query(`CREATE POLICY own_shop ON portal.${t} FOR SELECT USING (${rule})`); }
    for (const [t, rule] of RIDES) if (!(await D.one("SELECT 1 x FROM pg_policies WHERE schemaname='portal' AND tablename=? AND policyname='own_rides'", [t]))) await D.query(`CREATE POLICY own_rides ON portal.${t} FOR SELECT TO ${RIDER_ROLE} USING (${rule})`);
    await D.query(`GRANT ${RIDER_ROLE} TO CURRENT_USER`); await D.query(`GRANT USAGE ON SCHEMA portal, portal_rider TO ${RIDER_ROLE}`); await D.query(`GRANT SELECT ON portal_rider.orders, portal.deliveries, portal.delivery_trips TO ${RIDER_ROLE}`);
    await D.query(`GRANT ${ROLE} TO CURRENT_USER`); await D.query(`GRANT USAGE ON SCHEMA public, portal, portal_shop TO ${ROLE}`); await D.query(`GRANT SELECT ON ALL TABLES IN SCHEMA portal_shop TO ${ROLE}`); await D.query(`GRANT SELECT ON public.products, public.categories, public.store_settings, portal.settings, portal.branches, portal.branch_stock, portal.order_assignments, portal.order_meta, portal.delivery_shops, portal.delivery_zones, portal.delivery_areas, portal.delivery_rates, portal.deliveries, portal.delivery_log, portal.delivery_trips TO ${ROLE}`);
    await D.query(`REVOKE ALL ON public.orders, public.order_activity, public.product_variants FROM ${ROLE}`);
  }).catch((e) => { ready = null; throw e; });
  return ready;
}
const shopsOf = async (id) => (await D.all('SELECT m.branch_id id FROM portal.manager_shops m JOIN portal.branches b ON b.id=m.branch_id WHERE m.admin_id=? ORDER BY 1', [id])).map((r) => r.id);
/* Runs fn as the restricted role. Unqualified table names (orders, product_variants …) mean that shop's views, so ordinary queries work unchanged. */
async function asShop(shops, fn) {
  await ensureRole(); if (D.inTx()) throw new Error('asShop must start its own transaction');
  return D.tx(async () => { await D.query("SELECT set_config('portal.shops', ?, true), set_config('search_path', 'portal_shop, public', true)", [shops.map((n) => Number(n)).filter(Number.isInteger).join(',')]); await D.query(`SET LOCAL ROLE ${ROLE}`); return fn(); });
}
// The same for a delivery person: 'orders' then means only the orders they are carrying now.
async function asRider(id, fn) {
  await ensureRole(); if (D.inTx()) throw new Error('asRider must start its own transaction');
  return D.tx(async () => { await D.query("SELECT set_config('portal.rider', ?, true), set_config('search_path', 'portal_rider', true)", [String(Number(id) || 0)]); await D.query(`SET LOCAL ROLE ${RIDER_ROLE}`); return fn(); });
}
const isManager = (a) => !!a && (a.role === 'manager' || (a.role === 'staff' && !!a.scoped)); // anyone who is kept to their own shops
const read = (admin, fn) => (isManager(admin) ? asShop(admin.shops || [], fn) : fn());
const ALLOWED = [
  ['GET', /^\/auth\/me$/], ['POST', /^\/auth\/(change-password|logout-all)$/], ['GET', /^\/brand$/], ['GET', /^\/orders$/, 'orders.view'], ['GET', /^\/orders\/poll$/, 'orders.view'], ['GET', /^\/orders\/([^/]+)$/, 'orders.view'], ['GET', /^\/orders\/([^/]+)\/(?:whatsapp|pdf)$/, 'orders.view'], ['POST', /^\/orders\/([^/]+)\/activity$/, 'orders.view'],
  ['PATCH', /^\/orders\/([^/]+)$/, 'orders.prepare'], ['PATCH', /^\/orders\/([^/]+)\/items\/[^/]+$/, 'orders.prepare'], ['POST', /^\/orders\/([^/]+)\/prepare-all$/, 'orders.prepare'],
  ['GET', /^\/myshop$/], ['GET', /^\/myshop\/\d+\/stock$/, 'shop.stock.view'], ['PUT', /^\/myshop\/\d+\/stock$/, 'shop.stock.edit'], ['PUT', /^\/myshop\/\d+\/product$/, 'shop.products'], ['PUT', /^\/myshop\/\d+\/delivery$/, 'shop.delivery.edit'], ['POST', /^\/myshop\/\d+\/rates$/, 'shop.delivery.edit'], ['GET', /^\/myshop\/\d+\/report$/, 'shop.reports'], ['GET', /^\/myshop\/\d+\/rules$/, 'shop.delivery.view'], ['POST', /^\/myshop\/\d+\/quote$/, 'shop.delivery.edit'], ['POST', /^\/myshop\/\d+\/rules(?:\/preview)?$/, 'shop.pricing'], ['PUT', /^\/myshop\/\d+\/rules\/\d+$/, 'shop.pricing'], ['DELETE', /^\/myshop\/\d+\/rules\/\d+(?:\/override)?$/, 'shop.pricing'], ['POST', /^\/myshop\/\d+\/rules\/\d+\/(?:switch|override)$/, 'shop.pricing'], ['GET', /^\/orders\/([^/]+)\/price$/, 'orders.view'],
  ['GET', /^\/notices$/], ['POST', /^\/notices\/read$/], ['GET', /^\/dispatch$/, 'dispatch.view'], ['GET', /^\/orders\/([^/]+)\/delivery(?:\/photo)?$/, 'dispatch.view'], ['PATCH', /^\/orders\/([^/]+)\/delivery$/, 'dispatch.assign'], ['POST', /^\/orders\/([^/]+)\/delivery$/, 'dispatch.assign'], ['POST', /^\/orders\/([^/]+)\/delivery\/code$/, 'dispatch.assign'], ['POST', /^\/orders\/([^/]+)\/delivery\/(?:cancel|returned)$/, 'dispatch.move'],
  ['GET', /^\/team$/, 'shop.team'], ['POST', /^\/team$/, 'shop.team'], ['PUT', /^\/team\/\d+$/, 'shop.team'], ['POST', /^\/team\/\d+\/reset-link$/, 'shop.team']
];
const RIDER = [['GET', /^\/auth\/me$/], ['POST', /^\/auth\/(change-password|logout-all)$/], ['GET', /^\/brand$/], ['GET', /^\/notices$/], ['POST', /^\/notices\/read$/], ['GET', /^\/rider$/], ['POST', /^\/rider\/(duty|location)$/], ['PUT', /^\/rider\/orders\/([^/]+)\/photo$/], ['POST', /^\/rider\/orders\/([^/]+)\/[a-z]+$/]];
async function gate(req, res, next) {
  try {
    const rider = req.admin.role === 'rider'; if (!rider && !isManager(req.admin)) return next(); const hit = (rider ? RIDER : ALLOWED).find(([m, re, p]) => m === req.method && re.test(req.path) && (!p || can(req.admin, p))); if (!hit) return res.status(403).json({ error: 'This isn’t part of your access. Ask the owner.', code: 'forbidden' });
    const id = hit[1].source.includes('orders') && !/^\/orders\/poll$/.test(req.path) ? (req.path.match(hit[1]) || [])[1] : null; if (id) { let oid; try { oid = decodeURIComponent(id); } catch (e) { return res.status(404).json({ error: 'Order not found.' }); } const seen = () => D.one('SELECT 1 x FROM orders WHERE order_id=?', [oid]); if (!(await (rider ? asRider(req.admin.id, seen) : asShop(req.admin.shops, seen)))) return res.status(404).json({ error: 'Order not found.' }); }
    next();
  } catch (e) { next(e); }
}
module.exports = { RIDER_ROLE, asRider, ROLE, ensureRole, shopsOf, asShop, read, gate, isManager, ALLOWED };
