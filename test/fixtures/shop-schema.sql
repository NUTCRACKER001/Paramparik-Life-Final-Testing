-- Copy of the live shop's backend/schema.sql (sharukhraffikhasan/paramparik-life @ feb4f82), used only to build throwaway test databases.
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

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
