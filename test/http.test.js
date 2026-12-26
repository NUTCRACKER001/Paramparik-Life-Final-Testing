'use strict';
/* The admin API end to end over HTTP, on a throwaway local Postgres database (see test/helpers.js). */
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

const skip = !H.enabled && 'set TEST_PG_URL to a local Postgres server to run these tests';
let db; let server; let base; let DB;
const jar = {}; // cookie per user
async function call(who, method, url, body, { csrf = true, raw = false, type } = {}) {
  const headers = {};
  if (csrf) headers['X-Requested-With'] = 'PL-Admin';
  if (jar[who]) headers.Cookie = jar[who];
  let payload;
  if (Buffer.isBuffer(body)) { payload = body; headers['Content-Type'] = type || 'application/octet-stream'; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
  const res = await fetch(base + url, { method, headers, body: payload, redirect: 'manual' });
  const set = res.headers.get('set-cookie'); if (set) { const v = set.split(';')[0]; jar[who] = v.endsWith('=') ? '' : v; }
  if (raw) return res;
  let data = null; try { data = await res.json(); } catch (e) { /* not json */ }
  return { status: res.status, data, headers: res.headers };
}
const PW = 'GreenLeaf2026x';

test.before(async () => {
  if (skip) return;
  db = await H.createTestDb();
  Object.assign(process.env, { DATABASE_URL: db.url, SETUP_KEY: 'TEST-SETUP-KEY-123', SHOP_URL: 'https://shop.example' });
  DB = require('../server/db');
  const app = require('../server/app');
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { if (skip) return; await new Promise((r) => server.close(r)); await DB.D.end(); await db.drop(); });

test('health check and first-run setup', { skip }, async () => {
  const h = await call('x', 'GET', '/api/health'); assert.deepEqual(h.data, { ok: true, db: 'connected' });
  const st = await call('x', 'GET', '/api/admin/auth/state');
  assert.equal(st.data.needsSetup, true); assert.equal(st.data.setupPossible, true); assert.equal(st.data.shopUrl, 'https://shop.example');
  assert.equal((await call('owner', 'GET', '/api/admin/orders')).status, 401, 'signed out');
  assert.equal((await call('owner', 'POST', '/api/admin/auth/setup', { code: 'nope', name: 'Owner', email: 'owner@example.test', password: PW })).status, 403);
  assert.equal((await call('owner', 'POST', '/api/admin/auth/setup', { code: 'TEST-SETUP-KEY-123', name: 'Owner', email: 'owner@example.test', password: PW }, { csrf: false })).status, 403, 'CSRF header required');
  const ok = await call('owner', 'POST', '/api/admin/auth/setup', { code: 'TEST-SETUP-KEY-123', name: 'Owner', email: 'owner@example.test', password: PW });
  assert.equal(ok.status, 200); assert.ok(jar.owner);
  assert.equal((await call('y', 'POST', '/api/admin/auth/setup', { code: 'TEST-SETUP-KEY-123', name: 'Other', email: 'o@example.test', password: PW })).status, 403, 'only once');
  assert.equal((await call('owner', 'GET', '/api/admin/auth/me')).data.admin.role, 'owner');
});

test('orders: list shows products, detail is complete, status and WhatsApp work', { skip }, async () => {
  const id = await H.shopOrder(db.url, { items: [{ ...H.GHEE, qty: 2 }, { ...H.OIL, qty: 1 }], method: 'later', name: 'Ravi Kumar' });
  const list = await call('owner', 'GET', '/api/admin/orders?q=Ravi');
  assert.equal(list.status, 200); assert.equal(list.data.total, 1);
  const row = list.data.rows[0];
  assert.equal(row.id, id); assert.equal(row.items, 3); assert.equal(row.status, 'pending'); assert.equal(row.seen, 0);
  assert.deepEqual(row.products[0], { name: 'A2 Desi Cow Ghee', variant: '500 ml', qty: 2 });
  assert.equal(list.data.views.new >= 1, true);
  const d = await call('owner', 'GET', '/api/admin/orders/' + id);
  assert.equal(d.status, 200); assert.equal(d.data.items.length, 2); assert.equal(d.data.order.total, 1980);
  assert.equal(d.data.items[0].image, 'https://shop.example/assets/products/ghee.jpg');
  assert.equal((await call('owner', 'GET', '/api/admin/orders?q=Ravi')).data.rows[0].seen, 1, 'opening marks it seen');
  assert.equal((await call('owner', 'PATCH', '/api/admin/orders/' + id, { status: 'confirmed', note: 'Called the customer' })).status, 200);
  const shopRow = (await H.sql(db.url, 'SELECT status, stock_deducted FROM orders WHERE order_id=$1', [id]))[0];
  assert.deepEqual(shopRow, { status: 'confirmed', stock_deducted: 1 });
  assert.equal((await call('owner', 'PATCH', '/api/admin/orders/' + id, { courier: 'Delhivery', tracking_id: 'DL123', admin_note: 'Evening delivery' })).status, 200);
  const d2 = (await call('owner', 'GET', '/api/admin/orders/' + id)).data;
  assert.equal(d2.order.courier, 'Delhivery'); assert.equal(d2.order.admin_note, 'Evening delivery');
  assert.ok(d2.events.some((e) => e.status === 'confirmed' && e.note === 'Called the customer'));
  const wa = await call('owner', 'GET', `/api/admin/orders/${id}/whatsapp`);
  assert.match(wa.data.url, /^https:\/\/wa\.me\/919000000001\?text=/); assert.match(wa.data.message, /Ravi Kumar/);
  assert.equal((await call('owner', 'POST', `/api/admin/orders/${id}/activity`, { kind: 'whatsapp_delivered' })).status, 400, 'no made-up delivery events');
  const pdf = await call('owner', 'GET', `/api/admin/orders/${id}/pdf?download=1`, undefined, { raw: true });
  assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.match(pdf.headers.get('content-disposition'), new RegExp(`attachment; filename="Paramparik-Life-Order-${id}.pdf"`));
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  const kinds = (await call('owner', 'GET', '/api/admin/orders/' + id)).data.activity.map((a) => a.kind);
  assert.ok(kinds.includes('whatsapp_prepared') && kinds.includes('pdf_downloaded'));
  const csv = await call('owner', 'GET', '/api/admin/orders/export.csv', undefined, { raw: true });
  assert.match(await csv.text(), new RegExp(`${id},.*A2 Desi Cow Ghee \\(500 ml\\) x2`));
  assert.equal((await call('owner', 'GET', '/api/admin/orders/PL-NOPE')).status, 404);
  const dash = await call('owner', 'GET', '/api/admin/dashboard?period=7d');
  assert.equal(dash.status, 200); assert.ok(dash.data.cur.orders >= 1); assert.ok(dash.data.bestPeriod.some((b) => b.id === 'a2-ghee'));
});

test('products: edits keep other tags, stock is required, photos are stored and served', { skip }, async () => {
  const p = await call('owner', 'GET', '/api/admin/products');
  const ghee = p.data.products.find((x) => x.id === 'a2-ghee');
  assert.deepEqual(ghee.collections, ['bestsellers']); assert.equal(ghee.variants[0].stock >= 0, true);
  const body = { ...ghee, collections: ['bestsellers', 'recommended'], intro: 'Slow-cooked in small batches' };
  assert.equal((await call('owner', 'PUT', '/api/admin/products/a2-ghee', body)).status, 200);
  const tags = JSON.parse((await H.sql(db.url, "SELECT tags_json FROM products WHERE id='a2-ghee'"))[0].tags_json);
  assert.deepEqual(tags.sort(), ['bestseller', 'festive', 'recommended'], 'the shop’s own “festive” tag is kept');
  const noStock = { ...body, variants: body.variants.map((v, i) => (i ? v : { ...v, stock: '' })) };
  assert.match((await call('owner', 'PUT', '/api/admin/products/a2-ghee', noStock)).data.error, /Enter the stock/);
  const v = await call('owner', 'PATCH', '/api/admin/variants/mustard-oil/1-l', { stock: 0 });
  assert.equal(v.data.variant.stock, 0);
  const v2 = await call('owner', 'PATCH', '/api/admin/variants/mustard-oil/1-l', { delta: 7 });
  assert.equal(v2.data.variant.stock, 7);
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200, 1)]);
  const up = await call('owner', 'POST', '/api/admin/upload', png, { type: 'image/png' });
  assert.equal(up.status, 200); assert.match(up.data.path, /^http:\/\/127\.0\.0\.1:\d+\/api\/uploads\/[a-z0-9]+-[a-f0-9]{10}\.png$/);
  const img = await fetch(up.data.path);
  assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png'); assert.equal(img.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.equal((await call('owner', 'POST', '/api/admin/upload', Buffer.from('<svg>' + 'x'.repeat(200) + '</svg>'), { type: 'image/svg+xml' })).status, 400, 'only real photos');
  // an http:// address is refused on save; the shop is served over https
  assert.equal((await call('owner', 'PUT', '/api/admin/products/a2-ghee', { ...body, image: 'http://evil.example/x.png' })).status, 400);
  const created = await call('owner', 'POST', '/api/admin/products', { name: 'Paramparik Life Jaggery', display_name: 'Jaggery', category_id: 'ghee', variants: [{ label: '1 kg', price: 120, stock: 10, available: true }] });
  assert.equal(created.status, 201);
  assert.equal((await H.sql(db.url, 'SELECT stock_qty FROM product_variants WHERE product_id=$1', [created.data.id]))[0].stock_qty, 10);
});

test('staff accounts: forced password change, no payment recording, no settings or deletes', { skip }, async () => {
  const add = await call('owner', 'POST', '/api/admin/admins', { name: 'Staff Member', email: 'staff@example.test', role: 'admin' });
  assert.equal(add.status, 201);
  assert.equal((await call('staff', 'POST', '/api/admin/auth/login', { email: 'staff@example.test', password: add.data.tempPassword })).status, 200);
  assert.equal((await call('staff', 'GET', '/api/admin/orders')).data.code, 'must_change');
  assert.equal((await call('staff', 'POST', '/api/admin/auth/change-password', { current: add.data.tempPassword, password: 'RiverStone2026q' })).status, 200);
  const id = await H.shopOrder(db.url, { items: [{ ...H.OIL, qty: 1 }], method: 'upi' });
  assert.equal((await call('staff', 'GET', '/api/admin/orders/' + id)).status, 200);
  const rec = await call('staff', 'POST', `/api/admin/orders/${id}/payment`, { action: 'record', via: 'upi', ref: 'UTR998877665544', amount: 280 });
  assert.equal(rec.status, 403);
  assert.equal((await call('staff', 'PUT', '/api/admin/settings', { upi_vpa: 'x@okaxis' })).status, 403);
  assert.equal((await call('staff', 'DELETE', '/api/admin/products/mustard-oil')).status, 403);
  assert.equal((await call('staff', 'GET', '/api/admin/admins')).status, 403);
  const pays = await call('staff', 'GET', '/api/admin/payments?status=awaiting');
  assert.ok(pays.data.rows.some((r) => r.id === id)); assert.equal(pays.data.canVerify, false);
  // the owner records it with the transaction ID from the bank statement
  assert.equal((await call('owner', 'POST', `/api/admin/orders/${id}/payment`, { action: 'record', via: 'upi', ref: 'UTR998877665544', amount: 280 })).status, 200);
  assert.equal((await H.sql(db.url, 'SELECT pay_status FROM orders WHERE order_id=$1', [id]))[0].pay_status, 'paid');
});

test('settings update the shop and reject bad values', { skip }, async () => {
  const bad = await call('owner', 'PUT', '/api/admin/settings', { upi_vpa: 'not a upi', business_whatsapp_number: '123' });
  assert.equal(bad.status, 400); assert.ok(bad.data.fields.upi_vpa && bad.data.fields.business_whatsapp_number);
  assert.equal((await call('owner', 'PUT', '/api/admin/settings', { upi_vpa: 'paramparik@okaxis', business_whatsapp_number: '+91 98765-43210' })).status, 200);
  const row = (await H.sql(db.url, "SELECT upi_vpa, business_whatsapp_number FROM store_settings WHERE key='default'"))[0];
  assert.deepEqual(row, { upi_vpa: 'paramparik@okaxis', business_whatsapp_number: '919876543210' });
  const audit = await call('owner', 'GET', '/api/admin/audit');
  assert.ok(audit.data.rows.some((r) => r.action === 'settings_updated'));
});

test('remember me: a longer session on that device; without it the usual 12 h / 2 h rules apply', { skip }, async () => {
  const plain = await call('p1', 'POST', '/api/admin/auth/login', { email: 'owner@example.test', password: PW }, { raw: true });
  assert.equal(plain.status, 200); assert.match(plain.headers.get('set-cookie'), /Max-Age=43200(;|$)/);
  const rem = await call('p2', 'POST', '/api/admin/auth/login', { email: 'owner@example.test', password: PW, remember: true }, { raw: true });
  assert.equal(rem.status, 200); assert.match(rem.headers.get('set-cookie'), /Max-Age=2592000(;|$)/);
  assert.match(rem.headers.get('set-cookie'), /HttpOnly/); assert.match(rem.headers.get('set-cookie'), /SameSite=Strict/);
  const rows = await H.sql(db.url, 'SELECT remember, expires_at - created_at AS life FROM portal.sessions ORDER BY created_at DESC LIMIT 2');
  assert.deepEqual(rows.map((r) => Number(r.remember)).sort(), [0, 1]);
  // 3 hours without use: the ordinary session has ended, the remembered one has not
  await H.sql(db.url, 'UPDATE portal.sessions SET last_seen = last_seen - $1', [3 * 3600 * 1000]);
  assert.equal((await call('p1', 'GET', '/api/admin/auth/me')).status, 401);
  assert.equal((await call('p2', 'GET', '/api/admin/auth/me')).status, 200);
  // 8 days without use ends the remembered one too
  await H.sql(db.url, 'UPDATE portal.sessions SET last_seen = last_seen - $1', [8 * 86400 * 1000]);
  assert.equal((await call('p2', 'GET', '/api/admin/auth/me')).status, 401);
  // a stray value is not "true": the ordinary session
  const odd = await call('p3', 'POST', '/api/admin/auth/login', { email: 'owner@example.test', password: PW, remember: 'yes' }, { raw: true });
  assert.match(odd.headers.get('set-cookie'), /Max-Age=43200(;|$)/);
});
