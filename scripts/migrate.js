'use strict';
/* Database updates.
     npm run migrate                      show what is applied and what is waiting (changes nothing)
     npm run migrate -- --apply           apply waiting updates that only add things
     npm run migrate -- --apply --allow-destructive --backup <file>   also apply ones that can remove or rewrite data */
const T = require('./lib/tools'); const D = require('../server/pg'); const M = require('../server/migrate'); const { config, fail } = T;
T.main(async () => {
  const a = T.args(); const d = config.database(); if (d.code) throw fail(config.DB_MESSAGES[d.code]);
  try {
    const s = await M.status(); console.log(`\n  ${config.envName()} database: ${T.label(d.url)}`);
    for (const m of s.applied) console.log(`  applied   ${m.id}  (${new Date(Number(m.applied_at)).toLocaleString()})`); for (const m of s.pending) console.log(`  waiting   ${m.id}${m.destructive ? '  — can remove or rewrite data: needs approval and a backup' : ''}`);
    for (const id of s.changed) console.log(`  PROBLEM   ${id} was edited after it was applied`); for (const id of s.unknown) console.log(`  note      ${id} was applied by a newer version of the portal`);
    if (!s.pending.length) { console.log('  Up to date.'); return s.changed.length ? 1 : 0; } if (!a.apply) return 0;
    const shop = await D.one("SELECT to_regclass('public.orders') o, to_regclass('public.products') p"); if (!shop.o || !shop.p) throw fail('This isn’t the shop’s database (no orders or products table). Nothing was changed.');
    let allowDestructive = false;
    if (s.pending.some((m) => m.destructive)) {
      if (!a['allow-destructive'] || !a.backup || a.backup === true) throw fail('A waiting update can remove or rewrite data. Make a backup first, then add: --allow-destructive --backup <backup file>');
      T.loadEnvFile(); const B = require('./lib/backup'); const m = await B.verify({ file: require('path').resolve(a.backup), pass: B.passphrase() }); const w = T.where(d.url); // the backup must open, be of this database, and be recent
      if (m.source.host !== w.host || m.source.db !== w.db || m.source.port !== w.port) throw fail('That backup is of a different database.'); if (Date.now() - Date.parse(m.createdAt) > 24 * 3600000) throw fail('That backup is more than a day old. Make a new one first.'); allowDestructive = true;
    }
    const done = await M.apply(M.LIST, { allowDestructive, log: (l) => console.log(`  ${l}`) }); console.log(`  Done: ${done.length} applied.`);
  } finally { await D.end(); }
});
