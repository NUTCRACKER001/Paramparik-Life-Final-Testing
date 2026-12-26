'use strict';
/* Database updates: applied once, all-or-nothing, safe to run at the same time, and never destructive by themselves. */
const test = require('node:test'); const assert = require('node:assert/strict'); const H = require('./helpers');
const skip = !H.enabled && 'set TEST_PG_URL to a local Postgres server to run these tests'; let db; let M; let D;
test.before(async () => { if (skip) return; db = await H.createTestDb(); process.env.DATABASE_URL = db.url; D = require('../server/pg'); M = require('../server/migrate'); });
test.after(async () => { if (skip) return; await D.end(); await db.drop(); });
const add = (id, ...sql) => ({ id, sql });

test('what counts as destructive', () => {
  const d = require('../server/migrate').isDestructive;
  for (const s of ['DROP TABLE orders', 'ALTER TABLE orders DROP COLUMN x', 'truncate orders', 'DELETE FROM orders', 'UPDATE public.orders SET status=1', 'ALTER TABLE a RENAME TO b', 'ALTER TABLE a ALTER COLUMN b TYPE int', 'ALTER TABLE a ALTER b SET DATA TYPE int', 'ALTER TABLE a ALTER COLUMN b SET NOT NULL', 'DO $$ BEGIN END $$']) assert.ok(d(add('x', s)), s);
  for (const s of ['CREATE TABLE a (b int REFERENCES c(id) ON DELETE CASCADE)', "ALTER TABLE a ADD COLUMN b TEXT NOT NULL DEFAULT 'drop table'", 'CREATE INDEX i ON a(b) -- drop nothing', 'INSERT INTO a VALUES(1) ON CONFLICT (id) DO UPDATE SET b=1', 'INSERT INTO a VALUES(1) ON CONFLICT DO NOTHING']) assert.ok(!d(add('x', s)), s);
  for (const m of require('../server/migrations')) assert.ok(!d(m), `${m.id} only adds`);
});
test('first run applies everything once; two servers starting together don’t collide; existing data stays', { skip }, async () => {
  const id = await H.shopOrder(db.url, { items: [{ ...H.GHEE, qty: 1 }] }); const before = await H.sql(db.url, 'SELECT order_id, status, grand_total, items_json FROM orders'); const products = await H.sql(db.url, 'SELECT id, name FROM products ORDER BY id');
  assert.equal((await M.status()).pending.length, M.LIST.length); const r = await Promise.all([M.apply(), M.apply(), M.apply()]); assert.equal(r.flat().length, M.LIST.length, 'only one of the three did the work');
  assert.deepEqual(await M.status().then((s) => [s.pending, s.changed, s.unknown]), [[], [], []]); assert.deepEqual(await M.apply(), []); assert.equal(before[0].order_id, id); assert.deepEqual(await H.sql(db.url, 'SELECT order_id, status, grand_total, items_json FROM orders'), before); assert.deepEqual(await H.sql(db.url, 'SELECT id, name FROM products ORDER BY id'), products);
});
test('a database set up before migrations existed is recorded without being changed', { skip }, async () => {
  const T = require('../scripts/lib/tools'); await H.sql(db.url, 'DROP TABLE portal.schema_migrations'); const a = await T.snapshot(db.url); await M.apply(); const b = await T.snapshot(db.url); delete b.tables['portal.schema_migrations'];
  assert.deepEqual(b.tables, a.tables); assert.deepEqual(T.differences(a, b).filter((x) => !x.includes('schema_migrations')), []);
});
test('a failing update changes nothing at all', { skip }, async () => {
  await assert.rejects(M.apply([...M.LIST, add('9001-bad', 'CREATE TABLE portal.half (a int)', 'SELECT nonsense_here')])); assert.equal((await H.sql(db.url, "SELECT to_regclass('portal.half') t"))[0].t, null); assert.equal((await M.status()).unknown.length, 0);
});
test('a destructive update waits for approval', { skip }, async () => {
  const list = [...M.LIST, add('9002-drop', 'ALTER TABLE products DROP COLUMN details')]; assert.deepEqual((await M.status(list)).pending, [{ id: '9002-drop', destructive: true }]); const has = async () => (await H.sql(db.url, "SELECT 1 FROM information_schema.columns WHERE table_name='products' AND column_name='details'")).length;
  await assert.rejects(M.apply(list), { code: 'MIGRATION_HELD' }); assert.equal(await has(), 1); assert.deepEqual(await M.apply(list, { allowDestructive: true }), ['9002-drop']); assert.equal(await has(), 0); await H.sql(db.url, "ALTER TABLE products ADD COLUMN details TEXT NOT NULL DEFAULT ''");
});
test('an update edited after it was applied is noticed', { skip }, async () => { const s = await M.status(M.LIST.map((m) => ({ ...m, sql: [...m.sql, 'SELECT 1'] }))); assert.deepEqual(s.changed, M.LIST.map((m) => m.id)); assert.deepEqual(s.unknown, ['9002-drop']); });
