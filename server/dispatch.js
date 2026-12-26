'use strict';
/* Who carries an order, and what happens on the way.
 *
 *   assigned → accepted → preparing → ready → picked_up → out → arrived → delivered
 *   can end early: rejected (by the delivery person, before pickup) · cancelled (called off, or given to someone else)
 *   trouble at the door: customer_unavailable · address_issue · failed, then either out again or returned to the shop
 *
 * - An order has at most one active delivery (a unique index makes sure, even if two people press Assign together).
 * - Everything a delivery person does first looks for an active delivery with their own id on it. Without one the order doesn't exist for them.
 * - The order's own status stays the truth for the shop and the customer: starting a trip makes it Dispatched, completing makes it Delivered.
 * - Every step is one transaction that locks the order first, so taps can't cross each other, and is written to delivery_log.
 */
const crypto = require('crypto'); const D = require('./pg'); const { getSettings } = require('./db'); const { can, permsOf } = require('./permissions'); const B = require('./branches'); const G = require('./geo'); const L = () => require('./lib'); // (lib calls back here when an order moves)
const LABEL = { pending_assignment: 'Pending assignment', assigned: 'Assigned', accepted: 'Accepted', preparing: 'Preparing for pickup', ready: 'Ready for pickup', picked_up: 'Picked up', out: 'Out for delivery', arrived: 'Arrived at customer', delivered: 'Delivered', rejected: 'Assignment rejected', failed: 'Delivery failed', customer_unavailable: 'Customer unavailable', address_issue: 'Address issue', cancelled: 'Delivery cancelled', returned: 'Returned to shop' };
const ISSUES = ['customer_unavailable', 'address_issue', 'failed']; const HANDS = ['picked_up', 'out', 'arrived', ...ISSUES]; const BEFORE = ['assigned', 'accepted', 'preparing', 'ready']; // HANDS: the parcel is with the delivery person
const FROM_ORDER = { confirmed: 'accepted', preparing: 'preparing', packed: 'preparing', ready: 'ready' }; const TRIES = 5; const KEEP_POINTS = 30 * 86400000;
const oops = (m, extra) => { const { OrderError } = L(); return new OrderError(m, extra); }; const text = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const ROLE_NAME = (a) => (a && a.role) || 'system'; const nameOf = (a) => (a && a.name) || 'Automatic';

/* ---------- notices: a line in the portal for each person it concerns. Never a customer's name, phone or address ---------- */
async function tell(ids, kind, orderId, line, except) { for (const id of new Set(ids)) if (id && id !== except) await D.run('INSERT INTO portal.notices(admin_id, at, kind, order_id, text) VALUES(?,?,?,?,?)', [id, Date.now(), kind, orderId, text(line, 200)]); }
async function team(branchId) { // everyone at that shop who may see deliveries (without shops: everyone in the office who may)
  const all = await D.all("SELECT a.id, a.role, a.permissions, a.can_verify_payments, COALESCE(array_agg(m.branch_id) FILTER (WHERE m.branch_id IS NOT NULL), '{}') shops FROM portal.admins a LEFT JOIN portal.manager_shops m ON m.admin_id=a.id WHERE a.active=1 AND a.role IN ('manager','staff') GROUP BY a.id"); const on = await B.enabled();
  return all.filter((a) => (branchId ? a.shops.includes(branchId) : a.role === 'staff' && !on && !a.shops.length)).filter((a) => permsOf({ ...a, scoped: !!branchId }).includes('dispatch.view')).map((a) => a.id);
}
const heads = async () => (await D.all("SELECT id FROM portal.admins WHERE active=1 AND role IN ('owner','super_admin')")).map((a) => a.id);
const tellShop = async (d, kind, line, by, withHeads) => tell([...(await team(d.branch_id)), ...(withHeads ? await heads() : [])], kind, d.order_id, line, by && by.id);
async function noticesFor(id, after = 0) { const [rows, n] = await D.together(() => D.all('SELECT id, at, kind, order_id, text, read_at FROM portal.notices WHERE admin_id=? AND id>? ORDER BY id DESC LIMIT 40', [id, Number(after) || 0]), () => D.one('SELECT COUNT(*) n FROM portal.notices WHERE admin_id=? AND read_at IS NULL', [id])); return { rows, unread: n.n }; }
const readNotices = (id, upTo) => D.run('UPDATE portal.notices SET read_at=? WHERE admin_id=? AND read_at IS NULL AND id<=?', [Date.now(), id, Number(upTo) || 0]);

/* ---------- moving one delivery along ---------- */
const current = (orderId, lock) => D.one(`SELECT * FROM portal.deliveries WHERE order_id=? AND active=1${lock ? ' FOR UPDATE' : ''}`, [orderId]);
async function step(d, to, by, note = '', close = false) {
  const at = Date.now(); await D.run('UPDATE portal.deliveries SET status=?, status_at=?, reason=?, active=?, closed_at=? WHERE id=?', [to, at, note || d.reason, close ? 0 : 1, close ? at : null, d.id]);
  await D.run('INSERT INTO portal.delivery_log(delivery_id, order_id, at, admin_id, by, role, from_status, to_status, note) VALUES(?,?,?,?,?,?,?,?,?)', [d.id, d.order_id, at, (by && by.id) || null, nameOf(by), ROLE_NAME(by), d.status, to, note]); d.status = to; if (close) d.active = 0;
}
const endTrip = async (d, why) => { await D.run('UPDATE portal.delivery_trips SET ended_at=?, end_reason=? WHERE delivery_id=? AND ended_at IS NULL', [Date.now(), why, d.id]); await D.run('DELETE FROM portal.delivery_points WHERE at<?', [Date.now() - KEEP_POINTS]); }; // where people were is only kept for a month
const orderLog = (id, by, line) => L().logActivity(id, 'delivery', by, line);
const lockOrder = async (id) => { const row = await L().loadRow(id, true); if (!row) throw oops('Order not found.', { status: 404 }); return row; };
async function mayTouch(a, branchId) { if (a.role === 'manager' || a.scoped) if (!branchId || !(a.shops || []).includes(branchId)) throw oops('Order not found.', { status: 404 }); }

/* ---------- the shop: assign, move, call off ---------- */
// Everyone who could carry it: their shop's delivery people, who is on duty, and how much each already has.
async function riders(branchId) {
  const rows = await D.all(`SELECT a.id, a.name, COALESCE(r.phone,'') phone, COALESCE(r.vehicle,'') vehicle, COALESCE(r.on_duty,0) on_duty, COALESCE(array_agg(d.status) FILTER (WHERE d.id IS NOT NULL), '{}') doing FROM portal.admins a LEFT JOIN portal.riders r ON r.admin_id=a.id LEFT JOIN portal.deliveries d ON d.rider_id=a.id AND d.active=1
    WHERE a.role='rider' AND a.active=1 ${branchId ? 'AND EXISTS (SELECT 1 FROM portal.manager_shops m WHERE m.admin_id=a.id AND m.branch_id=?)' : ''} GROUP BY a.id, r.admin_id ORDER BY COALESCE(r.on_duty,0) DESC, COUNT(d.id), a.name`, branchId ? [branchId] : []);
  const rank = ['arrived', 'out', ...ISSUES, 'picked_up', 'ready', 'preparing', 'accepted', 'assigned']; return rows.map(({ doing, ...r }) => ({ ...r, carrying: doing.length, status: rank.find((s) => doing.includes(s)) || null }));
}
async function shopOf(orderId) { if (!(await B.enabled())) return null; const a = await B.assignment(orderId); if (!a || a.state !== 'assigned') throw oops('This order has no shop yet. Choose its shop first.'); return a.branch_id; }
async function assign(orderId, body, by) {
  const reason = text(body.reason, 200); const note = text(body.note, 300); const n = body.packages == null || body.packages === '' ? 1 : Number(body.packages); if (!Number.isInteger(n) || n < 1 || n > 99) throw oops('Enter how many packages there are (1 to 99).');
  try {
    return await D.tx(async () => {
      if (!can(by, 'dispatch.assign')) throw oops('You don’t have permission to give out deliveries.', { status: 403 }); const row = await lockOrder(orderId); const o = L().mapOrder(row); const cur = await current(o.id, true); const branch = await shopOf(o.id); await mayTouch(by, branch);
      if (o.pickup) throw oops('The customer collects this order, so it needs no delivery person.'); if (o.status === 'pending') throw oops('Confirm the order first.'); if (o.status === 'cancelled' || o.status === 'delivered') throw oops(`This order is ${o.status}.`); if (o.status === 'shipped' && !cur) throw oops('This order has already been dispatched another way.');
      const who = (await riders(branch)).find((r) => r.id === Number(body.rider_id)); if (!who) throw oops(branch ? 'Choose a delivery person who works for this shop.' : 'Choose a delivery person.'); if (!who.on_duty) throw oops(`${who.name} is off duty. Ask them to switch to “On duty” first.`);
      if (cur) {
        if (cur.rider_id === who.id) throw oops(`${who.name} already has this order.`); if (!can(by, 'dispatch.move')) throw oops(`${cur.rider_name} already has this order. You don’t have permission to move it.`, { status: 403 }); if (reason.length < 3) throw oops('Write why it is being moved.', { status: 409, needs_reason: true });
        await endTrip(cur, 'moved'); await step(cur, 'cancelled', by, `Given to ${who.name}: ${reason}`, true); await tell([cur.rider_id], 'reassigned', o.id, `Order ${o.id} was given to someone else. You no longer need to deliver it.`); if (o.status === 'shipped') await L().changeStatus(o.id, 'ready', `Moved from ${cur.rider_name} to ${who.name}`, by, { trusted: true });
      }
      const at = Date.now(); const d = await D.one("INSERT INTO portal.deliveries(order_id, branch_id, rider_id, rider_name, area, status, packages, note, assigned_by, assigned_at, status_at) VALUES(?,?,?,?,?,'assigned',?,?,?,?,?) RETURNING *", [o.id, branch, who.id, who.name, text(o.area || o.pin, 80), n, note, nameOf(by), at, at]);
      await D.run("INSERT INTO portal.delivery_log(delivery_id, order_id, at, admin_id, by, role, from_status, to_status, note) VALUES(?,?,?,?,?,?,'pending_assignment','assigned',?)", [d.id, o.id, at, by.id || null, nameOf(by), ROLE_NAME(by), `${who.name}${cur ? ': ' + reason : ''}`]);
      if ((await getSettings()).delivery_otp === '1') await code(o.id); await tell([who.id], 'assigned', o.id, `New delivery: ${o.id}${d.area ? ' in ' + d.area : ''}`); await orderLog(o.id, by, cur ? `Moved from ${cur.rider_name} to ${who.name}: ${reason}` : `Given to ${who.name}`); return d;
    });
  } catch (e) { if (e && e.code === '23505') throw oops('Someone else has just given out this order. Reload to see who has it.', { status: 409 }); throw e; }
}
const shopAct = (orderId, by, perm, fn) => D.tx(async () => { if (!can(by, perm)) throw oops('You don’t have permission for this.', { status: 403 }); const row = await lockOrder(orderId); const d = await current(row.order_id, true); if (!d) throw oops('Nobody has this order at the moment.', { status: 409 }); await mayTouch(by, d.branch_id); return fn(d, L().mapOrder(row)); });
const callOff = (orderId, body, by) => shopAct(orderId, by, 'dispatch.move', async (d, o) => { const why = text(body.reason, 200); if (why.length < 3) throw oops('Write why it is being called off.'); await endTrip(d, 'cancelled'); await step(d, 'cancelled', by, why, true); await tell([d.rider_id], 'cancelled', o.id, `Delivery ${o.id} was called off.`); if (o.status === 'shipped') await L().changeStatus(o.id, 'ready', `Delivery called off: ${why}`, by, { trusted: true }); await orderLog(o.id, by, `Delivery by ${d.rider_name} called off: ${why}`); });
const edit = (orderId, body, by) => shopAct(orderId, by, 'dispatch.assign', async (d) => { const note = body.note === undefined ? d.note : text(body.note, 300); const n = body.packages === undefined ? d.packages : Number(body.packages); if (!Number.isInteger(n) || n < 1 || n > 99) throw oops('Enter how many packages there are (1 to 99).'); if (note === d.note && n === d.packages) return; await D.run('UPDATE portal.deliveries SET note=?, packages=? WHERE id=?', [note, n, d.id]); await tell([d.rider_id], 'instructions', d.order_id, `Order ${d.order_id}: the shop changed the instructions.`); await orderLog(d.order_id, by, `Delivery details changed: ${n} package(s)${note ? ', ' + note : ''}`); });
async function backAtShop(d, o, by, note) { await endTrip(d, 'returned'); await step(d, 'returned', by, note, true); if (o.status === 'shipped') await L().changeStatus(o.id, 'ready', 'Parcel is back at the shop', by, { trusted: true }); await orderLog(o.id, by, `Back at the shop${note ? ': ' + note : ''}`); await tellShop(d, 'returned', `Order ${o.id} is back at the shop and needs a new delivery.`, by, true); if (by.role !== 'rider') await tell([d.rider_id], 'cancelled', o.id, `Order ${o.id} was taken back by the shop.`); }
const returned = (orderId, by) => shopAct(orderId, by, 'dispatch.move', async (d, o) => { if (!HANDS.includes(d.status)) throw oops('The parcel hasn’t left the shop.'); await backAtShop(d, o, by, 'Received by the shop'); });

/* ---------- the customer's code ---------- */
async function code(orderId, fresh) { if (!fresh) { const c = await D.one('SELECT * FROM portal.delivery_codes WHERE order_id=?', [orderId]); if (c) return c; } return D.one('INSERT INTO portal.delivery_codes(order_id, code, made_at) VALUES(?,?,?) ON CONFLICT (order_id) DO UPDATE SET code=EXCLUDED.code, made_at=EXCLUDED.made_at, tries=0, used_at=NULL RETURNING *', [orderId, String(crypto.randomInt(0, 10000)).padStart(4, '0'), Date.now()]); }
const newCode = (orderId, by) => shopAct(orderId, by, 'dispatch.assign', async (d) => { const c = await code(d.order_id, true); await orderLog(d.order_id, by, 'New delivery code made'); return c; });

/* ---------- the delivery person ---------- */
const place = (b) => { const lat = b.lat == null || b.lat === '' ? NaN : Number(b.lat); const lng = b.lng == null || b.lng === '' ? NaN : Number(b.lng); if (!G.validPoint({ lat, lng }) || (lat === 0 && lng === 0)) return null; const acc = Number(b.acc); return { lat, lng, acc: b.acc != null && Number.isFinite(acc) && acc >= 0 ? Math.min(acc, 100000) : null }; };
const GOAL = { accept: ['accepted', 'preparing', 'ready'], pickup: ['picked_up'], start: ['out'], arrived: ['arrived'] };
async function rider(orderId, what, body, me) {
  const out = await D.tx(async () => {
    const mine = async (lock) => D.one(`SELECT * FROM portal.deliveries WHERE order_id=? AND active=1 AND rider_id=?${lock ? ' FOR UPDATE' : ''}`, [orderId, me.id]); if (me.role !== 'rider' || !(await mine())) throw oops('Order not found.', { status: 404 }); const row = await lockOrder(orderId); const d = await mine(true); if (!d) throw oops('Order not found.', { status: 404 }); const o = L().mapOrder(row);
    if (GOAL[what] && GOAL[what].includes(d.status)) return { ok: true, again: true }; // a second tap on the same button changes nothing
    const need = (list, m) => { if (!list.includes(d.status)) throw oops(m, { status: 409 }); }; const st = await getSettings();
    if (what === 'accept') { need(['assigned'], 'This delivery has moved on. Reload to see where it is.'); await step(d, 'accepted', me); const now = FROM_ORDER[o.status]; if (now && now !== 'accepted') await step(d, now, me); await tellShop(d, 'accepted', `${me.name} accepted ${o.id}`, me); await orderLog(o.id, me, 'Delivery accepted'); return { ok: true }; }
    if (what === 'reject') { need(BEFORE, 'You already have the parcel. Report a problem instead.'); const why = text(body.reason, 200); if (why.length < 3) throw oops('Say why you can’t take it.'); await step(d, 'rejected', me, why, true); await tellShop(d, 'rejected', `${me.name} can’t take ${o.id}: ${why}`, me, true); await orderLog(o.id, me, `Delivery turned down: ${why}`); return { ok: true }; }
    if (what === 'pickup') { need(['ready'], d.status === 'assigned' ? 'Accept the delivery first.' : 'The shop hasn’t marked this order ready yet.'); await step(d, 'picked_up', me); await orderLog(o.id, me, 'Parcel picked up'); return { ok: true }; }
    if (what === 'start') {
      need(['picked_up', ...ISSUES], 'Pick up the parcel first.'); const at = place(body); if (!at && body.without_location !== true) throw oops('Your phone didn’t give its location.', { status: 409, needs_location: true }); const t = Date.now();
      await D.run('INSERT INTO portal.delivery_trips(delivery_id, rider_id, started_at, gps, start_lat, start_lng, start_acc, last_lat, last_lng, last_at) VALUES(?,?,?,?,?,?,?,?,?,?)', [d.id, me.id, t, at ? 1 : 0, at && at.lat, at && at.lng, at && at.acc, at && at.lat, at && at.lng, at ? t : null]); await step(d, 'out', me, at ? 'Started with location' : 'Started without location');
      if (o.status !== 'shipped') await L().changeStatus(o.id, 'shipped', `Out for delivery with ${me.name}`, me, { trusted: true }); await tellShop(d, 'started', `${me.name} is on the way with ${o.id}`, me); return { ok: true, gps: !!at };
    }
    if (what === 'arrived') { need(['out'], 'Start the trip first.'); const at = place(body); if (at) await D.run('UPDATE portal.delivery_trips SET last_lat=?, last_lng=?, last_at=? WHERE delivery_id=? AND ended_at IS NULL', [at.lat, at.lng, Date.now(), d.id]); await step(d, 'arrived', me, at ? '' : 'Without location'); return { ok: true }; }
    if (what === 'issue') { need(['picked_up', 'out', 'arrived'], 'Start the trip first.'); if (!ISSUES.includes(body.kind)) throw oops('Choose what went wrong.'); const why = text(body.note, 200); if (why.length < 3) throw oops('Write a few words about what happened.'); await endTrip(d, body.kind); await step(d, body.kind, me, why); await tellShop(d, 'problem', `${o.id}: ${LABEL[body.kind].toLowerCase()}. ${why}`, me, true); await orderLog(o.id, me, `${LABEL[body.kind]}: ${why}`); return { ok: true }; }
    if (what === 'returned') { need(ISSUES, 'Report what went wrong first.'); await backAtShop(d, o, me, ''); return { ok: true }; }
    if (what === 'complete') {
      need(['arrived'], 'Press “I’ve arrived” first.'); let ok = 0;
      if (st.delivery_otp === '1') {
        const c = await code(o.id); if (c.tries >= TRIES) return { status: 423, error: 'Too many wrong codes. Ask the shop to make a new one.' }; const got = Buffer.from(String(body.code || '').replace(/\s/g, '').padEnd(4).slice(0, 8)); const want = Buffer.from(c.code);
        if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) { if (!String(body.code || '').trim()) return { status: 400, error: 'Enter the customer’s 4-digit code.', needs_code: true }; await D.run('UPDATE portal.delivery_codes SET tries=tries+1 WHERE order_id=?', [o.id]); const left = TRIES - 1 - c.tries; return { status: 400, error: left ? `That isn’t the right code. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong codes. Ask the shop to make a new one.', needs_code: true }; } // (returned, not thrown: the count must be kept)
        ok = 1; await D.run('UPDATE portal.delivery_codes SET used_at=? WHERE order_id=?', [Date.now(), o.id]);
      }
      if (st.delivery_photo === '1' && !(await D.one('SELECT 1 x FROM portal.delivery_proof WHERE delivery_id=? AND photo IS NOT NULL', [d.id]))) throw oops('Add a photo first.', { needs_photo: true });
      const at = place(body); await D.run('INSERT INTO portal.delivery_proof(delivery_id, at, lat, lng, acc, code_ok, note, by) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT (delivery_id) DO UPDATE SET at=EXCLUDED.at, lat=EXCLUDED.lat, lng=EXCLUDED.lng, acc=EXCLUDED.acc, code_ok=EXCLUDED.code_ok, note=EXCLUDED.note, by=EXCLUDED.by', [d.id, Date.now(), at && at.lat, at && at.lng, at && at.acc, ok, text(body.note, 300), me.name]);
      await endTrip(d, 'delivered'); await step(d, 'delivered', me, [ok ? 'Code checked' : '', text(body.note, 200)].filter(Boolean).join('. '), true); await L().changeStatus(o.id, 'delivered', `Delivered by ${me.name}${ok ? ', code checked' : ''}`, me, { trusted: true }); await tellShop(d, 'delivered', `${me.name} delivered ${o.id}`, me, true); return { ok: true };
    }
    throw oops('Unknown step.', { status: 404 });
  });
  if (out.error) { const { error, ...extra } = out; throw oops(error, extra); } return out;
}
const isPhoto = (b) => (b.length > 100 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b.length > 100 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png' : b.length > 100 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null);
async function savePhoto(orderId, buf, me) { const mime = Buffer.isBuffer(buf) && isPhoto(buf); if (!mime) throw oops('Choose a photo (JPG, PNG or WebP).'); await D.tx(async () => { await lockOrder(orderId); const d = await D.one("SELECT id FROM portal.deliveries WHERE order_id=? AND active=1 AND rider_id=? AND status='arrived' FOR UPDATE", [orderId, me.id]); if (!d) throw oops('Press “I’ve arrived” first.', { status: 409 }); await D.run('INSERT INTO portal.delivery_proof(delivery_id, photo, photo_mime, by) VALUES(?,?,?,?) ON CONFLICT (delivery_id) DO UPDATE SET photo=EXCLUDED.photo, photo_mime=EXCLUDED.photo_mime', [d.id, buf, mime, me.name]); }); }
async function duty(on, me) { await D.tx(async () => { if (!on && (await D.one(`SELECT 1 x FROM portal.deliveries WHERE rider_id=? AND active=1 AND status IN (${HANDS.map(() => '?').join(',')}) LIMIT 1`, [me.id, ...HANDS]))) throw oops('You still have a parcel. Deliver it or bring it back first.', { status: 409 }); await D.run('INSERT INTO portal.riders(admin_id, on_duty, duty_at) VALUES(?,?,?) ON CONFLICT (admin_id) DO UPDATE SET on_duty=EXCLUDED.on_duty, duty_at=EXCLUDED.duty_at', [me.id, on ? 1 : 0, Date.now()]); }); }
// Only while a trip is open. With none open nothing is stored, and the phone is told to stop asking.
async function location(body, me) {
  const at = place(body); if (!at) throw oops('No location.'); return D.tx(async () => {
    const ts = await D.all('SELECT t.id FROM portal.delivery_trips t JOIN portal.deliveries d ON d.id=t.delivery_id WHERE t.rider_id=? AND d.rider_id=? AND d.active=1 AND t.ended_at IS NULL ORDER BY t.id FOR UPDATE OF t', [me.id, me.id]); const now = Date.now();
    for (const t of ts) { const p = await D.one('SELECT at FROM portal.delivery_points WHERE trip_id=? ORDER BY id DESC LIMIT 1', [t.id]); await D.run('UPDATE portal.delivery_trips SET last_lat=?, last_lng=?, last_at=? WHERE id=?', [at.lat, at.lng, now, t.id]); if (!p || now - Number(p.at) >= 20000) await D.run('INSERT INTO portal.delivery_points(trip_id, at, lat, lng, acc) VALUES(?,?,?,?,?)', [t.id, now, at.lat, at.lng, at.acc]); } return { tracking: ts.length > 0 };
  });
}
// Everything the delivery person's screen shows, read as the restricted database role. Finished ones come without the customer's details.
async function home(me) {
  const [st, r] = await D.together(() => getSettings(), () => D.one('SELECT * FROM portal.riders WHERE admin_id=?', [me.id])); const x = await require('./shop-access').asRider(me.id, async () => ({
    open: await D.all('SELECT d.id, d.order_id, d.status, d.packages, d.note, d.reason, d.assigned_at, d.status_at, o.customer_name, o.customer_phone, o.flat, o.address, o.area, o.city, o.state, o.pin, o.instructions, o.lat, o.lng, o.items FROM portal.deliveries d JOIN orders o ON o.order_id=d.order_id WHERE d.active=1 ORDER BY d.assigned_at'),
    past: await D.all('SELECT id, order_id, status, area, packages, assigned_at, closed_at FROM portal.deliveries WHERE active=0 ORDER BY closed_at DESC LIMIT 100'), trips: await D.all('SELECT delivery_id, started_at, gps FROM portal.delivery_trips WHERE ended_at IS NULL') }));
  const today = L().istStartOfDay(0); const point = (o) => { const p = place(o); return p ? { lat: p.lat, lng: p.lng } : { lat: null, lng: null }; };
  return { name: me.name, on_duty: !!(r && r.on_duty), ask: { code: st.delivery_otp === '1', photo: st.delivery_photo === '1' }, open: x.open.map((d) => ({ ...d, ...point(d), label: LABEL[d.status], trip: x.trips.find((t) => t.delivery_id === d.id) || null })), done: x.past.filter((d) => d.status === 'delivered' && Number(d.closed_at) >= today).map((d) => ({ ...d, label: LABEL[d.status] })), past: x.past.map((d) => ({ ...d, label: LABEL[d.status] })) };
}

/* ---------- when the order itself moves (lib.js changeStatus, inside its transaction) ---------- */
async function mayMove(orderId, to, by) { // returns the active delivery, or refuses
  const d = await current(orderId, true); if (!d) return null; const inHand = HANDS.includes(d.status);
  if (to === 'delivered' && !can(by, 'orders.override')) throw oops(`${d.rider_name} is delivering this order and completes it at the door.`, { status: 409 }); if (to === 'shipped' && !inHand) throw oops(`${d.rider_name} starts the trip. To send it another way, call off the delivery first.`, { status: 409 });
  if (inHand && !['delivered', 'cancelled', 'shipped'].includes(to)) throw oops(`The parcel is with ${d.rider_name}. Record its return first.`, { status: 409 }); if (!inHand && to === 'pending') throw oops('Call off the delivery first.', { status: 409 }); return d;
}
async function moved(d, orderId, to, by) {
  if (d) {
    if (to === 'cancelled') { await endTrip(d, 'cancelled'); await step(d, 'cancelled', by, 'The order was cancelled', true); await tell([d.rider_id], 'cancelled', orderId, `Order ${orderId} was cancelled.${HANDS.includes(d.status) ? '' : ''} You no longer need to deliver it.`); }
    else if (to === 'delivered') { await endTrip(d, 'delivered'); await step(d, 'delivered', by, 'Marked delivered from the office', true); await tell([d.rider_id], 'cancelled', orderId, `The office marked ${orderId} as delivered.`); }
    else { const s = FROM_ORDER[to]; if (s && s !== d.status && ['accepted', 'preparing', 'ready'].includes(d.status)) { await step(d, s, by); if (s === 'ready') await tell([d.rider_id], 'ready', orderId, `Order ${orderId} is ready to pick up.`); } }
  }
  if (to === 'ready') { const a = d || (await D.one("SELECT branch_id FROM portal.order_assignments WHERE order_id=? AND state='assigned'", [orderId])) || { branch_id: null }; if (await D.one("SELECT 1 x FROM portal.admins WHERE role='rider' AND active=1 LIMIT 1")) await tell(await team(a.branch_id), 'order_ready', orderId, d ? `Order ${orderId} is ready for ${d.rider_name}.` : `Order ${orderId} is ready and needs a delivery person.`, by && by.id); }
}

/* ---------- for the order screen and the deliveries page ---------- */
async function forOrder(orderId, by) {
  const S = require('./shop-access'); const show = can(by, 'dispatch.assign'); const [rows, log, trips] = await S.read(by, () => D.together(() => D.all('SELECT * FROM portal.deliveries WHERE order_id=? ORDER BY id DESC', [orderId]), () => D.all('SELECT at, by, role, from_status, to_status, note FROM portal.delivery_log WHERE order_id=? ORDER BY id', [orderId]), () => D.all('SELECT t.* FROM portal.delivery_trips t JOIN portal.deliveries d ON d.id=t.delivery_id WHERE d.order_id=? ORDER BY t.id DESC LIMIT 1', [orderId])));
  const cur = rows.find((d) => d.active) || null; const o = await L().loadOrder(orderId); const a = (await B.enabled()) ? await B.assignment(orderId) : null; const st = await getSettings(); const proof = rows.length ? await D.one('SELECT delivery_id, at, lat, lng, code_ok, note, by, (photo IS NOT NULL) photo FROM portal.delivery_proof WHERE delivery_id=ANY(?) AND at IS NOT NULL ORDER BY at DESC LIMIT 1', [rows.map((r) => r.id)]) : null;
  const may = !o.pickup && ['confirmed', 'preparing', 'packed', 'ready'].includes(o.status) || !!cur; return { delivery: cur && { ...cur, label: LABEL[cur.status], in_hand: HANDS.includes(cur.status) }, last: rows[0] ? { status: rows[0].status, label: LABEL[rows[0].status], rider_name: rows[0].rider_name, reason: rows[0].reason } : null, trip: trips[0] || null, proof, log: log.map((l) => ({ ...l, from: LABEL[l.from_status] || l.from_status, to: LABEL[l.to_status] || l.to_status })), may_assign: may && show, may_move: can(by, 'dispatch.move'), no_shop: !!a && a.state !== 'assigned', riders: may && show ? await riders(a && a.branch_id) : [], code: cur && show && st.delivery_otp === '1' ? await code(orderId) : null };
}
const photo = (orderId) => D.one('SELECT p.photo, p.photo_mime FROM portal.delivery_proof p JOIN portal.deliveries d ON d.id=p.delivery_id WHERE d.order_id=? AND p.photo IS NOT NULL ORDER BY d.id DESC LIMIT 1', [orderId]);
async function board(by, q = {}) {
  const S = require('./shop-access'); const shop = Number(q.shop) || null; const F = 'SELECT d.id, d.order_id, d.branch_id, d.rider_name, d.area, d.status, d.packages, d.reason, d.assigned_at, d.status_at, d.closed_at, t.started_at, t.gps, t.last_lat, t.last_lng, t.last_at FROM portal.deliveries d LEFT JOIN portal.delivery_trips t ON t.delivery_id=d.id AND t.ended_at IS NULL'; const w = shop ? ' AND d.branch_id=?' : ''; const a = shop ? [shop] : [];
  const [live, done, wait] = await S.read(by, () => D.together(() => D.all(`${F} WHERE d.active=1${w} ORDER BY d.status_at DESC LIMIT 200`, a), () => D.all(`${F} WHERE d.active=0${w} ORDER BY d.closed_at DESC LIMIT 60`, a),
    () => D.all(`SELECT o.order_id, o.status, o.updated_at, a.branch_id FROM orders o LEFT JOIN portal.order_assignments a ON a.order_id=o.order_id AND a.state='assigned' WHERE o.status IN ('confirmed','preparing','packed','ready') AND COALESCE(o.mode,'')<>'Store Pickup' AND NOT EXISTS (SELECT 1 FROM portal.deliveries d WHERE d.order_id=o.order_id AND d.active=1)${shop ? ' AND a.branch_id=?' : ''} ORDER BY (o.status='ready') DESC, o.created_at LIMIT 100`, a)));
  const all = await D.all('SELECT id, name FROM portal.branches ORDER BY name'); const shops = S.isManager(by) ? all.filter((b) => by.shops.includes(b.id)) : all; const late = (Number((await getSettings()).delivery_late_min) || 90) * 60000; const name = (id) => (all.find((b) => b.id === id) || {}).name || ''; const dress = (d) => ({ ...d, label: LABEL[d.status], shop: name(d.branch_id), late: !!d.started_at && Date.now() - Number(d.started_at) > late });
  return { live: live.map(dress), done: done.map(dress), waiting: wait.map((o) => ({ ...o, status: L().FROM_SHOP[o.status] || o.status, shop: name(o.branch_id) })), shops };
}

/* ---------- things nobody pressed: run with the portal's other regular work (ops.js afterOrders) ---------- */
async function sweep() {
  if (!(await D.one("SELECT 1 x FROM portal.admins WHERE role='rider' AND active=1 LIMIT 1"))) return; const once = async (kind, ref, fn) => D.tx(async () => { if ((await D.run('INSERT INTO portal.notifications(kind, ref, at, sent) VALUES(?,?,?,1) ON CONFLICT DO NOTHING', [kind, String(ref), Date.now()])).changes === 1) await fn(); }); const late = (Number((await getSettings()).delivery_late_min) || 90) * 60000;
  for (const d of await D.all("SELECT d.*, t.id trip FROM portal.delivery_trips t JOIN portal.deliveries d ON d.id=t.delivery_id LEFT JOIN portal.notifications n ON n.kind='trip_late' AND n.ref=t.id::text WHERE t.ended_at IS NULL AND t.started_at<? AND n.ref IS NULL LIMIT 20", [Date.now() - late])) await once('trip_late', d.trip, () => tellShop(d, 'late', `${d.rider_name} has been out with ${d.order_id} longer than expected.`, null, true));
  for (const o of await D.all("SELECT o.order_id, a.branch_id FROM orders o LEFT JOIN portal.order_assignments a ON a.order_id=o.order_id AND a.state='assigned' LEFT JOIN portal.notifications n ON n.kind='no_rider' AND n.ref=o.order_id WHERE o.status='ready' AND COALESCE(o.mode,'')<>'Store Pickup' AND o.updated_at<? AND n.ref IS NULL AND NOT EXISTS (SELECT 1 FROM portal.deliveries d WHERE d.order_id=o.order_id AND d.active=1) LIMIT 20", [L().isoOf(Date.now() - 20 * 60000)])) await once('no_rider', o.order_id, () => tellShop(o, 'waiting', `Order ${o.order_id} is ready but nobody is delivering it.`, null, true));
}
const busy = async (adminId) => (await D.one('SELECT COUNT(*) n FROM portal.deliveries WHERE rider_id=? AND active=1', [adminId])).n;
module.exports = { LABEL, ISSUES, HANDS, tell, tellShop, team, heads, noticesFor, readNotices, current, riders, assign, callOff, edit, returned, newCode, rider, savePhoto, duty, location, home, mayMove, moved, forOrder, photo, board, sweep, busy };
