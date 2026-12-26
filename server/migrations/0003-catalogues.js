'use strict';
/* 0003: catalogue uploads. Only adds. The products, sizes, prices and stock themselves stay where they have always been, in the shop's own
   tables; these tables hold an uploaded file and what was read from it until a person approves it, and afterwards the record of what changed.
   variant_codes gives a size its SKU and barcode without touching the shop's tables. */
exports.id = '0003-catalogues';
exports.sql = [
  "CREATE TABLE IF NOT EXISTS portal.variant_codes (product_id TEXT NOT NULL, variant_id TEXT NOT NULL, sku TEXT NOT NULL DEFAULT '', barcode TEXT NOT NULL DEFAULT '', updated_at BIGINT NOT NULL, PRIMARY KEY (product_id, variant_id))",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_portal_codes_sku ON portal.variant_codes(lower(sku)) WHERE sku <> ''",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_portal_codes_barcode ON portal.variant_codes(barcode) WHERE barcode <> ''",
  `CREATE TABLE IF NOT EXISTS portal.imports (id SERIAL PRIMARY KEY, file_name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', bytes BIGINT NOT NULL, chunks INTEGER NOT NULL, sha256 TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('uploading','working','review','importing','done','failed','cancelled')), stage TEXT NOT NULL DEFAULT 'upload', mode TEXT NOT NULL DEFAULT 'both', stock_mode TEXT NOT NULL DEFAULT 'set',
    done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, products INTEGER NOT NULL DEFAULT 0, brands INTEGER NOT NULL DEFAULT 0, unit TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', show_new INTEGER NOT NULL DEFAULT 0,
    base_url TEXT NOT NULL DEFAULT '', lease_until BIGINT NOT NULL DEFAULT 0, lease TEXT NOT NULL DEFAULT '', admin_id INTEGER, admin_name TEXT NOT NULL DEFAULT '', created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL,
    confirmed_by TEXT NOT NULL DEFAULT '', confirmed_at BIGINT, finished_at BIGINT)`,
  'CREATE TABLE IF NOT EXISTS portal.import_chunks (import_id INTEGER NOT NULL REFERENCES portal.imports(id) ON DELETE CASCADE, n INTEGER NOT NULL, data BYTEA NOT NULL, PRIMARY KEY (import_id, n))',
  "CREATE TABLE IF NOT EXISTS portal.import_batches (import_id INTEGER NOT NULL REFERENCES portal.imports(id) ON DELETE CASCADE, n INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', attempts INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', data JSONB, PRIMARY KEY (import_id, n))",
  'CREATE TABLE IF NOT EXISTS portal.import_pictures (import_id INTEGER NOT NULL REFERENCES portal.imports(id) ON DELETE CASCADE, ref TEXT NOT NULL, data BYTEA NOT NULL, PRIMARY KEY (import_id, ref))',
  `CREATE TABLE IF NOT EXISTS portal.import_items (id SERIAL PRIMARY KEY, import_id INTEGER NOT NULL REFERENCES portal.imports(id) ON DELETE CASCADE, n INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '',
    data JSONB NOT NULL, confidence INTEGER NOT NULL DEFAULT 0, action TEXT NOT NULL DEFAULT '', product_id TEXT, issues JSONB NOT NULL DEFAULT '[]', errors INTEGER NOT NULL DEFAULT 0, warns INTEGER NOT NULL DEFAULT 0, new_sizes INTEGER NOT NULL DEFAULT 0, duplicate INTEGER NOT NULL DEFAULT 0,
    choice INTEGER, checked INTEGER NOT NULL DEFAULT 0, pick INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'review', result TEXT NOT NULL DEFAULT '', UNIQUE (import_id, n))`,
  'CREATE INDEX IF NOT EXISTS idx_portal_import_items ON portal.import_items(import_id, brand, n)',
  `CREATE TABLE IF NOT EXISTS portal.import_changes (id BIGSERIAL PRIMARY KEY, import_id INTEGER NOT NULL, item_id INTEGER NOT NULL, at BIGINT NOT NULL, by TEXT NOT NULL, kind TEXT NOT NULL, product_id TEXT NOT NULL, variant_id TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '', old_value TEXT NOT NULL DEFAULT '', new_value TEXT NOT NULL DEFAULT '')`,
  'CREATE INDEX IF NOT EXISTS idx_portal_import_changes ON portal.import_changes(import_id, id)'
];
