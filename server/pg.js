'use strict';
/* Postgres access for the admin portal (Neon in production, a throwaway local database in tests).
 *
 * - SQL is written with `?` placeholders, turned into $1, $2 … here. Never put a literal `?` inside SQL text.
 * - tx(fn) runs fn inside one transaction. Every query made while fn runs (even in helpers it calls) uses that
 *   transaction's connection automatically, so a failure anywhere rolls the whole change back.
 * - Postgres sends COUNT/SUM results as strings; they are turned back into numbers here.
 */
const { Pool, types } = require('pg');
const { AsyncLocalStorage } = require('async_hooks');
const config = require('./config');

types.setTypeParser(20, (v) => (v === null ? null : Number(v)));    // int8 (COUNT, bigint ms timestamps)
types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));  // numeric (SUM of integers)

let pool = null;
function getPool() {
  if (!pool) {
    const d = config.database(); // refuses a missing or malformed address, and a remote database outside production
    if (d.code) { const e = new Error(config.DB_MESSAGES[d.code]); e.code = d.code; throw e; }
    pool = new Pool({ connectionString: d.url, max: config.app().onVercel ? 5 : 10, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000 });
    pool.on('error', (e) => console.error('[pg] idle client error', config.redact(e.message)));
  }
  return pool;
}

const als = new AsyncLocalStorage();
const toPg = (sql) => { let i = 0; return sql.replace(/\?/g, () => '$' + ++i); };

async function query(sql, params = []) {
  const c = als.getStore() || getPool();
  return c.query(toPg(sql), params);
}
const all = async (sql, params) => (await query(sql, params)).rows;
const one = async (sql, params) => (await query(sql, params)).rows[0] || null;
const run = async (sql, params) => { const r = await query(sql, params); return { changes: r.rowCount, rows: r.rows }; };

async function tx(fn) {
  if (als.getStore()) return fn(); // already inside a transaction: join it
  const c = await getPool().connect();
  try {
    await c.query('BEGIN');
    const out = await als.run(c, fn);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}
/* Asks several things at once instead of one after another: together(() => one(…), () => all(…)). The time a screen takes is mostly the number of round
   trips to the database that wait for each other. Inside a transaction there is only one connection, so there they still go in order. */
async function together(...asks) {
  if (!als.getStore()) return Promise.all(asks.map((f) => f())); const out = []; for (const f of asks) out.push(await f()); return out;
}
async function end() { if (pool) { const p = pool; pool = null; await p.end(); } }

const inTx = () => !!als.getStore();
module.exports = { query, all, one, run, tx, together, end, inTx };
