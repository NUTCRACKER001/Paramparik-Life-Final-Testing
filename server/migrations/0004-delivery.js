'use strict';
/* 0004: delivery zones, charges, shop managers and the record of who got which order. Only adds. The shop's own tables aren't touched.
   A "shop" is a row in portal.branches, as before; its stock stays in portal.branch_stock.
   The portal_shop schema holds the only things a shop manager's database role can read (server/shop-access.js): views of orders, order history and
   sizes that contain nothing but that manager's own shop. The same file puts row rules on the portal's own tables. */
exports.id = '0004-delivery';
const mine = 'ANY(portal.my_shops())';
exports.sql = [
  "CREATE OR REPLACE FUNCTION portal.my_shops() RETURNS INTEGER[] LANGUAGE sql STABLE AS 'SELECT COALESCE(string_to_array(NULLIF(current_setting(''portal.shops'', true), ''''), '','')::int[], ARRAY[]::int[])'",
  'ALTER TABLE portal.branch_stock ADD COLUMN IF NOT EXISTS off INTEGER NOT NULL DEFAULT 0',
  `CREATE TABLE IF NOT EXISTS portal.delivery_shops (branch_id INTEGER PRIMARY KEY REFERENCES portal.branches(id), active INTEGER NOT NULL DEFAULT 0, color TEXT NOT NULL DEFAULT '#168A38', radius_km DOUBLE PRECISION CHECK (radius_km IS NULL OR (radius_km > 0 AND radius_km <= 100)),
    eta_min INTEGER, eta_max INTEGER, closed_from BIGINT, closed_until BIGINT, closed_note TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1, updated_at BIGINT NOT NULL, updated_by TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS portal.delivery_zones (id SERIAL PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES portal.branches(id), name TEXT NOT NULL DEFAULT '', points JSONB NOT NULL, min_lat DOUBLE PRECISION NOT NULL, max_lat DOUBLE PRECISION NOT NULL, min_lng DOUBLE PRECISION NOT NULL, max_lng DOUBLE PRECISION NOT NULL,
    created_at BIGINT NOT NULL, CHECK (min_lat >= -90 AND max_lat <= 90 AND min_lng >= -180 AND max_lng <= 180))`,
  'CREATE INDEX IF NOT EXISTS idx_portal_zones_box ON portal.delivery_zones(min_lat, max_lat, min_lng, max_lng)', 'CREATE INDEX IF NOT EXISTS idx_portal_zones_branch ON portal.delivery_zones(branch_id)',
  `CREATE TABLE IF NOT EXISTS portal.delivery_areas (id SERIAL PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES portal.branches(id), kind TEXT NOT NULL CHECK (kind IN ('area','pin')), name TEXT NOT NULL, norm TEXT NOT NULL, lat DOUBLE PRECISION, lng DOUBLE PRECISION, UNIQUE (branch_id, kind, norm))`,
  'CREATE INDEX IF NOT EXISTS idx_portal_areas_norm ON portal.delivery_areas(kind, norm)',
  `CREATE TABLE IF NOT EXISTS portal.delivery_rates (id SERIAL PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES portal.branches(id), fee DOUBLE PRECISION NOT NULL CHECK (fee >= 0 AND fee <= 10000), free_above DOUBLE PRECISION CHECK (free_above > 0), min_order DOUBLE PRECISION CHECK (min_order > 0),
    starts_at BIGINT NOT NULL, created_at BIGINT NOT NULL, created_by TEXT NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS idx_portal_rates ON portal.delivery_rates(branch_id, starts_at)',
  'CREATE TABLE IF NOT EXISTS portal.delivery_history (id BIGSERIAL PRIMARY KEY, at BIGINT NOT NULL, by TEXT NOT NULL, branch_id INTEGER, what TEXT NOT NULL, detail JSONB)',
  'CREATE TABLE IF NOT EXISTS portal.manager_shops (admin_id INTEGER NOT NULL REFERENCES portal.admins(id) ON DELETE CASCADE, branch_id INTEGER NOT NULL REFERENCES portal.branches(id), at BIGINT NOT NULL, by TEXT NOT NULL, PRIMARY KEY (admin_id, branch_id))',
  'ALTER TABLE portal.order_assignments ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION', 'ALTER TABLE portal.order_assignments ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION', "ALTER TABLE portal.order_assignments ADD COLUMN IF NOT EXISTS area TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE portal.order_assignments ADD COLUMN IF NOT EXISTS outside INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE portal.order_assignments ADD COLUMN IF NOT EXISTS fee DOUBLE PRECISION', 'ALTER TABLE portal.order_assignments ADD COLUMN IF NOT EXISTS snapshot JSONB',
  "CREATE TABLE IF NOT EXISTS portal.assignment_log (id BIGSERIAL PRIMARY KEY, order_id TEXT NOT NULL, at BIGINT NOT NULL, by TEXT NOT NULL, state TEXT NOT NULL, from_branch INTEGER, to_branch INTEGER, reason TEXT NOT NULL DEFAULT '', detail JSONB)",
  'CREATE INDEX IF NOT EXISTS idx_portal_assignment_log ON portal.assignment_log(order_id, id)',
  `CREATE TABLE IF NOT EXISTS portal.delivery_holds (token TEXT PRIMARY KEY, request_key TEXT NOT NULL UNIQUE, branch_id INTEGER NOT NULL REFERENCES portal.branches(id), items JSONB NOT NULL, snapshot JSONB NOT NULL, expires_at BIGINT NOT NULL, order_id TEXT UNIQUE, created_at BIGINT NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS idx_portal_holds_live ON portal.delivery_holds(expires_at)',
  'CREATE TABLE IF NOT EXISTS portal.place_cache (q TEXT PRIMARY KEY, data JSONB NOT NULL, at BIGINT NOT NULL)',
  /* what a shop manager's database role may see */
  'CREATE SCHEMA IF NOT EXISTS portal_shop',
  `CREATE OR REPLACE VIEW portal_shop.orders WITH (security_barrier) AS SELECT o.* FROM public.orders o WHERE o.order_id IN (SELECT a.order_id FROM portal.order_assignments a WHERE a.state='assigned' AND a.branch_id = ${mine})`,
  `CREATE OR REPLACE VIEW portal_shop.order_activity WITH (security_barrier) AS SELECT t.* FROM public.order_activity t WHERE t.order_id IN (SELECT a.order_id FROM portal.order_assignments a WHERE a.state='assigned' AND a.branch_id = ${mine})`,
  `CREATE OR REPLACE VIEW portal_shop.product_variants WITH (security_barrier) AS SELECT v.id, v.product_id, v.label, v.mrp, v.price, v.available, COALESCE((SELECT SUM(s.qty) FROM portal.branch_stock s WHERE s.product_id=v.product_id AND s.variant_id=v.id AND s.branch_id = ${mine}),0)::int AS stock_qty, v.sort_order FROM public.product_variants v`
];
