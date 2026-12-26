'use strict';
/* Encrypted backups. Settings come from .env.backup (see .env.example); nothing here changes the database it copies.
     npm run backup                       make a backup, check it, copy it elsewhere if set up, clear out old ones
     npm run backup -- list               what backups there are
     npm run backup -- verify [file]      check a backup (the newest one if no file is given)
     npm run backup -- test-restore [file]  restore into a throwaway database on this computer, compare, and remove it (do this monthly)
     npm run backup -- restore <file>     restore into RESTORE_DATABASE_URL, which must be empty
     npm run backup -- restore-photos <file>  put bucket photos from a backup into the bucket set in STORAGE_*
     npm run backup -- schedule           print the daily job for this computer (it doesn't install it) */
const path = require('path'); const os = require('os'); const crypto = require('crypto'); const { Client } = require('pg');
const T = require('./lib/tools'); const B = require('./lib/backup'); const { fail, config } = T;
const mb = (n) => `${(n / 1048576).toFixed(2)} MB`; const say = (m) => console.log(`  ${m}`); const when = (t) => new Date(t).toLocaleString();
const pick = (s, given) => { if (given) return path.resolve(given); const l = B.list(s.dir); if (!l.length) throw fail(`There are no backups in ${s.dir} yet.`); return l[0].file; };

async function tell(s, m, o) { if (!s.report) return; try { say((await B.report(s.url, m, o)) ? 'recorded in the portal' : 'note: the portal on this database is older and can’t record backups'); } catch (e) { say(`note: the backup is fine, but it couldn’t be recorded in the portal (${config.redact(e.message)})`); } }
const COMMANDS = {
  async run(s) {
    const pass = B.passphrase(); const { file, manifest } = await B.create({ url: s.url, dir: s.dir, pass, log: say });
    await B.verify({ file, pass }); say(`saved and checked: ${file} (${mb(manifest.bytes)}, encrypted)`);
    if (s.copyDir) { await B.copyToDir(file, s.copyDir); say(`second copy: ${s.copyDir}`); }
    if (s.copyBucket) { await B.copyToBucket(file, s.copyBucket); say(`copy in the bucket “${s.copyBucket.bucket}”`); }
    if (!s.copyDir && !s.copyBucket) say('note: this is the only copy. Set BACKUP_COPY_DIR or BACKUP_S3_* to keep another one somewhere else.');
    await tell(s, manifest, { copies: 1 + !!s.copyDir + !!s.copyBucket });
    for (const d of [s.dir, s.copyDir].filter(Boolean)) { const gone = B.prune(d, s); if (gone.length) say(`removed ${gone.length} backup(s) older than ${s.keepDays} days from ${d}`); }
  },
  async list(s) { const l = B.list(s.dir); if (!l.length) return say(`No backups in ${s.dir} yet.`); for (const b of l) say(`${when(b.at)}   ${mb(b.bytes).padStart(9)}   ${b.rows} rows   ${b.source.db} @ ${b.source.host}   ${b.file}`); },
  async verify(s, a) { const file = pick(s, a._[1]); const m = await B.verify({ file, pass: B.passphrase() }); say(`GOOD: ${path.basename(file)}, made ${when(m.createdAt)}: ${T.summary(m.fingerprint)}${m.files.length ? `, ${m.files.length} photos` : ''}`); },
  async 'test-restore'(s, a) {
    const base = String(process.env.TEST_PG_URL || '').trim(); if (!base) throw fail('Set TEST_PG_URL to a Postgres server on this computer (any database on it).'); if (!config.isLocalHost(config.dbHost(base))) throw fail('TEST_PG_URL must be a server on this computer.');
    const file = pick(s, a._[1]); const pass = B.passphrase(); const name = `plbk_test_${crypto.randomBytes(5).toString('hex')}`; const u = new URL(base); u.pathname = `/${name}`;
    const admin = new Client({ connectionString: base }); await admin.connect();
    try { await admin.query(`CREATE DATABASE ${name}`); const r = await B.restore({ file, pass, target: u.toString(), live: [s.url], log: say }); if (r.differences.length) { r.differences.forEach((d) => say(`- ${d}`)); throw fail('The restored copy doesn’t match the backup’s list of contents.'); } say(`PASSED: ${path.basename(file)} restores completely: ${T.summary(r.fingerprint)}`); await tell(s, r.manifest, { restored: true }); }
    finally { await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); await admin.end(); }
  },
  async restore(s, a) {
    const target = String(process.env.RESTORE_DATABASE_URL || '').trim(); if (!a._[1]) throw fail('Say which backup: npm run backup -- restore <file>'); if (!target) throw fail('Set RESTORE_DATABASE_URL to the new, empty database.');
    const to = T.label(target); if (!config.isLocalHost(config.dbHost(target)) && a.into !== to) throw fail(`This would restore into ${to}. If that is right, run it again with: --into "${to}"`);
    const r = await B.restore({ file: path.resolve(a._[1]), pass: B.passphrase(), target, live: [s.url, process.env.DATABASE_URL], log: say });
    if (r.differences.length) { r.differences.forEach((d) => say(`- ${d}`)); throw fail('Restored, but it doesn’t match the backup. Don’t switch to it.'); } say(`RESTORED and compared: ${T.summary(r.fingerprint)}`); if (r.manifest.files.length) say('This backup also holds bucket photos: npm run backup -- restore-photos <file>');
  },
  async 'restore-photos'(s, a) { if (!a._[1]) throw fail('Say which backup.'); const st = config.storage(); if (st.provider !== 's3') throw fail('Set STORAGE_PROVIDER=s3 and the STORAGE_* settings of the bucket to fill.'); await B.restoreFiles({ file: path.resolve(a._[1]), pass: B.passphrase(), storage: st, log: say }); },
  async schedule(s) {
    const x = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); const script = path.join(T.ROOT, 'scripts', 'backup.js'); const log = path.join(s.dir, 'backup.log');
    if (s.hour > 23 || s.minute > 59) throw fail('BACKUP_HOUR must be 0–23 and BACKUP_MINUTE 0–59.');
    if (process.platform === 'darwin') console.log(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>life.paramparik.backup</string>
  <key>ProgramArguments</key><array><string>${x(process.execPath)}</string><string>${x(script)}</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>${s.hour}</integer><key>Minute</key><integer>${s.minute}</integer></dict>
  <key>StandardOutPath</key><string>${x(log)}</string><key>StandardErrorPath</key><string>${x(log)}</string>
</dict></plist>`);
    else console.log(`${s.minute} ${s.hour} * * * "${process.execPath}" "${script}" >> "${log}" 2>&1`);
    console.error('\nNothing was installed. How to turn this on is in docs/handover/DATABASE_BACKUP_RESTORE.md.');
  }
};
T.main(async () => { T.loadEnvFile(); const a = T.args(); const c = a._[0] || 'run'; if (!COMMANDS[c]) throw fail(`Unknown command “${c}”. Use: ${Object.keys(COMMANDS).join(', ')}.`); await COMMANDS[c](B.settings(), a); });
