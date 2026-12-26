'use strict';
/* Order fulfilment on the live shop's tables.
 *
 * The shop (Python backend on Vercel) creates orders: one row in `orders`, with the items and the customer stored as
 * JSON (items_json, customer_json). This module reads and updates those rows with the same rules as the shop's own
 * built-in admin (backend/orders.py), so both admins can be used side by side:
 *   - Stock is taken off product_variants.stock_qty once, when an order is confirmed (or moved further along). It is
 *     put back exactly once if the order is cancelled. `orders.stock_deducted` records which applies, and the order
 *     row is locked during the change, so it can never happen twice. Viewing an order never changes stock.
 *   - The preparation checklist is orders.prep_json: { "productId|variantId": { at, by } }.
 *   - A payment is recorded in orders.pay_* only by an admin with the bank / UPI transaction ID. A transaction ID can
 *     only ever be on one order (unique index). Nothing here invents transaction IDs.
 *   - Every change is written to order_activity (the shop's table), and every stock change to portal.stock_moves.
 *
 * Status names: the shop stores new / dispatched / completed. The admin screens call them pending / shipped /
 * delivered, so they are mapped at this boundary and nowhere else.
 */
const crypto = require('crypto');
const { D, getSettings, isoNow } = require('./db');
const config = require('./config');
const { can } = require('./permissions');
const SETTINGS = require('./settings');
const B = require('./branches');

const IST = 19800; // seconds
const FLOW = ['pending', 'confirmed', 'preparing', 'packed', 'ready', 'shipped', 'delivered'];
const STATUSES = [...FLOW, 'cancelled'];
const TO_SHOP = { pending: 'new', confirmed: 'confirmed', preparing: 'preparing', packed: 'packed', ready: 'ready', shipped: 'dispatched', delivered: 'completed', cancelled: 'cancelled' };
const FROM_SHOP = Object.fromEntries(Object.entries(TO_SHOP).map(([k, v]) => [v, k]));
const STATUS_LABEL = { pending: 'Order placed', confirmed: 'Confirmed', preparing: 'Being prepared', packed: 'Packed', ready: 'Ready for dispatch', shipped: 'Dispatched', delivered: 'Delivered', cancelled: 'Cancelled' };
// The shop's labels, used in order_activity so its own admin reads the history the same way.
const SHOP_LABEL = { new: 'Pending', confirmed: 'Confirmed', preparing: 'Preparing', packed: 'Packed', ready: 'Ready for dispatch', dispatched: 'Dispatched', completed: 'Delivered', cancelled: 'Cancelled' };
const LABEL_TO_SHOP = Object.fromEntries(Object.entries(SHOP_LABEL).map(([k, v]) => [v, k]));
const STOCK_STATUSES = new Set(['confirmed', 'preparing', 'packed', 'ready', 'dispatched', 'completed']); // shop: stock is out for these
const AFTER_PACK = ['packed', 'ready', 'shipped', 'delivered'];

const PAY_STATUSES = ['unpaid', 'processing', 'paid', 'failed', 'cancelled', 'refunded'];
const PAY_LABEL = { unpaid: 'Awaiting payment', processing: 'Processing', paid: 'Paid', failed: 'Failed', cancelled: 'Cancelled', refunded: 'Refunded' };
const PAID_VIA = { upi: 'UPI', credit_card: 'Credit card', debit_card: 'Debit card', netbanking: 'Net banking', cash: 'Cash', other: 'Other' };
const CHECKOUT_METHOD = { upi: 'UPI app (chosen at checkout)', later: 'Pay later (details shared on WhatsApp)' };
const canVerifyPayments = (a) => can(a, 'payments.verify');
const PREP_ONLY = ['preparing', 'packed', 'ready']; // as far as someone who only prepares orders may move one

class OrderError extends Error { constructor(msg, extra) { super(msg); this.extra = extra || {}; } }

const clean = (s, max = 200) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanMultiline = (s, max = 600) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const normPhone = (p) => { let d = String(p || '').replace(/\D/g, ''); if (d.length === 12 && d.startsWith('91')) d = d.slice(2); else if (d.length === 11 && d.startsWith('0')) d = d.slice(1); return d; };
const validPhone = (d) => /^[6-9]\d{9}$/.test(d);
const money = (n) => Math.round(Number(n) * 100) / 100;
const ms = (iso) => { if (iso == null || iso === '') return null; const t = Date.parse(String(iso)); return Number.isNaN(t) ? null : t; };
const json = (s, fb) => { try { const v = JSON.parse(s || ''); return v && typeof v === 'object' ? v : fb; } catch (e) { return fb; } };

async function audit(req, action, detail) {
  try {
    await D.run('INSERT INTO portal.audit(at,admin_id,admin_name,action,detail,ip) VALUES(?,?,?,?,?,?)',
      [Date.now(), req && req.admin ? req.admin.id : null, req && req.admin ? req.admin.name : null, action, detail ? String(detail).slice(0, 500) : null, req ? req.ip : null]);
  } catch (e) { /* never block the action */ }
}

/* ---------- shop image paths ---------- */
// The shop stores "assets/products/x.jpg" (served by the shop) or a full URL (photos uploaded through this portal).
const shopUrl = () => config.app().shopUrl;
const imageUrl = (p) => (!p ? null : /^https?:\/\//.test(p) ? p : shopUrl() ? `${shopUrl()}/${String(p).replace(/^\//, '')}` : '/' + String(p).replace(/^\//, ''));

/* ---------- reading a shop order ---------- */
const itemsOf = (row) => { const a = json(row.items_json, []); return Array.isArray(a) ? a.filter((x) => x && x.productId && x.variantId) : []; };
const prepOf = (row) => { const p = json(row.prep_json, {}); return Array.isArray(p) ? {} : p; };
const itemKey = (it) => `${it.productId}|${it.variantId}`;

function mapOrder(row, meta) {
  const c = json(row.customer_json, {}); const loc = c.pinnedLocation && typeof c.pinnedLocation === 'object' ? c.pinnedLocation : null;
  return {
    id: row.order_id, number: row.order_id, created_at: ms(row.created_at), updated_at: ms(row.updated_at),
    status: FROM_SHOP[row.status] || row.status, shop_status: row.status,
    mode: row.mode || c.mode || 'Home Delivery', pickup: (row.mode || c.mode) === 'Store Pickup',
    payment_method: row.payment_method || 'later', payment_status: row.pay_status || 'unpaid', upi_reference: row.payment_ref || '',
    name: row.customer_name || c.name || '', phone: row.customer_phone || c.phone || '',
    flat: c.flat || '', address: c.address || '', area: c.area || '', city: c.city || '', state: c.state || '', pin: c.pin || '',
    lat: loc && Number.isFinite(+loc.lat) ? +loc.lat : null, lon: loc && Number.isFinite(+loc.lng) ? +loc.lng : null, directions_url: loc && loc.directionsUrl ? String(loc.directionsUrl) : '',
    instructions: c.instructions || '',
    subtotal: money(row.subtotal || 0), savings: money(row.savings || 0), discount: 0, coupon_code: null,
    delivery: row.delivery_charge == null ? null : money(row.delivery_charge), delivery_known: row.delivery_known ? 1 : 0, total: money(row.grand_total || 0),
    paid_via: row.pay_via || null, payment_ref: row.pay_txn_id || null, paid_amount: row.pay_amount == null ? null : money(row.pay_amount), paid_at: ms(row.pay_at),
    payment_verified_by: row.pay_verified_by || null, payment_note: row.pay_note || '', payment_failure: row.pay_status === 'failed' ? row.pay_note || '' : null,
    admin_note: row.admin_note || '', stock_deducted: row.stock_deducted ? 1 : 0,
    seen: meta ? meta.seen : 0, courier: meta ? meta.courier : '', tracking_id: meta ? meta.tracking_id : ''
  };
}
async function loadRow(id, lock = false) {
  return D.one(`SELECT * FROM orders WHERE order_id=?${lock ? ' FOR UPDATE' : ''}`, [String(id || '').slice(0, 40)]);
}
async function loadOrder(id) {
  const key = String(id || '').slice(0, 40); const [row, meta] = await D.together(() => loadRow(key), () => orderMeta(key)); return row ? mapOrder(row, meta) : null;
}
const orderMeta = (id) => D.one('SELECT * FROM portal.order_meta WHERE order_id=?', [id]);

/* ---------- logs ---------- */
// order_activity.at is to the second (the shop's format), so the id starts with the time in ms: events from the same
// second still sort in the order they happened.
let lastMs = 0;
const activityId = () => { const t = Math.max(Date.now(), lastMs + 1); lastMs = t; return t.toString(16).padStart(12, '0') + crypto.randomBytes(4).toString('hex'); };
async function logActivity(orderId, kind, admin, detail) {
  await D.run('INSERT INTO order_activity(id,order_id,at,kind,admin_id,detail) VALUES(?,?,?,?,?,?)',
    [activityId(), orderId, isoNow(), kind, admin && admin.name ? String(admin.name).slice(0, 60) : '', detail ? String(detail).slice(0, 300) : '']);
}
async function logMove(pid, vid, delta, reason, { orderId = null, by = null, note = null } = {}) {
  const v = await D.one('SELECT stock_qty FROM product_variants WHERE product_id=? AND id=?', [pid, vid]);
  await D.run('INSERT INTO portal.stock_moves(at,product_id,variant_id,order_id,delta,stock_after,reason,by,note) VALUES(?,?,?,?,?,?,?,?,?)',
    [Date.now(), pid, vid, orderId, delta, v ? v.stock_qty : null, reason, by, note ? String(note).slice(0, 200) : null]);
}

/* ---------- stock (the shop's policy) ---------- */
async function variantRow(it, lock) {
  return D.one(`SELECT p.display_name, p.image, p.active, v.id, v.label, v.stock_qty, v.price, v.available FROM product_variants v JOIN products p ON p.id=v.product_id
    WHERE v.product_id=? AND v.id=?${lock ? ' FOR UPDATE OF v' : ''}`, [it.productId, it.variantId]);
}
// the same, for reading many at once: Map of 'product|size' → row
async function variantRows(items) {
  if (!items.length) return new Map(); const rows = await D.all(`SELECT p.display_name, p.image, p.active, v.product_id, v.id, v.label, v.stock_qty, v.price, v.available FROM product_variants v JOIN products p ON p.id=v.product_id
    WHERE (v.product_id, v.id) IN (${items.map(() => '(?,?)').join(',')})`, items.flatMap((i) => [i.productId, i.variantId])); return new Map(rows.map((r) => [`${r.product_id}|${r.id}`, r]));
}
async function shortages(items) {
  const out = [];
  for (const it of [...items].sort((x, y) => (itemKey(x) < itemKey(y) ? -1 : 1))) { // always the same order, so two confirmations can't lock each other out
    const r = await variantRow(it, true); const need = Number(it.qty) || 0;
    if (!r) out.push(`${it.displayName || it.name} (${it.label}) is no longer in the catalogue`);
    else if ((r.stock_qty || 0) < need) out.push(`${it.displayName || it.name} (${it.label}): need ${need}, have ${r.stock_qty || 0}`);
  }
  return out;
}
async function deduct(items, orderId, a) {
  for (const it of items) {
    const v = await D.one('SELECT stock_qty FROM product_variants WHERE product_id=? AND id=? FOR UPDATE', [it.productId, it.variantId]); if (!v) continue;
    const next = Math.max(0, (v.stock_qty || 0) - Number(it.qty));
    await D.run('UPDATE product_variants SET stock_qty=?, available=? WHERE product_id=? AND id=?', [next, next > 0 ? 1 : 0, it.productId, it.variantId]);
    await logMove(it.productId, it.variantId, next - (v.stock_qty || 0), 'order_deducted', { orderId, by: a.name || null, note: `${orderId} confirmed` });
  }
}
async function restore(items, orderId, a) {
  for (const it of items) {
    const v = await D.one('SELECT stock_qty, price FROM product_variants WHERE product_id=? AND id=? FOR UPDATE', [it.productId, it.variantId]); if (!v) continue;
    const next = (v.stock_qty || 0) + Number(it.qty);
    await D.run('UPDATE product_variants SET stock_qty=?, available=? WHERE product_id=? AND id=?', [next, next > 0 && v.price != null ? 1 : 0, it.productId, it.variantId]);
    await logMove(it.productId, it.variantId, Number(it.qty), 'order_released', { orderId, by: a.name || null, note: `${orderId} cancelled` });
  }
}

/* ---------- status workflow ---------- */
// A UPI order isn't financially confirmed until a payment is recorded. Until then only the owner can move it on.
function assertPaidForFulfilment(o, a) {
  if (o.payment_method === 'upi' && o.status === 'pending' && o.payment_status !== 'paid' && !can(a, 'orders.override'))
    throw new OrderError('This UPI order isn’t paid yet. Record the payment with its UTR first. Only the owner, or someone they allow, can move an unpaid UPI order on.');
}
// trusted: a step of a delivery that server/dispatch.js has already checked (a delivery person may finish their own order, not change others)
async function changeStatus(id, status, note, admin, { trusted = false } = {}) {
  const a = admin || {}; const X = require('./dispatch');
  if (!STATUSES.includes(status)) throw new OrderError('Unknown status.');
  return D.tx(async () => {
    const row = await loadRow(id, true); if (!row) throw new OrderError('Order not found.', { status: 404 });
    const o = mapOrder(row); if (o.status === status) return;
    if (!trusted && !can(a, 'orders.status') && !(can(a, 'orders.prepare') && PREP_ONLY.includes(status) && [...PREP_ONLY, 'confirmed'].includes(o.status))) throw new OrderError('You can prepare and pack confirmed orders. Ask an admin to change this order’s status.', { status: 403 });
    if (o.status === 'cancelled') throw new OrderError('A cancelled order can’t be reopened. Ask the customer to place a new order.');
    if (status === 'cancelled') {
      if (o.status === 'delivered') throw new OrderError('A delivered order can’t be cancelled. If you returned the money, record it as a refund in Payment.');
      if (o.status === 'shipped' && !can(a, 'orders.override')) throw new OrderError('This order is already dispatched. Only the owner can cancel it now.');
      if (o.status === 'shipped' && !clean(note, 300)) throw new OrderError('Add a reason for cancelling a dispatched order.');
    }
    if (o.status === 'delivered' && !can(a, 'orders.override')) throw new OrderError('This order is delivered. Only the owner can change its status.');
    if (status !== 'cancelled') assertPaidForFulfilment(o, a);
    const carried = trusted ? null : await X.mayMove(row.order_id, status, a);
    const nxt = TO_SHOP[status]; const items = itemsOf(row); let deducted = !!row.stock_deducted;
    if (STOCK_STATUSES.has(nxt) && !deducted) {
      const short = await shortages(items);
      if (short.length) throw new OrderError(`Not enough stock: ${short.join('; ')}. Restock it in Products & stock, then try again.`, { code: 'stock' });
      const held = await B.takeStock(row.order_id, items); if (held) throw new OrderError(held, { code: 'stock' }); // with branches on, the branch must be able to fill all of it
      await deduct(items, row.order_id, a); deducted = true;
    } else if (nxt === 'cancelled' && deducted) { await restore(items, row.order_id, a); await B.returnStock(row.order_id, items); deducted = false; }
    const prep = prepOf(row); const now = isoNow(); let auto = 0;
    if (AFTER_PACK.includes(status)) for (const it of items) if (!prep[itemKey(it)]) { prep[itemKey(it)] = { at: now, by: a.name || '', auto: true }; auto++; }
    await D.run('UPDATE orders SET status=?, stock_deducted=?, prep_json=?, updated_at=? WHERE order_id=?', [nxt, deducted ? 1 : 0, JSON.stringify(prep), now, row.order_id]);
    if (auto) await logActivity(row.order_id, 'prepared', a, `${auto} item(s) marked prepared when the order moved to ${SHOP_LABEL[nxt]}`);
    await logActivity(row.order_id, 'status', a, `${SHOP_LABEL[row.status] || row.status} → ${SHOP_LABEL[nxt]}${clean(note, 200) ? ' · ' + clean(note, 200) : ''}`);
    if (!trusted) await X.moved(carried, row.order_id, status, a);
  });
}

/* ---------- preparation checklist ---------- */
async function setItemPrepared(id, key, prepared, admin) {
  return D.tx(async () => {
    const row = await loadRow(id, true); if (!row) throw new OrderError('Order not found.', { status: 404 });
    const o = mapOrder(row); if (o.status === 'cancelled') throw new OrderError('This order is cancelled.');
    const it = itemsOf(row).find((x) => itemKey(x) === key); if (!it) throw new OrderError('That item isn’t in this order.');
    if (!prepared && AFTER_PACK.includes(o.status)) throw new OrderError('This order is already packed. Move it back to “Being prepared” first.');
    const prep = prepOf(row); if (!!prep[key] === !!prepared) return;
    if (prepared) assertPaidForFulfilment(o, admin);
    if (prepared) prep[key] = { at: isoNow(), by: admin.name || '' }; else delete prep[key];
    await D.run('UPDATE orders SET prep_json=?, updated_at=? WHERE order_id=?', [JSON.stringify(prep), isoNow(), row.order_id]);
    await logActivity(row.order_id, prepared ? 'prepared' : 'unprepared', admin, `${it.displayName || it.name} (${it.label}) × ${it.qty}`);
    // the first tick moves a new / confirmed order into "Being prepared" (which takes stock if it wasn't taken yet)
    if (prepared && ['pending', 'confirmed'].includes(o.status)) await changeStatus(row.order_id, 'preparing', null, admin);
  });
}
async function prepareAll(id, admin) {
  return D.tx(async () => {
    const row = await loadRow(id, true); if (!row) throw new OrderError('Order not found.', { status: 404 });
    const o = mapOrder(row); if (o.status === 'cancelled') throw new OrderError('This order is cancelled.');
    assertPaidForFulfilment(o, admin);
    const prep = prepOf(row); let n = 0;
    for (const it of itemsOf(row)) if (!prep[itemKey(it)]) { prep[itemKey(it)] = { at: isoNow(), by: admin.name || '' }; n++; }
    if (n) {
      await D.run('UPDATE orders SET prep_json=?, updated_at=? WHERE order_id=?', [JSON.stringify(prep), isoNow(), row.order_id]);
      await logActivity(row.order_id, 'prepared', admin, n === 1 ? '1 item marked prepared' : `All ${n} items marked prepared`);
    }
    if (['pending', 'confirmed'].includes(o.status)) await changeStatus(row.order_id, 'preparing', null, admin);
  });
}

/* ---------- payments ----------
   UPI goes straight to the shop's UPI ID; no gateway reports back. An order becomes Paid only when an admin with
   payment permission records the UTR / transaction ID from the bank or UPI statement. */
const REF_RE = /^[A-Z0-9][A-Z0-9\-_/]{5,39}$/;
async function recordPayment(id, b, admin) {
  if (!canVerifyPayments(admin)) throw new OrderError('You don’t have permission to record payments.', { status: 403 });
  const via = Object.prototype.hasOwnProperty.call(PAID_VIA, b.via) ? b.via : null;
  if (!via) throw new OrderError('Choose how the money was received.');
  const ref = clean(b.ref, 40).toUpperCase().replace(/\s+/g, '');
  if (via !== 'cash' && !REF_RE.test(ref)) throw new OrderError('Enter the transaction ID / UTR exactly as it appears on the bank or UPI statement (6–40 letters or numbers).');
  if (ref && !REF_RE.test(ref)) throw new OrderError('That transaction ID doesn’t look right (6–40 letters or numbers).');
  const amount = money(b.amount);
  if (!(amount > 0)) throw new OrderError('Enter the amount you received.');
  const at = b.paid_at ? Date.parse(String(b.paid_at)) : Date.now();
  if (Number.isNaN(at)) throw new OrderError('Check the payment date and time.');
  if (at > Date.now() + 5 * 60000) throw new OrderError('The payment time can’t be in the future.');
  try {
    await D.tx(async () => {
      const row = await loadRow(id, true); if (!row) throw new OrderError('Order not found.', { status: 404 });
      const o = mapOrder(row);
      if (o.status === 'cancelled') throw new OrderError('This order is cancelled, so it can’t take a payment.');
      if (o.payment_status === 'paid') throw new OrderError('This order is already marked as paid.');
      if (o.payment_status === 'refunded') throw new OrderError('This order was refunded. Reset the payment first if money came in again.');
      if (amount + 0.001 < o.total) throw new OrderError(`You received ${inr(amount)} but the order total is ${inr(o.total)}. Record the payment once the full amount is in.`);
      if (at < o.created_at - 24 * 3600000) throw new OrderError('That payment time is more than a day before the order was placed. Check the date.');
      if (ref) {
        const dup = await D.one('SELECT order_id FROM orders WHERE pay_txn_id=? AND order_id<>?', [ref, row.order_id]);
        if (dup) throw new OrderError(`Transaction ID ${ref} is already recorded on order ${dup.order_id}. One payment can’t pay two orders.`);
      }
      await D.run(`UPDATE orders SET pay_status='paid', pay_via=?, pay_txn_id=?, pay_amount=?, pay_at=?, pay_verified_by=?, pay_note=?, updated_at=? WHERE order_id=? AND pay_status<>'paid'`,
        [via, ref || null, amount, new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z'), admin.name, clean(b.note, 200), isoNow(), row.order_id]);
      await logActivity(row.order_id, 'payment_recorded', admin, `${PAID_VIA[via]} ${inr(amount)}${ref ? ' · ' + ref : ''} · verified by ${admin.name}`);
    });
  } catch (e) {
    if (e && e.code === '23505') throw new OrderError(`Transaction ID ${ref} is already recorded on another order.`);
    throw e;
  }
}
async function setPaymentStatus(id, status, b, admin) {
  if (!canVerifyPayments(admin)) throw new OrderError('You don’t have permission to change payment status.', { status: 403 });
  if (!PAY_STATUSES.includes(status)) throw new OrderError('Unknown payment status.');
  if (status === 'paid') throw new OrderError('Use “Record payment” with the transaction ID to mark an order as paid.');
  const reason = clean(b && b.reason, 200);
  await D.tx(async () => {
    const row = await loadRow(id, true); if (!row) throw new OrderError('Order not found.', { status: 404 });
    const cur = row.pay_status || 'unpaid'; if (status === cur) return;
    if (status === 'refunded') {
      if (cur !== 'paid') throw new OrderError('Only a paid order can be refunded.');
      if (!reason) throw new OrderError('Add a short note about the refund (for example how the money was returned).');
    } else if (cur === 'paid' || cur === 'refunded') {
      if (!can(admin, 'orders.override')) throw new OrderError('Only the owner can undo a recorded payment or refund.');
      if (!reason) throw new OrderError('Add a short reason for changing a recorded payment.');
    }
    if (status === 'failed' && !reason) throw new OrderError('Add the failure reason (e.g. “UPI app showed failed”, “amount not received”).');
    if (status === 'refunded') await D.run("UPDATE orders SET pay_status='refunded', pay_note=?, updated_at=? WHERE order_id=?", [reason, isoNow(), row.order_id]);
    else if (cur === 'paid' || cur === 'refunded') // undoing a payment entered by mistake clears its details (the log keeps them)
      await D.run('UPDATE orders SET pay_status=?, pay_via=NULL, pay_txn_id=NULL, pay_amount=NULL, pay_at=NULL, pay_verified_by=NULL, pay_note=?, updated_at=? WHERE order_id=?', [status, reason, isoNow(), row.order_id]);
    else await D.run('UPDATE orders SET pay_status=?, pay_note=?, updated_at=? WHERE order_id=?', [status, reason || row.pay_note || null, isoNow(), row.order_id]);
    await logActivity(row.order_id, 'payment_status', admin, `${PAY_LABEL[cur] || cur} → ${PAY_LABEL[status]}${reason ? ' · ' + reason : ''}${row.pay_txn_id && status !== 'refunded' ? ' (was Txn ' + row.pay_txn_id + ')' : ''}`);
  });
}

/* ---------- formatting (server side, for WhatsApp + PDF) ---------- */
const inr = (n) => { const v = Number(n || 0); return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }); };
const fmtIST = (t) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const fmtPhone = (p) => { const d = String(p || ''); return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : d; };

/* ---------- business WhatsApp number ---------- */
const validWaNumber = (n) => SETTINGS.validWaNumber(String(n || ''));
// BUSINESS_WHATSAPP_NUMBER (environment) wins, then the admin Settings value, then the shop's customer WhatsApp number.
function businessWhatsApp(st) {
  const env = config.app().businessWhatsApp.replace(/\D/g, '');
  if (env && validWaNumber(env)) return { number: env, source: 'env' };
  if (validWaNumber(st.business_whatsapp_number)) return { number: st.business_whatsapp_number, source: 'settings' };
  if (validWaNumber(st.whatsapp_number)) return { number: st.whatsapp_number, source: 'shop' };
  return { number: '', source: env ? 'invalid_env' : 'none' };
}

/* ---------- one complete order, as the admin screen, the PDF and the WhatsApp message see it ---------- */
async function orderDetail(id, st) {
  const row = await loadRow(id); if (!row) return null; const list = itemsOf(row); const phone = mapOrder(row, null).phone;
  const [st0, meta, stock, actRows, branch, history] = await D.together(() => st || getSettings(), () => orderMeta(row.order_id), () => variantRows(list), () => D.all('SELECT * FROM order_activity WHERE order_id=? ORDER BY at DESC, id DESC LIMIT 300', [row.order_id]),
    async () => ((st ? st.branches_enabled === '1' : await B.enabled()) ? B.assignment(row.order_id) : null), () => D.one("SELECT COUNT(*) n, COALESCE(SUM(grand_total),0) spent FROM orders WHERE customer_phone=? AND status<>'cancelled'", [phone]));
  st = st0;
  const o = mapOrder(row, meta); const thr = Number(st.low_stock_threshold) || 0; const prep = prepOf(row); const deducted = !!row.stock_deducted;
  const items = [];
  for (const it of list) {
    const v = stock.get(itemKey(it)) || null; const qty = Number(it.qty) || 0; const key = itemKey(it); const p = prep[key];
    let inv;
    if (!v) inv = { state: 'missing', label: 'Product or size no longer in the catalogue' };
    else {
      const available = deducted ? (v.stock_qty || 0) + qty : (v.stock_qty || 0); // what's on the shelf for this order
      const after = available - qty; const short = Math.max(0, qty - available);
      inv = { state: short ? 'short' : after <= thr ? 'low' : 'ok', available, after, short, reserved: deducted,
        label: short ? `Short by ${short}` : after <= thr ? 'Low after this order — restock' : deducted ? 'In stock · taken for this order' : 'In stock' };
    }
    if (o.status === 'cancelled') inv = { ...inv, state: 'cancelled', label: 'Order cancelled' };
    else if (['shipped', 'delivered'].includes(o.status) && v) inv = { ...inv, state: 'done', label: 'Fulfilled — left the shelf' };
    const unit = money(it.unitPrice || 0);
    items.push({ id: key, product_id: it.productId, variant_id: it.variantId, sku: `${it.productId}/${it.variantId}`, name: it.name || it.displayName || '',
      display_name: (v && v.display_name) || it.displayName || SETTINGS.shortName(it.name, st.name_prefix), variant_label: it.label || (v && v.label) || '',
      qty, unit_price: unit, mrp: it.mrp == null ? null : money(it.mrp), line: money(it.lineTotal != null ? it.lineTotal : unit * qty), image: imageUrl(v && v.image),
      prepared_at: p ? ms(p.at) : null, prepared_by: p ? p.by || '' : '', stock: v ? v.stock_qty : null, inventory: inv });
  }
  const prepared = items.filter((i) => i.prepared_at).length;
  const activity = actRows.map((r) => ({ id: r.id, at: ms(r.at), kind: r.kind, admin_name: r.admin_id || '', detail: r.detail || '' }));
  // status history: "placed", then every recorded status change ("Pending → Confirmed")
  const events = [{ status: 'pending', at: o.created_at, note: 'Order placed by customer', by: 'customer' }];
  for (const a of activity.slice().reverse()) {
    if (a.kind !== 'status') continue;
    const m = /→\s*([^·]+?)\s*(?:·\s*(.*))?$/.exec(a.detail || ''); const to = m && LABEL_TO_SHOP[m[1].trim()];
    if (to) events.push({ status: FROM_SHOP[to] || to, at: a.at, note: m[2] || '', by: a.admin_name });
  }
  return { order: o, items, events, activity, history, branch,
    prep: { total: items.length, prepared, units: items.reduce((n, i) => n + i.qty, 0), done: items.length > 0 && prepared === items.length },
    restock: items.filter((i) => ['short', 'low'].includes(i.inventory.state)).map((i) => ({ id: i.id, name: i.display_name, variant: i.variant_label, state: i.inventory.state, after: i.inventory.after, short: i.inventory.short })) };
}

/* ---------- WhatsApp order message, built only from the database ---------- */
function buildOrderMessage(d, st = SETTINGS.DEFAULTS) {
  const o = d.order; const L = []; const brand = (st.business_name || SETTINGS.DEFAULTS.business_name).toUpperCase();
  const addr = o.pickup ? 'Store pickup' : [[o.flat, o.address].filter(Boolean).join(', '), [o.area, o.city].filter(Boolean).join(', '), [o.state, o.pin].filter(Boolean).join(' – ')].filter(Boolean).join(', ');
  L.push(`*${brand} — NEW ORDER*`, '', `*Order ID:* #${o.number}`, `*Placed:* ${fmtIST(o.created_at)}`, '');
  L.push('*Customer Details*', `Name: ${o.name}`, `Phone / WhatsApp: ${fmtPhone(o.phone)}`, `Address: ${addr}`);
  if (!o.pickup) L.push(`City: ${o.city || '—'}  ·  PIN: ${o.pin || '—'}`);
  L.push('', '*ORDER ITEMS*', '');
  d.items.forEach((it, i) => {
    L.push(`${i + 1}. *${it.display_name}* — ${it.variant_label}`, `   Quantity: ${it.qty}`, `   Unit price: ${inr(it.unit_price)}`, `   Price: ${inr(it.line)}`, `   SKU: ${it.sku}`, '');
  });
  L.push('*PAYMENT DETAILS*', '', `Subtotal: ${inr(o.subtotal)}`);
  L.push(`Delivery: ${o.pickup ? 'Store pickup' : o.delivery == null ? 'To be confirmed' : o.delivery === 0 ? 'Free' : inr(o.delivery)}`);
  L.push(`*Total: ${inr(o.total)}*${o.delivery_known ? '' : ' (excluding delivery)'}`, '');
  L.push(`Payment Method: ${o.payment_status === 'paid' && o.paid_via ? PAID_VIA[o.paid_via] : o.payment_method === 'upi' ? 'UPI' : 'Pay later'}`);
  L.push(`Payment Status: ${PAY_LABEL[o.payment_status] || o.payment_status}${o.payment_status === 'paid' && o.payment_ref ? ` (Txn ${o.payment_ref})` : ''}${o.payment_status === 'unpaid' && o.payment_method === 'upi' ? ' — not yet verified' : ''}`, '');
  L.push('*PREPARATION*');
  d.items.forEach((it) => L.push(`${it.prepared_at ? '✅' : '⬜'} ${it.qty} × ${it.display_name} (${it.variant_label})`));
  L.push(`Progress: ${d.prep.prepared} of ${d.prep.total} item${d.prep.total === 1 ? '' : 's'} prepared · ${d.prep.units} unit${d.prep.units === 1 ? '' : 's'} in total`, '');
  if (d.branch && d.branch.branch_name) L.push(`*BRANCH:* ${d.branch.branch_name}`);
  L.push(`*ORDER STATUS:* ${STATUS_LABEL[o.status] || o.status}`);
  if (o.instructions) L.push(`*Customer note:* ${o.instructions}`);
  L.push('', o.status === 'cancelled' ? 'This order is CANCELLED — do not prepare.' : st.order_note || SETTINGS.DEFAULTS.order_note, '', 'Thank you.', brand);
  return L.join('\n');
}

/* ---------- time helpers (IST day buckets) ---------- */
const dayExpr = (col = 'created_at') => `to_char((${col})::timestamptz AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;
function istStartOfDay(daysAgo = 0) {
  const d = new Date(Date.now() + IST * 1000); d.setUTCHours(0, 0, 0, 0);
  return d.getTime() - IST * 1000 - daysAgo * 86400000;
}
const isoOf = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');

module.exports = { D, clean, cleanMultiline, normPhone, validPhone, money, ms, json, audit, OrderError,
  STATUSES, FLOW, TO_SHOP, FROM_SHOP, STATUS_LABEL, SHOP_LABEL, PAY_STATUSES, PAY_LABEL, PAID_VIA, CHECKOUT_METHOD, canVerifyPayments,
  imageUrl, shopUrl, itemsOf, prepOf, itemKey, mapOrder, loadRow, loadOrder, logActivity, logMove,
  changeStatus, setItemPrepared, prepareAll, recordPayment, setPaymentStatus, orderDetail, buildOrderMessage, businessWhatsApp, validWaNumber,
  inr, fmtIST, fmtPhone, dayExpr, istStartOfDay, isoOf, IST };
