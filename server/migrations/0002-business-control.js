'use strict';
/* 0002: business settings with history, branches, handover and maintenance records. Only adds; with nothing filled in, the
   portal behaves exactly as before (branches are off until the owner switches them on). */
exports.id = '0002-business-control';
exports.sql = [
  "ALTER TABLE portal.admins ADD COLUMN IF NOT EXISTS permissions TEXT NOT NULL DEFAULT '[]'",
  'ALTER TABLE portal.settings ADD COLUMN IF NOT EXISTS updated_at BIGINT',
  'ALTER TABLE portal.settings ADD COLUMN IF NOT EXISTS updated_by TEXT',
  'CREATE TABLE IF NOT EXISTS portal.settings_history (id BIGSERIAL PRIMARY KEY, at BIGINT NOT NULL, by TEXT NOT NULL, section TEXT NOT NULL, key TEXT NOT NULL, old_value TEXT, new_value TEXT)',
  'CREATE INDEX IF NOT EXISTS idx_portal_settings_history ON portal.settings_history(section, id)',
  `CREATE TABLE IF NOT EXISTS portal.branches (id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE, address TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', pin TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
    hours TEXT NOT NULL DEFAULT '', lat DOUBLE PRECISION, lng DOUBLE PRECISION, active INTEGER NOT NULL DEFAULT 1, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)`,
  'CREATE TABLE IF NOT EXISTS portal.branch_stock (branch_id INTEGER NOT NULL REFERENCES portal.branches(id), product_id TEXT NOT NULL, variant_id TEXT NOT NULL, qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0), PRIMARY KEY (branch_id, product_id, variant_id))',
  `CREATE TABLE IF NOT EXISTS portal.order_assignments (order_id TEXT PRIMARY KEY, branch_id INTEGER REFERENCES portal.branches(id), state TEXT NOT NULL CHECK (state IN ('assigned','held')), reason TEXT NOT NULL DEFAULT '', distance_km DOUBLE PRECISION,
    stock_taken INTEGER NOT NULL DEFAULT 0, at BIGINT NOT NULL, by TEXT NOT NULL DEFAULT '')`,
  'CREATE INDEX IF NOT EXISTS idx_portal_assign_branch ON portal.order_assignments(branch_id, stock_taken)',
  'CREATE TABLE IF NOT EXISTS portal.notifications (kind TEXT NOT NULL, ref TEXT NOT NULL, at BIGINT NOT NULL, sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (kind, ref))',
  "CREATE TABLE IF NOT EXISTS portal.handover_items (id TEXT PRIMARY KEY, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', updated_at BIGINT NOT NULL, updated_by TEXT NOT NULL DEFAULT '')",
  'CREATE TABLE IF NOT EXISTS portal.maintenance_grants (id SERIAL PRIMARY KEY, admin_id INTEGER NOT NULL, admin_name TEXT NOT NULL, reason TEXT NOT NULL, granted_by TEXT NOT NULL, granted_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, ended_at BIGINT, ended_by TEXT)',
  'CREATE TABLE IF NOT EXISTS portal.maintenance_log (id BIGSERIAL PRIMARY KEY, at BIGINT NOT NULL, by TEXT NOT NULL, note TEXT NOT NULL)',
  "CREATE TABLE IF NOT EXISTS portal.backup_runs (name TEXT PRIMARY KEY, at BIGINT NOT NULL, bytes BIGINT NOT NULL DEFAULT 0, rows BIGINT NOT NULL DEFAULT 0, tables INTEGER NOT NULL DEFAULT 0, copies INTEGER NOT NULL DEFAULT 1, verified_at BIGINT, restored_at BIGINT)",
  'CREATE TABLE IF NOT EXISTS portal.error_log (id BIGSERIAL PRIMARY KEY, at BIGINT NOT NULL, route TEXT NOT NULL, message TEXT NOT NULL)'
];
