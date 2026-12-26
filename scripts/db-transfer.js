'use strict';
/* Checks around moving to another database. Both only read. Addresses come from .env.backup:
   SOURCE_DATABASE_URL (the current one) and TARGET_DATABASE_URL (the new one).
     npm run db:before    is the current database healthy, and is the new one empty and able to take it?
     npm run db:after     is the copy complete? Tables, columns, every row, indexes, constraints, counters, relationships */
const T = require('./lib/tools'); const { fail } = T; const g = (n) => { const v = String(process.env[n] || '').trim(); if (!v) throw fail(`Set ${n} in .env.backup.`); return v; };
const KNOWN = ['public.categories', 'public.orders', 'public.product_variants', 'public.products', 'public.rate_limits', 'public.store_settings', 'public.order_activity']; // made by the shop or the portal; the portal's own are in the "portal" schema
T.main(async () => {
  T.loadEnvFile(); const step = T.args()._[0]; const from = T.direct(g('SOURCE_DATABASE_URL')); const to = T.direct(g('TARGET_DATABASE_URL')); if (T.same(from, to)) throw fail('SOURCE_DATABASE_URL and TARGET_DATABASE_URL are the same database.'); let bad = 0; const line = (ok, m) => { if (ok === false) bad++; console.log(`  ${ok === null ? 'note  ' : ok ? 'ok    ' : 'STOP  '} ${m}`); };
  console.log(`\n  from ${T.label(from)}\n  to   ${T.label(to)}\n`); const a = await T.snapshot(from); const b = await T.snapshot(to);
  if (step === 'before') {
    line(true, `current database: Postgres ${a.server}, ${T.summary(a)}`); for (const t of ['public.orders', 'public.products', 'public.product_variants', 'public.store_settings']) if (!a.tables[t]) line(false, `current database has no ${t} table: is this the right one?`);
    const o = Object.entries(a.orphans).filter((x) => x[1]); line(!o.length || null, o.length ? `existing broken relationships (they will be copied as they are): ${o.map((x) => `${x[0]}: ${x[1]}`).join('; ')}` : 'no broken relationships');
    const extra = Object.keys(a.tables).filter((t) => !t.startsWith('portal.') && !KNOWN.includes(t)); if (extra.length) line(null, `tables that neither app creates (they will be copied too): ${extra.join(', ')}`);
    line(T.major(b.server) >= T.major(a.server), `new database: Postgres ${b.server}${T.major(b.server) >= T.major(a.server) ? '' : ` is older than the current ${a.server}`}`); line(!Object.keys(b.tables).length, Object.keys(b.tables).length ? `new database already has ${Object.keys(b.tables).length} table(s): it must be empty` : 'new database is empty');
    const ext = a.extensions.filter((e) => e !== 'plpgsql'); line(true, ext.length ? `extensions to switch on in the new database: ${ext.join(', ')}` : 'no extra extensions needed'); try { line(true, `pg_dump ${T.pgTool('pg_dump', T.major(a.server)).version} is installed`); } catch (e) { line(false, e.message); }
  } else if (step === 'after') { const d = T.differences(a, b); if (!d.length) line(true, `complete: ${T.summary(b)}, all identical`); d.forEach((x) => line(false, x)); }
  else throw fail('Use “before” or “after”.');
  console.log(bad ? `\n  ${bad} problem(s). Don’t switch over yet.\n` : `\n  ${step === 'before' ? 'Ready to copy.' : 'The new database matches. Safe to switch over.'}\n`); return bad ? 1 : 0;
});
