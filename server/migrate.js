'use strict';
/* Applies the numbered changes in server/migrations, each one exactly once and all-or-nothing.
 *
 * portal.schema_migrations records what has been applied. At startup only additions are applied by themselves. A change
 * that could remove or rewrite data is held: the portal says an update is waiting, and a person runs
 *   npm run migrate -- --apply --allow-destructive --backup <backup file>
 * after making and checking a backup.
 */
const crypto = require('crypto');
const { query, one, all, run, tx } = require('./pg');
const LIST = require('./migrations');

const LOCK = 7265001; // any fixed number: stops two servers starting together from migrating at once
const sum = (m) => crypto.createHash('sha256').update(m.sql.join('\n;\n')).digest('hex').slice(0, 16);

// Statements that can remove or rewrite existing data. Comments and quoted text are ignored; "ON DELETE CASCADE" is fine.
const RISKY = /\b(DROP|TRUNCATE|DELETE\s+FROM|UPDATE\s+(?!SET\b)["\w.]+\s+SET|RENAME|ALTER\s+(COLUMN\s+)?["\w]+\s+(SET\s+DATA\s+)?TYPE|SET\s+NOT\s+NULL|MERGE\s+INTO)\b|\bDO\s+\$/i; // a DO $$ block can hide anything, so it needs approval too
const bare = (sql) => sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''");
const isDestructive = (m) => m.sql.some((s) => RISKY.test(bare(s)));

async function applied() {
  const t = await one("SELECT to_regclass('portal.schema_migrations') t");
  return t && t.t ? all('SELECT id, checksum, applied_at FROM portal.schema_migrations ORDER BY id') : [];
}
async function status(list = LIST) {
  const done = new Map((await applied()).map((r) => [r.id, r]));
  return {
    applied: [...done.values()], pending: list.filter((m) => !done.has(m.id)).map((m) => ({ id: m.id, destructive: isDestructive(m) })),
    changed: list.filter((m) => done.has(m.id) && done.get(m.id).checksum !== sum(m)).map((m) => m.id), // edited after release
    unknown: [...done.keys()].filter((id) => !list.some((m) => m.id === id))                            // applied by newer code
  };
}
async function apply(list = LIST, { allowDestructive = false, log = () => {} } = {}) {
  const { pending } = await status(list); if (!pending.length) return [];
  return tx(async () => { // one transaction: if any statement fails, nothing is changed
    await query('SELECT pg_advisory_xact_lock(?)', [LOCK]);
    await query('CREATE SCHEMA IF NOT EXISTS portal');
    await query('CREATE TABLE IF NOT EXISTS portal.schema_migrations (id TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at BIGINT NOT NULL)');
    const have = new Set((await all('SELECT id FROM portal.schema_migrations')).map((r) => r.id)); const out = []; // another server may just have done them
    for (const m of list) {
      if (have.has(m.id)) continue;
      if (isDestructive(m) && !allowDestructive) { const e = new Error(`A database update (${m.id}) needs approval before it can run. See docs/handover/DATABASE_SETUP.md.`); e.code = 'MIGRATION_HELD'; throw e; }
      for (const s of m.sql) await query(s);
      await run('INSERT INTO portal.schema_migrations(id, checksum, applied_at) VALUES(?,?,?)', [m.id, sum(m), Date.now()]);
      log(`applied ${m.id}`); out.push(m.id);
    }
    return out;
  });
}
async function atStartup() {
  const s = await status();
  if (s.changed.length) console.error(`[migrate] already applied but edited since: ${s.changed.join(', ')}. Add a new migration instead of editing an old one.`);
  if (s.pending.length) await apply(LIST, { log: (l) => console.log('[migrate]', l) });
}
module.exports = { LIST, status, apply, atStartup, isDestructive };
