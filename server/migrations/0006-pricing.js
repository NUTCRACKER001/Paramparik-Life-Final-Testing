'use strict';
/* 0006: a price per zone, distance charges, extra charges (rain, traffic, peak hours …), what the weather and traffic services said, and the price each order
   was given. Only adds. Prices stay in portal.delivery_rates: a row without a zone is the shop's own price, a row with one is that zone's. */
exports.id = '0006-pricing';
exports.sql = [
  'ALTER TABLE portal.delivery_zones ADD COLUMN IF NOT EXISTS paused INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE portal.delivery_rates ADD COLUMN IF NOT EXISTS zone_id INTEGER REFERENCES portal.delivery_zones(id) ON DELETE CASCADE',
  'ALTER TABLE portal.delivery_rates ADD COLUMN IF NOT EXISTS inherit INTEGER NOT NULL DEFAULT 0', // 1: from then on this zone uses the shop's price again
  'ALTER TABLE portal.delivery_rates ADD COLUMN IF NOT EXISTS included_km DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (included_km >= 0 AND included_km <= 200)',
  'ALTER TABLE portal.delivery_rates ADD COLUMN IF NOT EXISTS per_km DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (per_km >= 0 AND per_km <= 1000)',
  'ALTER TABLE portal.delivery_rates ADD COLUMN IF NOT EXISTS min_fee DOUBLE PRECISION CHECK (min_fee >= 0)',
  'ALTER TABLE portal.delivery_rates ADD COLUMN IF NOT EXISTS max_fee DOUBLE PRECISION CHECK (max_fee > 0)',
  "ALTER TABLE portal.delivery_rates ADD COLUMN IF NOT EXISTS free_covers TEXT NOT NULL DEFAULT 'all' CHECK (free_covers IN ('all','base'))",
  'CREATE INDEX IF NOT EXISTS idx_portal_rates_zone ON portal.delivery_rates(zone_id, starts_at)',
  `CREATE TABLE IF NOT EXISTS portal.delivery_rules (id SERIAL PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('weather','traffic','peak','night','remote','festival','emergency','discount')), name TEXT NOT NULL,
    amount_type TEXT NOT NULL CHECK (amount_type IN ('fixed','percent')), amount DOUBLE PRECISION NOT NULL CHECK (amount > 0 AND amount <= 5000 AND (amount_type = 'fixed' OR amount <= 200)), max_amount DOUBLE PRECISION CHECK (max_amount > 0),
    everywhere INTEGER NOT NULL DEFAULT 1, mode TEXT NOT NULL CHECK (mode IN ('auto','manual')), enabled INTEGER NOT NULL DEFAULT 1, level INTEGER CHECK (level BETWEEN 1 AND 5), over_km DOUBLE PRECISION CHECK (over_km > 0), min_order DOUBLE PRECISION CHECK (min_order > 0),
    starts_at BIGINT, ends_at BIGINT, days INTEGER[] NOT NULL DEFAULT '{}', from_min INTEGER CHECK (from_min BETWEEN 0 AND 1439), to_min INTEGER CHECK (to_min BETWEEN 0 AND 1439), expiry_min INTEGER NOT NULL DEFAULT 60 CHECK (expiry_min BETWEEN 45 AND 360),
    version INTEGER NOT NULL DEFAULT 1, live_in JSONB NOT NULL DEFAULT '[]', created_at BIGINT NOT NULL, created_by TEXT NOT NULL, updated_at BIGINT NOT NULL, updated_by TEXT NOT NULL, archived_at BIGINT, CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at))`,
  'CREATE INDEX IF NOT EXISTS idx_portal_rules_live ON portal.delivery_rules(kind) WHERE archived_at IS NULL',
  'CREATE TABLE IF NOT EXISTS portal.delivery_rule_targets (rule_id INTEGER NOT NULL REFERENCES portal.delivery_rules(id) ON DELETE CASCADE, branch_id INTEGER NOT NULL REFERENCES portal.branches(id), zone_id INTEGER REFERENCES portal.delivery_zones(id) ON DELETE CASCADE)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_portal_rule_targets ON portal.delivery_rule_targets(rule_id, branch_id, COALESCE(zone_id, 0))',
  // a person's decision about a rule. It always ends: at most a week
  `CREATE TABLE IF NOT EXISTS portal.delivery_overrides (id SERIAL PRIMARY KEY, rule_id INTEGER NOT NULL REFERENCES portal.delivery_rules(id), action TEXT NOT NULL CHECK (action IN ('on','off','approve')), reason TEXT NOT NULL CHECK (length(reason) >= 4), starts_at BIGINT NOT NULL,
    ends_at BIGINT NOT NULL CHECK (ends_at > starts_at AND ends_at - starts_at <= 604800000), by TEXT NOT NULL, by_id INTEGER, ended_at BIGINT, ended_by TEXT)`,
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_portal_overrides_one ON portal.delivery_overrides(rule_id) WHERE ended_at IS NULL',
  'CREATE INDEX IF NOT EXISTS idx_portal_overrides_rule ON portal.delivery_overrides(rule_id, id)',
  // the last real answer of the weather and traffic services for each place; a failed question never overwrites it
  `CREATE TABLE IF NOT EXISTS portal.delivery_observations (kind TEXT NOT NULL CHECK (kind IN ('weather','traffic')), cell TEXT NOT NULL, lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL, tried_at BIGINT NOT NULL, ok INTEGER NOT NULL DEFAULT 0, at BIGINT, level INTEGER, data JSONB, source TEXT NOT NULL DEFAULT '', PRIMARY KEY (kind, cell))`,
  `CREATE TABLE IF NOT EXISTS portal.delivery_feeds (kind TEXT PRIMARY KEY CHECK (kind IN ('weather','traffic','routing')), ok_at BIGINT, failed_at BIGINT, error TEXT NOT NULL DEFAULT '', day TEXT NOT NULL DEFAULT '', calls INTEGER NOT NULL DEFAULT 0)`,
  'CREATE TABLE IF NOT EXISTS portal.route_cache (route TEXT PRIMARY KEY, km DOUBLE PRECISION NOT NULL CHECK (km >= 0), minutes DOUBLE PRECISION, source TEXT NOT NULL, at BIGINT NOT NULL)',
  // the price an order was given. Written once; the database itself refuses to change or remove it
  `CREATE TABLE IF NOT EXISTS portal.order_delivery_prices (order_id TEXT PRIMARY KEY, source TEXT NOT NULL CHECK (source IN ('checkout','portal')), fee DOUBLE PRECISION NOT NULL CHECK (fee >= 0), branch_id INTEGER NOT NULL, zone_id INTEGER, detail JSONB NOT NULL, at BIGINT NOT NULL)`,
  "CREATE OR REPLACE FUNCTION portal.keep_price() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''The delivery price of an order can not be changed''; END'",
  'CREATE OR REPLACE TRIGGER keep_price BEFORE UPDATE OR DELETE ON portal.order_delivery_prices FOR EACH ROW EXECUTE FUNCTION portal.keep_price()',
  'CREATE INDEX IF NOT EXISTS idx_portal_delivery_history ON portal.delivery_history(what, id)'
];
