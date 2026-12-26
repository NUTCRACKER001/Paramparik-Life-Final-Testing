'use strict';
/* 0001: the portal's own tables, and the columns it shares with the shop. This is exactly what the portal has always
   created on its first connection, so on a database that already has it, it changes nothing.
   Never edit a migration that has been released: add a new numbered file instead (see index.js). */

// Same definitions as the shop's backend/db.py, so whichever app starts first creates them identically.
const SHOP_COLUMNS = [
  ['products', 'intro', "TEXT NOT NULL DEFAULT ''"],
  ['products', 'details', "TEXT NOT NULL DEFAULT ''"],
  ['store_settings', 'business_whatsapp_number', "TEXT NOT NULL DEFAULT ''"],
  ['orders', 'prep_json', "TEXT NOT NULL DEFAULT '{}'"],
  ['orders', 'pay_status', "TEXT NOT NULL DEFAULT 'unpaid'"],
  ['orders', 'pay_via', 'TEXT'],
  ['orders', 'pay_txn_id', 'TEXT'],
  ['orders', 'pay_amount', 'DOUBLE PRECISION'],
  ['orders', 'pay_at', 'TEXT'],
  ['orders', 'pay_verified_by', 'TEXT'],
  ['orders', 'pay_note', 'TEXT'],
  ['orders', 'admin_note', "TEXT NOT NULL DEFAULT ''"]
];

const PORTAL_DDL = `
CREATE SCHEMA IF NOT EXISTS portal;
CREATE TABLE IF NOT EXISTS portal.admins (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin', active INTEGER NOT NULL DEFAULT 1, must_change INTEGER NOT NULL DEFAULT 0,
  can_verify_payments INTEGER NOT NULL DEFAULT 0, failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL, last_login BIGINT);
CREATE TABLE IF NOT EXISTS portal.sessions (
  token_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES portal.admins(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL, last_seen BIGINT NOT NULL, expires_at BIGINT NOT NULL, ip TEXT, ua TEXT);
ALTER TABLE portal.sessions ADD COLUMN IF NOT EXISTS remember INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS portal.reset_tokens (
  token_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES portal.admins(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS portal.settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS portal.audit (
  id BIGSERIAL PRIMARY KEY, at BIGINT NOT NULL, admin_id INTEGER, admin_name TEXT, action TEXT NOT NULL, detail TEXT, ip TEXT);
CREATE TABLE IF NOT EXISTS portal.stock_moves (
  id BIGSERIAL PRIMARY KEY, at BIGINT NOT NULL, product_id TEXT NOT NULL, variant_id TEXT NOT NULL, order_id TEXT,
  delta INTEGER NOT NULL, stock_after INTEGER, reason TEXT NOT NULL, by TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS idx_portal_moves_variant ON portal.stock_moves(product_id, variant_id, id);
CREATE TABLE IF NOT EXISTS portal.order_meta (
  order_id TEXT PRIMARY KEY, seen INTEGER NOT NULL DEFAULT 0, courier TEXT NOT NULL DEFAULT '', tracking_id TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS portal.uploads (
  name TEXT PRIMARY KEY, mime TEXT NOT NULL, data BYTEA NOT NULL, created_at BIGINT NOT NULL, by TEXT);
`;

exports.id = '0001-portal-tables';
exports.sql = [
  PORTAL_DDL,
  ...SHOP_COLUMNS.map(([t, c, ddl]) => `ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS ${c} ${ddl}`),
  `CREATE TABLE IF NOT EXISTS order_activity (id TEXT PRIMARY KEY, order_id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, admin_id TEXT, detail TEXT NOT NULL DEFAULT '')`,
  'CREATE INDEX IF NOT EXISTS idx_activity_order ON order_activity(order_id, at)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_pay_txn ON orders(pay_txn_id) WHERE pay_txn_id IS NOT NULL'
];
