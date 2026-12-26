'use strict';
/* One read-only report on whether an installation is set up properly. Run it before and after a handover.
     npm run handover:check                 settings only, if there is no database to look at
   For the live database, run it with that database's settings and APP_ENV=production. It never prints a secret. */
const T = require('./lib/tools'); const D = require('../server/pg'); const M = require('../server/migrate'); const { config } = T;
T.main(async () => {
  let bad = 0; const line = (k, m) => { if (k === 'STOP') bad++; console.log(`  ${k.padEnd(5)} ${m}`); }; const c = config.check(); console.log(`\n  Environment: ${c.env}\n`);
  c.errors.forEach((e) => line('STOP', e)); c.warnings.forEach((w) => line('note', w)); if (!c.errors.length) line('ok', 'required settings are present and well formed'); const m = config.mail(); line(m.host && m.user && m.pass ? 'ok' : 'note', m.host ? `email goes through ${m.host}:${m.port}` : 'email is off: password-reset links can only be made by the owner'); line('ok', `uploaded photos are kept in: ${config.storage().provider}`);
  const d = config.database(); if (!d.code) { const c2 = await T.connect(T.direct(d.url)); try {
    await c2.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'); const q = async (s) => (await c2.query(s)).rows; line('ok', `database answers: ${T.label(d.url)}`);
    if (!(await q("SELECT to_regclass('portal.admins') t"))[0].t) line('note', 'the portal hasn’t been started on this database yet'); else {
      const ad = await q('SELECT email, role, active, last_login FROM portal.admins ORDER BY role DESC, id'); const own = ad.filter((x) => x.role === 'owner' && x.active); line(own.length ? 'ok' : 'STOP', `active owners: ${own.length}${own.length > 1 ? ' (at the end of a handover this should be only the client)' : ''}`); for (const x of ad) line('', `  ${x.role}${x.active ? '' : ', turned off'}: ${config.maskEmail(x.email)}, ${x.last_login ? 'last signed in ' + new Date(Number(x.last_login)).toLocaleDateString() : 'never signed in'}`);
      const s = await M.status(); line(s.pending.length ? 'note' : 'ok', s.pending.length ? `database updates waiting: ${s.pending.map((x) => x.id + (x.destructive ? ' (needs approval)' : '')).join(', ')}` : 'database is up to date'); if (s.changed.length) line('STOP', `migrations edited after release: ${s.changed.join(', ')}`);
      const here = config.app().publicUrl; const at = await q("SELECT DISTINCT split_part(image,'/',3) h FROM products WHERE image ~ '^https?://' ORDER BY 1"); const other = at.map((x) => x.h).filter((h) => here && h !== new URL(here).host); if (other.length) line('note', `some product photos are saved with another web address (${other.join(', ')}): see STORAGE_MIGRATION.md`); else line('ok', 'no product photo points at an old web address'); }
  } finally { await c2.end(); await D.end(); } }
  T.loadEnvFile(); try { const B = require('./lib/backup'); const l = B.list(B.settings().dir); const age = l.length ? (Date.now() - l[0].at) / 3600000 : null; line(age !== null && age < 48 ? 'ok' : 'note', age === null ? 'no backups made with this tool on this computer' : `newest backup on this computer is ${age < 48 ? Math.round(age) + ' hours' : Math.round(age / 24) + ' days'} old`); } catch (e) { line('note', config.redact(e.message)); }
  console.log(bad ? `\n  ${bad} thing(s) to fix.\n` : '\n  No blocking problems.\n'); return bad ? 1 : 0;
});
