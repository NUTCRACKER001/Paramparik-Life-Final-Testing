'use strict';
/* Database setup for the admin portal.
 *
 * The portal manages the LIVE SHOP's own tables (products, product_variants, categories, orders, store_settings,
 * order_activity), the same ones the shop's Python backend and its built-in admin use. Nothing here renames,
 * rewrites or deletes shop data. The only changes to shop tables are the additive, idempotent columns the shop's
 * own backend also adds (backend/db.py _ADDED_COLUMNS), so both apps agree on them.
 *
 * Portal-only data (admin accounts, sessions, audit log, stock log, uploaded photos, per-order "seen" flags and
 * courier details) lives in its own Postgres schema, `portal`, so it can never collide with the shop's tables.
 */
const D = require('./pg');
const migrate = require('./migrate');
const SETTINGS = require('./settings');

let ready = null;
// Runs once per server instance: checks this really is the shop's database, then brings it up to date (server/migrate.js).
function ensureSchema() {
  if (!ready) ready = (async () => {
    const shop = await D.one("SELECT to_regclass('public.orders') o, to_regclass('public.products') p, to_regclass('public.product_variants') v, to_regclass('public.store_settings') s");
    if (!shop || !shop.o || !shop.p || !shop.v || !shop.s) {
      const e = new Error('The shop’s tables weren’t found in this database. Check that DATABASE_URL points at the live shop’s Neon database.'); e.code = 'NO_SHOP'; throw e;
    }
    await migrate.atStartup();
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

/* ---------- settings ----------
   One flat set of keys, defined in server/settings.js. Some live in the shop's store_settings row (so the shop's current code
   uses them); the rest live in portal.settings. Yes/no values are '1' or ''. */
const SHOP_MAP = Object.fromEntries(SETTINGS.FIELDS.filter((f) => f.col).map((f) => [f.k, f.col]));
const DEFAULT_SETTINGS = SETTINGS.DEFAULTS;
const isoNow = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'); // the shop's timestamp format

async function getSettings() {
  const both = await D.one("SELECT (SELECT row_to_json(s) FROM store_settings s WHERE s.key='default') shop, (SELECT json_object_agg(p.key, p.value) FROM portal.settings p) own"); // one trip for the shop's row and the portal's own
  const row = both.shop || {}; const out = { ...DEFAULT_SETTINGS };
  for (const [k, col] of Object.entries(SHOP_MAP)) { const v = row[col]; if (SETTINGS.BY_KEY[k].t === 'bool') { if (v != null) out[k] = Number(v) ? '1' : ''; } else out[k] = v == null ? '' : String(v); }
  for (const [k, v] of Object.entries(both.own || {})) out[k] = v == null ? '' : v;
  return out;
}
// Saves already-checked values and keeps a history of what changed. Returns the keys that really changed.
async function saveSettings(clean, by = '') {
  return D.tx(async () => {
    const old = await getSettings(); const keys = Object.keys(clean).filter((k) => SETTINGS.BY_KEY[k] && clean[k] !== old[k]); if (!keys.length) return []; const now = Date.now();
    const shopKeys = keys.filter((k) => SHOP_MAP[k]);
    if (shopKeys.length) {
      if (!(await D.one("SELECT 1 x FROM store_settings WHERE key='default' FOR UPDATE"))) throw new Error('The shop’s settings row is missing. Open the shop once so it can create it, then try again.');
      const vals = shopKeys.map((k) => { const t = SETTINGS.BY_KEY[k].t; return t === 'bool' ? (clean[k] ? 1 : 0) : t === 'money' ? (clean[k] === '' ? null : Number(clean[k])) : clean[k]; });
      await D.run(`UPDATE store_settings SET ${shopKeys.map((k) => SHOP_MAP[k] + '=?').join(', ')}, updated_at=? WHERE key='default'`, [...vals, isoNow()]);
    }
    for (const k of keys) {
      if (!SHOP_MAP[k]) await D.run('INSERT INTO portal.settings(key,value,updated_at,updated_by) VALUES(?,?,?,?) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=EXCLUDED.updated_at, updated_by=EXCLUDED.updated_by', [k, clean[k], now, by]);
      await D.run('INSERT INTO portal.settings_history(at,by,section,key,old_value,new_value) VALUES(?,?,?,?,?,?)', [now, by, SETTINGS.BY_KEY[k].section, k, old[k], clean[k]]);
    }
    return keys;
  });
}

module.exports = { D, ensureSchema, getSettings, saveSettings, DEFAULT_SETTINGS, SHOP_MAP, isoNow };
