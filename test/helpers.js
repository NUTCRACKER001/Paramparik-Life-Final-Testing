'use strict';
/* Test databases. Every test file gets a brand-new Postgres database built from a copy of the shop's schema,
   and drops it afterwards. Set TEST_PG_URL to a LOCAL Postgres server (any database on it, e.g. .../postgres).
   The tests refuse to run against Neon or any remote host, so they can never touch the live shop. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const BASE = process.env.TEST_PG_URL || '';
function localOnly(url) {
  const u = new URL(url); const host = decodeURIComponent(u.hostname || u.searchParams.get('host') || '');
  const ok = !host || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.startsWith('/');
  if (!ok || /neon\.tech|vercel|supabase/i.test(url)) throw new Error('TEST_PG_URL must point at a local Postgres server, never at the live database.');
}
const withDb = (url, name) => { const u = new URL(url); u.pathname = '/' + name; return u.toString(); };

async function createTestDb() {
  if (!BASE) return null;
  localOnly(BASE);
  const name = 'pl_portal_test_' + crypto.randomBytes(4).toString('hex');
  const admin = new Client({ connectionString: BASE }); await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`); await admin.end();
  const url = withDb(BASE, name);
  const c = new Client({ connectionString: url }); await c.connect();
  await c.query(fs.readFileSync(path.join(__dirname, 'fixtures', 'shop-schema.sql'), 'utf8'));
  await seedShop(c); await c.end();
  return { url, name, async drop() { const a = new Client({ connectionString: BASE }); await a.connect(); await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); await a.end(); } };
}

const NOW = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
// A small catalogue shaped like the shop's own seed (made-up test numbers, not shop data).
async function seedShop(c) {
  await c.query(`INSERT INTO store_settings(key, whatsapp_number, upi_vpa, upi_payee_name, delivery_charge, updated_at) VALUES('default','919000000001','test@okaxis','Paramparik Life',NULL,$1)`, [NOW()]);
  await c.query(`INSERT INTO categories(id,name,sort_order,icon) VALUES('ghee','Ghee',1,'jar'),('oils','Cold-pressed oils',2,'bottle')`);
  const p = `INSERT INTO products(id,name,display_name,category_id,image,description,tags_json,active,sort_order,created_at,updated_at) VALUES($1,$2,$3,$4,$5,'',$6,1,$7,$8,$8)`;
  await c.query(p, ['a2-ghee', 'Paramparik Life A2 Desi Cow Ghee', 'A2 Desi Cow Ghee', 'ghee', 'assets/products/ghee.jpg', '["bestseller","festive"]', 1, NOW()]);
  await c.query(p, ['mustard-oil', 'Paramparik Life Mustard Oil', 'Mustard Oil', 'oils', null, '[]', 2, NOW()]);
  const v = 'INSERT INTO product_variants(id,product_id,label,mrp,price,available,stock_qty,sort_order) VALUES($1,$2,$3,$4,$5,1,$6,$7)';
  await c.query(v, ['500-ml', 'a2-ghee', '500 ml', 900, 850, 5, 0]);
  await c.query(v, ['1-l', 'a2-ghee', '1 L', 1700, 1600, 1, 1]);
  await c.query(v, ['1-l', 'mustard-oil', '1 L', 300, 280, 10, 0]);
}

// Inserts an order exactly the way the shop's checkout stores one.
let n = 0;
async function shopOrder(url, { items, method = 'upi', mode = 'Home Delivery', phone = '9876543210', name = 'Test Customer', at } = {}) {
  const id = 'PL-T' + String(++n).padStart(5, '0') + crypto.randomBytes(1).toString('hex').toUpperCase();
  const its = items.map((i) => ({ productId: i.p, variantId: i.v, name: i.name, displayName: i.dn || i.name, label: i.label, qty: i.qty, unitPrice: i.price, mrp: i.mrp ?? null, lineTotal: i.price * i.qty }));
  const subtotal = its.reduce((s, i) => s + i.lineTotal, 0);
  const cust = { name, phone, mode, address: '12 Test Street', flat: 'Flat 4', area: 'Test Nagar', city: 'Pune', state: 'Maharashtra', pin: '411001', instructions: 'Ring the bell' };
  const c = new Client({ connectionString: url }); await c.connect();
  const t = at || NOW();
  await c.query(`INSERT INTO orders(id, order_id, status, mode, payment_method, customer_name, customer_phone, customer_json, items_json, subtotal, savings, delivery_charge, delivery_known, grand_total, created_at, updated_at)
    VALUES($1,$1,'new',$2,$3,$4,$5,$6,$7,$8,0,NULL,0,$8,$9,$9)`, [id, mode, method, name, phone, JSON.stringify(cust), JSON.stringify(its), subtotal, t]);
  await c.end();
  return id;
}
async function sql(url, q, params) { const c = new Client({ connectionString: url }); await c.connect(); try { return (await c.query(q, params)).rows; } finally { await c.end(); } }

const GHEE = { p: 'a2-ghee', v: '500-ml', name: 'Paramparik Life A2 Desi Cow Ghee', dn: 'A2 Desi Cow Ghee', label: '500 ml', price: 850, mrp: 900 };
const OIL = { p: 'mustard-oil', v: '1-l', name: 'Paramparik Life Mustard Oil', dn: 'Mustard Oil', label: '1 L', price: 280, mrp: 300 };
module.exports = { createTestDb, shopOrder, sql, GHEE, OIL, enabled: !!BASE };
