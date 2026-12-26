'use strict';
const { createRealtime, rawSql } = require('@neon/realtime/server');
const config = require('./config');

let cached = null;
function dbNameFromUrl(url) {
  try {
    const p = new URL(url).pathname.replace(/^\/+/, '');
    return p || 'neondb';
  } catch (e) {
    return 'neondb';
  }
}

function getRealtime() {
  const rt = config.realtime();
  const db = config.database();
  if (!rt.url || !rt.secret || !db.url) return null;
  if (!cached) {
    cached = createRealtime({
      secret: rt.secret,
      db: dbNameFromUrl(db.url),
      url: rt.url,
    });
  }
  return cached;
}

async function sealRecentOrders() {
  const rt = getRealtime();
  if (!rt) return null;
  const query = rawSql(
    'SELECT order_id, status, grand_total, pay_status, created_at FROM orders ORDER BY created_at DESC LIMIT 25',
    []
  );
  return rt.seal({ query });
}

module.exports = { getRealtime, sealRecentOrders };
