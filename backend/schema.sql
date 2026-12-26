-- Paramparik Life — PostgreSQL Schema (Supabase / Neon / Vercel Postgres)
-- Automatically applied on cold start if tables do not exist.

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  icon TEXT,
  image TEXT
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  hindi_name TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT 'Paramparik Life',
  category_id TEXT NOT NULL REFERENCES categories(id) ON UPDATE CASCADE,
  image TEXT,
  description TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_variants (
  id TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  mrp DOUBLE PRECISION,
  price DOUBLE PRECISION,
  available INTEGER NOT NULL DEFAULT 1,
  stock_qty INTEGER NOT NULL DEFAULT 25,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, id)
);

CREATE TABLE IF NOT EXISTS store_settings (
  key TEXT PRIMARY KEY,
  whatsapp_number TEXT NOT NULL DEFAULT '',
  upi_vpa TEXT NOT NULL DEFAULT '',
  upi_payee_name TEXT NOT NULL DEFAULT 'Paramparik Life',
  upi_merchant_code TEXT NOT NULL DEFAULT '',
  delivery_charge DOUBLE PRECISION,
  free_delivery_above DOUBLE PRECISION DEFAULT 2000,
  delivery_note TEXT NOT NULL DEFAULT 'Delivery charges, if any, are confirmed by Paramparik Life on WhatsApp.',
  pickup_note TEXT NOT NULL DEFAULT 'Ready for pickup once confirmed on WhatsApp. Show your Order ID at the counter.',
  pickup_enabled INTEGER NOT NULL DEFAULT 1,
  require_gps_pin INTEGER NOT NULL DEFAULT 0,
  store_address TEXT NOT NULL DEFAULT '',
  store_hours TEXT NOT NULL DEFAULT '',
  store_location_json TEXT,
  contact_phone TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  social_instagram TEXT NOT NULL DEFAULT '',
  social_facebook TEXT NOT NULL DEFAULT '',
  social_youtube TEXT NOT NULL DEFAULT '',
  policy_privacy TEXT NOT NULL DEFAULT '',
  policy_terms TEXT NOT NULL DEFAULT '',
  policy_refund TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_id TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  mode TEXT NOT NULL DEFAULT 'Home Delivery',
  payment_method TEXT NOT NULL DEFAULT 'later',
  payment_ref TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_json TEXT NOT NULL,
  items_json TEXT NOT NULL,
  subtotal DOUBLE PRECISION NOT NULL,
  savings DOUBLE PRECISION NOT NULL DEFAULT 0,
  delivery_charge DOUBLE PRECISION,
  delivery_known INTEGER NOT NULL DEFAULT 0,
  grand_total DOUBLE PRECISION NOT NULL,
  stock_deducted INTEGER NOT NULL DEFAULT 0,
  whatsapp_url TEXT NOT NULL DEFAULT '',
  whatsapp_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

-- Stores / branches. The storefront allocates a whole order to the nearest active store that has every item in full.
CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  pin TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  hours TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  active INTEGER NOT NULL DEFAULT 1,
  accepting_orders INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Per-store stock for additional stores. The default store reads product_variants.stock_qty directly.
CREATE TABLE IF NOT EXISTS store_inventory (
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (store_id, product_id, variant_id)
);

-- Units promised to an order's pending payment attempt (state=held) or paid-but-not-yet-confirmed order (state=consumed).
CREATE TABLE IF NOT EXISTS inventory_holds (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  attempt_id TEXT,
  store_id TEXT,
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  qty INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'held',
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_holds_order ON inventory_holds(order_id, state);
CREATE INDEX IF NOT EXISTS idx_holds_variant ON inventory_holds(product_id, variant_id, state);

-- Payment attempts. A customer clicking "Pay with UPI app" locks one pending attempt. Only a signed gateway
-- webhook or an authenticated Store Admin can move it to paid.
CREATE TABLE IF NOT EXISTS payment_attempts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  amount DOUBLE PRECISION NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  provider TEXT NOT NULL DEFAULT 'upi',
  ref TEXT NOT NULL,
  upi_uri TEXT NOT NULL DEFAULT '',
  store_id TEXT,
  expires_at TEXT NOT NULL,
  verified_by TEXT NOT NULL DEFAULT '',
  verification_method TEXT NOT NULL DEFAULT '',
  txn_id TEXT,
  failure_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  paid_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attempts_order ON payment_attempts(order_id, created_at);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  attempt_id TEXT,
  amount DOUBLE PRECISION NOT NULL,
  method TEXT NOT NULL DEFAULT 'upi',
  status TEXT NOT NULL DEFAULT 'pending',
  provider TEXT NOT NULL DEFAULT 'upi_manual',
  txn_id TEXT,
  verified_by TEXT NOT NULL DEFAULT '',
  verified_at TEXT,
  raw_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_txn ON payments(txn_id) WHERE txn_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS promotions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  link_url TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL DEFAULT 8,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Store Admin / future Super Admin accounts. Environment ADMIN_ID stays the built-in Super Admin.
CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'store_admin',
  store_id TEXT,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
