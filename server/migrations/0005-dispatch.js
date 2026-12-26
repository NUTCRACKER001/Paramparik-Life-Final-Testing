'use strict';
/* 0005: delivery people, who carries which order, trips, proof, and in-app notices. Only adds; the shop's own tables aren't touched.
   Accounts stay in portal.admins (role 'rider'), and which shops a person works for stays in portal.manager_shops, for managers, staff and riders alike.
   The portal_rider schema is all a rider's database role can read of an order: the address and what is in the bag, no prices or payments, and only
   while an active delivery ties that order to that rider (server/shop-access.js). */
exports.id = '0005-dispatch';
const cust = (k) => `COALESCE(j.c->>'${k}','') AS ${k}`;
exports.sql = [
  "CREATE OR REPLACE FUNCTION portal.my_rider() RETURNS INTEGER LANGUAGE sql STABLE AS 'SELECT NULLIF(current_setting(''portal.rider'', true), '''')::int'",
  `CREATE TABLE IF NOT EXISTS portal.role_permissions (role TEXT PRIMARY KEY CHECK (role IN ('manager','staff')), permissions JSONB NOT NULL, updated_at BIGINT NOT NULL, updated_by TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS portal.riders (admin_id INTEGER PRIMARY KEY REFERENCES portal.admins(id) ON DELETE CASCADE, phone TEXT NOT NULL DEFAULT '', vehicle TEXT NOT NULL DEFAULT '', on_duty INTEGER NOT NULL DEFAULT 0, duty_at BIGINT)`,
  `CREATE TABLE IF NOT EXISTS portal.deliveries (id BIGSERIAL PRIMARY KEY, order_id TEXT NOT NULL, branch_id INTEGER REFERENCES portal.branches(id), rider_id INTEGER REFERENCES portal.admins(id) ON DELETE SET NULL, rider_name TEXT NOT NULL, area TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('assigned','accepted','preparing','ready','picked_up','out','arrived','delivered','rejected','failed','customer_unavailable','address_issue','cancelled','returned')), active INTEGER NOT NULL DEFAULT 1,
    packages INTEGER NOT NULL DEFAULT 1 CHECK (packages BETWEEN 1 AND 99), note TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', assigned_by TEXT NOT NULL, assigned_at BIGINT NOT NULL, status_at BIGINT NOT NULL, closed_at BIGINT)`,
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_portal_deliveries_one ON portal.deliveries(order_id) WHERE active=1', // one active delivery per order, whatever the code does
  'CREATE INDEX IF NOT EXISTS idx_portal_deliveries_rider ON portal.deliveries(rider_id, active, id)', 'CREATE INDEX IF NOT EXISTS idx_portal_deliveries_branch ON portal.deliveries(branch_id, active, id)', 'CREATE INDEX IF NOT EXISTS idx_portal_deliveries_order ON portal.deliveries(order_id, id)',
  `CREATE TABLE IF NOT EXISTS portal.delivery_log (id BIGSERIAL PRIMARY KEY, delivery_id BIGINT NOT NULL REFERENCES portal.deliveries(id), order_id TEXT NOT NULL, at BIGINT NOT NULL, admin_id INTEGER, by TEXT NOT NULL, role TEXT NOT NULL, from_status TEXT NOT NULL, to_status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '')`,
  'CREATE INDEX IF NOT EXISTS idx_portal_delivery_log ON portal.delivery_log(order_id, id)',
  `CREATE TABLE IF NOT EXISTS portal.delivery_trips (id BIGSERIAL PRIMARY KEY, delivery_id BIGINT NOT NULL REFERENCES portal.deliveries(id), rider_id INTEGER, started_at BIGINT NOT NULL, gps INTEGER NOT NULL, start_lat DOUBLE PRECISION, start_lng DOUBLE PRECISION, start_acc DOUBLE PRECISION,
    last_lat DOUBLE PRECISION, last_lng DOUBLE PRECISION, last_at BIGINT, ended_at BIGINT, end_reason TEXT NOT NULL DEFAULT '', CHECK (gps=0 OR (start_lat IS NOT NULL AND start_lng IS NOT NULL)))`,
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_portal_trips_open ON portal.delivery_trips(delivery_id) WHERE ended_at IS NULL', 'CREATE INDEX IF NOT EXISTS idx_portal_trips_rider ON portal.delivery_trips(rider_id) WHERE ended_at IS NULL',
  'CREATE TABLE IF NOT EXISTS portal.delivery_points (id BIGSERIAL PRIMARY KEY, trip_id BIGINT NOT NULL REFERENCES portal.delivery_trips(id), at BIGINT NOT NULL, lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL, acc DOUBLE PRECISION)',
  'CREATE INDEX IF NOT EXISTS idx_portal_points ON portal.delivery_points(trip_id, id)', 'CREATE INDEX IF NOT EXISTS idx_portal_points_at ON portal.delivery_points(at)',
  'CREATE TABLE IF NOT EXISTS portal.delivery_codes (order_id TEXT PRIMARY KEY, code TEXT NOT NULL, made_at BIGINT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, used_at BIGINT)',
  `CREATE TABLE IF NOT EXISTS portal.delivery_proof (delivery_id BIGINT PRIMARY KEY REFERENCES portal.deliveries(id), at BIGINT, lat DOUBLE PRECISION, lng DOUBLE PRECISION, acc DOUBLE PRECISION, code_ok INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', photo BYTEA, photo_mime TEXT, by TEXT NOT NULL DEFAULT '')`,
  'CREATE TABLE IF NOT EXISTS portal.notices (id BIGSERIAL PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES portal.admins(id) ON DELETE CASCADE, at BIGINT NOT NULL, kind TEXT NOT NULL, order_id TEXT, text TEXT NOT NULL, read_at BIGINT)',
  'CREATE INDEX IF NOT EXISTS idx_portal_notices ON portal.notices(admin_id, id)',
  'CREATE SCHEMA IF NOT EXISTS portal_rider',
  `CREATE OR REPLACE VIEW portal_rider.orders WITH (security_barrier) AS SELECT o.order_id, o.status, o.customer_name, o.customer_phone, ${['flat', 'address', 'area', 'city', 'state', 'pin', 'instructions'].map(cust).join(', ')}, j.c#>>'{pinnedLocation,lat}' AS lat, j.c#>>'{pinnedLocation,lng}' AS lng,
    (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', COALESCE(i->>'displayName', i->>'name'), 'label', i->>'label', 'qty', i->'qty')), '[]'::jsonb) FROM jsonb_array_elements(COALESCE(NULLIF(o.items_json,''),'[]')::jsonb) i) AS items
    FROM public.orders o CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(o.customer_json,''),'{}')::jsonb AS c) j WHERE o.order_id IN (SELECT d.order_id FROM portal.deliveries d WHERE d.active=1 AND d.rider_id = portal.my_rider())`
];
