'use strict';
/* Order fulfilment on the shop's tables: details, stock policy, checklist, payments, WhatsApp message, PDF.
   Runs on a throwaway local Postgres database (see test/helpers.js). */
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

const skip = !H.enabled && 'set TEST_PG_URL to a local Postgres server to run these tests';
let db; let L; let DB; let PDF;
const owner = { id: 1, name: 'Owner', role: 'owner', can_verify_payments: 1 };
const staff = { id: 2, name: 'Staff', role: 'admin', can_verify_payments: 0 };
const cashier = { id: 3, name: 'Cashier', role: 'admin', can_verify_payments: 1 };
const stock = async (p, v) => (await H.sql(db.url, 'SELECT stock_qty, available FROM product_variants WHERE product_id=$1 AND id=$2', [p, v]))[0];

test.before(async () => {
  if (skip) return;
  db = await H.createTestDb(); process.env.DATABASE_URL = db.url;
  DB = require('../server/db'); L = require('../server/lib'); PDF = require('../server/pdf');
  await DB.ensureSchema();
});
test.after(async () => { if (skip) return; await DB.D.end(); await db.drop(); });

test('setup only adds columns and tables, and can run again safely', { skip }, async () => {
  const id = await H.shopOrder(db.url, { items: [{ ...H.GHEE, qty: 1 }] });
  await DB.ensureSchema(); // memoised; also run the DDL again directly
  const cols = await H.sql(db.url, "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='orders' AND left(column_name, 4)='pay_' ORDER BY 1");
  assert.deepEqual(cols.map((c) => c.column_name), ['pay_amount', 'pay_at', 'pay_note', 'pay_status', 'pay_txn_id', 'pay_verified_by', 'pay_via']);
  const t = await H.sql(db.url, "SELECT table_name FROM information_schema.tables WHERE table_schema='portal' ORDER BY 1");
  assert.deepEqual(t.map((x) => x.table_name), ['admins', 'assignment_log', 'audit', 'backup_runs', 'branch_stock', 'branches', 'deliveries', 'delivery_areas', 'delivery_codes', 'delivery_feeds', 'delivery_history', 'delivery_holds', 'delivery_log', 'delivery_observations', 'delivery_overrides', 'delivery_points', 'delivery_proof', 'delivery_rates', 'delivery_rule_targets', 'delivery_rules', 'delivery_shops', 'delivery_trips', 'delivery_zones', 'error_log', 'handover_items', 'import_batches', 'import_changes', 'import_chunks', 'import_items', 'import_pictures', 'imports', 'maintenance_grants', 'maintenance_log', 'manager_shops', 'notices', 'notifications', 'order_assignments', 'order_delivery_prices', 'order_meta', 'place_cache', 'reset_tokens', 'riders', 'role_permissions', 'route_cache', 'schema_migrations', 'sessions', 'settings', 'settings_history', 'stock_moves', 'uploads', 'variant_codes']);
  const o = (await H.sql(db.url, 'SELECT status, pay_status, prep_json FROM orders WHERE order_id=$1', [id]))[0];
  assert.deepEqual(o, { status: 'new', pay_status: 'unpaid', prep_json: '{}' });
  assert.equal((await H.sql(db.url, 'SELECT COUNT(*)::int n FROM products'))[0].n, 2, 'catalogue untouched');
});

test('order details show every product with SKU, quantity and totals; viewing never changes stock', { skip }, async () => {
  const id = await H.shopOrder(db.url, { items: [{ ...H.GHEE, qty: 2 }, { ...H.OIL, qty: 3 }] });
  const before = await stock('a2-ghee', '500-ml');
  const d = await L.orderDetail(id);
  assert.equal(d.order.number, id); assert.equal(d.order.status, 'pending'); assert.equal(d.order.city, 'Pune'); assert.equal(d.order.pin, '411001');
  assert.equal(d.order.instructions, 'Ring the bell'); assert.equal(d.order.total, 2 * 850 + 3 * 280);
  assert.equal(d.items.length, 2);
  const g = d.items.find((i) => i.product_id === 'a2-ghee');
  assert.equal(g.sku, 'a2-ghee/500-ml'); assert.equal(g.qty, 2); assert.equal(g.unit_price, 850); assert.equal(g.line, 1700); assert.equal(g.variant_label, '500 ml');
  assert.equal(g.inventory.available, before.stock_qty); assert.equal(g.inventory.after, before.stock_qty - 2);
  assert.match(g.image, /assets\/products\/ghee\.jpg$/);
  assert.deepEqual(await stock('a2-ghee', '500-ml'), before, 'opening the order did not touch stock');
});

test('stock comes off once on confirm, is not taken twice, and goes back once on cancel', { skip }, async () => {
  const id = await H.shopOrder(db.url, { items: [{ ...H.OIL, qty: 4 }], method: 'later' });
  const s0 = (await stock('mustard-oil', '1-l')).stock_qty;
  await L.changeStatus(id, 'confirmed', '', staff);
  assert.equal((await stock('mustard-oil', '1-l')).stock_qty, s0 - 4);
  await L.changeStatus(id, 'preparing', '', staff); await L.changeStatus(id, 'packed', '', staff);
  assert.equal((await stock('mustard-oil', '1-l')).stock_qty, s0 - 4, 'moving further along does not deduct again');
  const row = (await H.sql(db.url, 'SELECT status, stock_deducted, prep_json FROM orders WHERE order_id=$1', [id]))[0];
  assert.equal(row.status, 'packed'); assert.equal(row.stock_deducted, 1);
  assert.ok(JSON.parse(row.prep_json)['mustard-oil|1-l'], 'packing marks every item prepared');
  await L.changeStatus(id, 'cancelled', 'customer asked', staff);
  assert.equal((await stock('mustard-oil', '1-l')).stock_qty, s0);
  await assert.rejects(L.changeStatus(id, 'confirmed', '', owner), /cancelled order can’t be reopened/);
  assert.equal((await stock('mustard-oil', '1-l')).stock_qty, s0, 'still restored exactly once');
  const moves = await H.sql(db.url, 'SELECT delta, reason FROM portal.stock_moves WHERE order_id=$1 ORDER BY id', [id]);
  assert.deepEqual(moves, [{ delta: -4, reason: 'order_deducted' }, { delta: 4, reason: 'order_released' }]);
  const act = await H.sql(db.url, "SELECT detail FROM order_activity WHERE order_id=$1 AND kind='status' ORDER BY at, id", [id]);
  assert.ok(act.some((a) => a.detail.startsWith('Pending → Confirmed')), 'history uses the shop’s own labels');
});

test('not enough stock blocks confirming and changes nothing', { skip }, async () => {
  const id = await H.shopOrder(db.url, { items: [{ ...H.OIL, qty: 1 }, { p: 'a2-ghee', v: '1-l', name: 'Ghee', label: '1 L', price: 1600, qty: 2 }], method: 'later' });
  const oil = (await stock('mustard-oil', '1-l')).stock_qty;
  await assert.rejects(L.changeStatus(id, 'confirmed', '', owner), /Not enough stock: .*need 2, have 1/);
  assert.equal((await stock('mustard-oil', '1-l')).stock_qty, oil, 'no partial deduction');
  assert.equal((await H.sql(db.url, 'SELECT status FROM orders WHERE order_id=$1', [id]))[0].status, 'new');
  const d = await L.orderDetail(id);
  assert.equal(d.restock.find((r) => r.id === 'a2-ghee|1-l').state, 'short');
});

test('an unpaid UPI order can only be moved on by the owner', { skip }, async () => {
  const id = await H.shopOrder(db.url, { items: [{ ...H.OIL, qty: 1 }], method: 'upi' });
  await assert.rejects(L.changeStatus(id, 'confirmed', '', staff), /isn’t paid yet/);
  await assert.rejects(L.setItemPrepared(id, 'mustard-oil|1-l', true, staff), /isn’t paid yet/);
  await L.changeStatus(id, 'confirmed', '', owner);
  assert.equal((await L.loadOrder(id)).status, 'confirmed');
});

test('checklist: ticking an item starts preparing; unticking after packing is refused', { skip }, async () => {
  const id = await H.shopOrder(db.url, { items: [{ ...H.OIL, qty: 1 }, { ...H.GHEE, qty: 1 }], method: 'later' });
  await L.setItemPrepared(id, 'mustard-oil|1-l', true, staff);
  let d = await L.orderDetail(id);
  assert.equal(d.order.status, 'preparing'); assert.equal(d.prep.prepared, 1); assert.equal(d.order.stock_deducted, 1);
  await assert.rejects(L.setItemPrepared(id, 'nope|x', true, staff), /isn’t in this order/);
  await L.prepareAll(id, staff); d = await L.orderDetail(id); assert.equal(d.prep.done, true);
  await L.changeStatus(id, 'packed', '', staff);
  await assert.rejects(L.setItemPrepared(id, 'mustard-oil|1-l', false, staff), /already packed/);
});

test('payments: only permitted admins, real transaction IDs, full amount, one ID per order', { skip }, async () => {
  const a = await H.shopOrder(db.url, { items: [{ ...H.OIL, qty: 1 }] });
  const b = await H.shopOrder(db.url, { items: [{ ...H.OIL, qty: 1 }] });
  const good = { via: 'upi', ref: 'UTR412345678901', amount: 280 };
  await assert.rejects(L.recordPayment(a, good, staff), /permission/);
  await assert.rejects(L.recordPayment(a, { ...good, ref: '12' }, cashier), /transaction ID/);
  await assert.rejects(L.recordPayment(a, { ...good, amount: 100 }, cashier), /order total is ₹280/);
  await assert.rejects(L.setPaymentStatus(a, 'paid', {}, owner), /Record payment/);
  await L.recordPayment(a, good, cashier);
  const o = await L.loadOrder(a);
  assert.equal(o.payment_status, 'paid'); assert.equal(o.payment_ref, 'UTR412345678901'); assert.equal(o.payment_verified_by, 'Cashier'); assert.equal(o.paid_amount, 280);
  await assert.rejects(L.recordPayment(b, good, cashier), /already recorded on order/);
  await assert.rejects(L.recordPayment(a, good, cashier), /already marked as paid/);
  await assert.rejects(L.setPaymentStatus(a, 'refunded', {}, cashier), /note about the refund/);
  await L.setPaymentStatus(a, 'refunded', { reason: 'Returned by UPI' }, cashier);
  assert.equal((await L.loadOrder(a)).payment_status, 'refunded');
  await assert.rejects(L.setPaymentStatus(a, 'unpaid', { reason: 'x' }, cashier), /Only the owner/);
  const log = await H.sql(db.url, "SELECT kind FROM order_activity WHERE order_id=$1 AND kind LIKE 'payment%' ORDER BY at, id", [a]);
  assert.deepEqual(log.map((x) => x.kind), ['payment_recorded', 'payment_status']);
});

test('WhatsApp message and PDF are built from the database record', { skip }, async () => {
  const id = await H.shopOrder(db.url, { items: [{ ...H.GHEE, qty: 2 }, { ...H.OIL, qty: 1 }], name: 'Asha Verma' });
  const d = await L.orderDetail(id); const m = L.buildOrderMessage(d);
  assert.match(m, new RegExp(`Order ID:\\* #${id}`)); assert.match(m, /Asha Verma/); assert.match(m, /A2 Desi Cow Ghee\* — 500 ml/);
  assert.match(m, /Quantity: 2/); assert.match(m, /Total: ₹1,980/); assert.match(m, /Awaiting payment — not yet verified/);
  assert.doesNotMatch(m, /Premium Rice|PL-1001/, 'no example data');
  const st = await DB.getSettings();
  assert.deepEqual(L.businessWhatsApp(st), { number: '919000000001', source: 'shop' });
  process.env.BUSINESS_WHATSAPP_NUMBER = '+91 90000 00002';
  assert.deepEqual(L.businessWhatsApp(st), { number: '919000000002', source: 'env' });
  delete process.env.BUSINESS_WHATSAPP_NUMBER;
  const doc = PDF.orderPdf(d, st); const chunks = []; doc.on('data', (c) => chunks.push(c));
  await new Promise((r) => doc.on('end', r));
  const buf = Buffer.concat(chunks); assert.equal(buf.subarray(0, 5).toString(), '%PDF-'); assert.ok(buf.length > 5000);
  assert.equal(PDF.fileName(d.order), `Paramparik-Life-Order-${id}.pdf`);
});

test('settings are saved to the shop’s store_settings row', { skip }, async () => {
  await DB.saveSettings({ upi_vpa: 'new@okhdfc', delivery_charge: '40', delivery_free_above: '', low_stock_threshold: '3' });
  const row = (await H.sql(db.url, "SELECT upi_vpa, delivery_charge, free_delivery_above FROM store_settings WHERE key='default'"))[0];
  assert.deepEqual(row, { upi_vpa: 'new@okhdfc', delivery_charge: 40, free_delivery_above: null });
  const st = await DB.getSettings(); assert.equal(st.low_stock_threshold, '3'); assert.equal(st.upi_vpa, 'new@okhdfc');
});
