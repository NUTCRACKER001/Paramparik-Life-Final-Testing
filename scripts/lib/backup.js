'use strict';
/* Encrypted database backups: make, check, restore, and clear out old ones.
 *
 * A backup is two files: <name>.plbk, the encrypted dump, and <name>.json, a plain list of what is in it (table names, row
 * counts and checksums; no customer data and no passwords). If photos are kept in a bucket, a <name>.files folder holds an
 * encrypted copy of each. Encryption is AES-256-GCM with a key made from BACKUP_ENCRYPTION_KEY: a wrong key or a damaged file
 * is always noticed, and without the key the backup can't be opened by anyone, so keep the key somewhere separate and safe.
 */
const fs = require('fs'); const os = require('os'); const path = require('path'); const crypto = require('crypto'); const { pipeline } = require('stream/promises');
const T = require('./tools'); const { config, fail } = T;

const MAGIC = Buffer.from('PLBK1\n'); const HEAD = MAGIC.length + 16 + 12; const TAG = 16;
const NAME = /^paramparik-(\d{8}T\d{6}Z)-[a-f0-9]{6}$/; const FORMAT = 1;

/* ---------- settings ---------- */
function settings(env = process.env) {
  const g = (n) => String(env[n] || '').trim(); const num = (n, d, min) => { if (!g(n)) return d; const v = Number(g(n)); if (!Number.isFinite(v) || v < min) throw fail(`${n} must be a number, ${min} or more.`); return v; };
  const copy = config.storage(env, 'BACKUP_S3');
  return { url: g('BACKUP_DATABASE_URL') || g('DATABASE_URL_UNPOOLED') || g('DATABASE_URL'), dir: path.resolve(T.ROOT, g('BACKUP_DIR') || path.join(os.homedir(), 'Paramparik-Backups')),
    report: /^(1|true|yes|on)$/i.test(g('BACKUP_REPORT')), copyDir: g('BACKUP_COPY_DIR') ? path.resolve(T.ROOT, g('BACKUP_COPY_DIR')) : '', copyBucket: copy.bucket ? copy : null,
    keepDays: num('BACKUP_RETENTION_DAYS', 30, 1), keepMin: num('BACKUP_KEEP_MIN', 7, 1), hour: num('BACKUP_HOUR', 2, 0), minute: num('BACKUP_MINUTE', 30, 0) };
}
function passphrase(env = process.env) {
  let k = String(env.BACKUP_ENCRYPTION_KEY || ''); const f = String(env.BACKUP_ENCRYPTION_KEY_FILE || '').trim();
  if (!k && f) { try { k = fs.readFileSync(path.resolve(T.ROOT, f), 'utf8'); } catch (e) { throw fail('The file named in BACKUP_ENCRYPTION_KEY_FILE can’t be read.'); } }
  k = k.trim(); if (k.length < 24) throw fail(k ? 'BACKUP_ENCRYPTION_KEY is too short. Use at least 24 characters; make one with: openssl rand -base64 32' : 'BACKUP_ENCRYPTION_KEY isn’t set, so the backup couldn’t be encrypted. Make a key with: openssl rand -base64 32');
  return k;
}

/* ---------- encryption ---------- */
const keys = new Map();
function derive(pass, salt) { const id = crypto.createHash('sha256').update(salt).update(pass).digest('hex'); if (!keys.has(id)) keys.set(id, crypto.scryptSync(pass, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })); return keys.get(id); }
async function encrypt(input, file, pass, salt = crypto.randomBytes(16)) { // input: a stream; the file only gets its final name when it is complete
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', derive(pass, salt), iv); const head = Buffer.concat([MAGIC, salt, iv]); c.setAAD(head);
  const tmp = `${file}.part`; const out = fs.createWriteStream(tmp, { mode: 0o600, flags: 'wx' }); out.write(head);
  try { await pipeline(input, c, out, { end: false }); await new Promise((r, j) => { out.once('error', j); out.end(c.getAuthTag(), r); }); fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
async function decrypt(file, out, pass) { // writes to `out`, a path; it is removed again if the check at the end fails
  const size = fs.statSync(file).size; const fd = fs.openSync(file, 'r'); const head = Buffer.alloc(HEAD); const tag = Buffer.alloc(TAG);
  try { if (size < HEAD + TAG) throw fail('This isn’t a complete backup file.'); fs.readSync(fd, head, 0, HEAD, 0); fs.readSync(fd, tag, 0, TAG, size - TAG); } finally { fs.closeSync(fd); }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw fail('This isn’t a Paramparik backup file.');
  const d = crypto.createDecipheriv('aes-256-gcm', derive(pass, head.subarray(MAGIC.length, MAGIC.length + 16)), head.subarray(MAGIC.length + 16)); d.setAAD(head); d.setAuthTag(tag);
  try { await pipeline(size > HEAD + TAG ? fs.createReadStream(file, { start: HEAD, end: size - TAG - 1 }) : require('stream').Readable.from([]), d, fs.createWriteStream(out, { mode: 0o600 })); }
  catch (e) { fs.rmSync(out, { force: true }); throw fail('The backup couldn’t be opened: the encryption key is wrong or the file is damaged.'); }
}
async function sha256(file) { const h = crypto.createHash('sha256'); await pipeline(fs.createReadStream(file), h); return h.digest('hex'); }
const withTemp = async (fn) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'plbk-')); fs.chmodSync(d, 0o700); try { return await fn(d); } finally { fs.rmSync(d, { recursive: true, force: true }); } }; // opened copies never outlive the command

/* ---------- make ---------- */
async function create({ url, dir, pass, storage = config.storage(), log = () => {}, now = new Date() }) {
  if (!url) throw fail('No database address. Set BACKUP_DATABASE_URL.');
  url = T.direct(url); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `paramparik-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}-${crypto.randomBytes(3).toString('hex')}`; const file = path.join(dir, `${name}.plbk`); const salt = crypto.randomBytes(16);
  const c = await T.connect(url);
  try {
    // the dump and the row counts are taken from the same instant, so they always agree even while orders come in
    await c.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'); const snap = (await c.query('SELECT pg_export_snapshot() s')).rows[0].s;
    const print = await T.fingerprint(c); const tool = T.pgTool('pg_dump', T.major(print.server)); log(`copying ${T.label(url)}: ${T.summary(print)}`);
    let enc; await T.runTool(tool, ['--format=custom', '--no-owner', '--no-privileges', `--snapshot=${snap}`], T.pgEnv(url), { stdout: (s) => { enc = encrypt(s, file, pass, salt); enc.catch(() => {}); } }).catch(async (e) => { await (enc || Promise.resolve()).catch(() => {}); fs.rmSync(file, { force: true }); throw e; }); await enc;
    const files = []; // photos kept in a bucket aren't in the database, so each is copied too
    if (storage.provider === 's3') {
      const s = require('../../server/storage').bucket(storage); const fdir = path.join(dir, `${name}.files`); fs.mkdirSync(fdir, { mode: 0o700 });
      for (const o of await s.list()) { const f = await s.get(o.name); if (!f) throw fail(`The photo ${o.name} is listed in the bucket but can’t be read.`); await encrypt(require('stream').Readable.from([f.data]), path.join(fdir, `${o.name}.plbk`), pass, salt); files.push({ name: o.name, mime: f.mime, size: f.data.length, sha256: crypto.createHash('sha256').update(f.data).digest('hex') }); }
      log(`copied ${files.length} photo(s) from the bucket`);
    }
    const m = { format: FORMAT, name, createdAt: now.toISOString(), source: T.where(url), dumpTool: tool.version, bytes: fs.statSync(file).size, sha256: await sha256(file), storage: storage.provider, files, fingerprint: print };
    fs.writeFileSync(path.join(dir, `${name}.json.part`), JSON.stringify(m, null, 1), { mode: 0o600 }); fs.renameSync(path.join(dir, `${name}.json.part`), path.join(dir, `${name}.json`));
    return { file, manifest: m };
  } finally { await c.end(); }
}

/* ---------- check ---------- */
function manifestOf(file) { const j = file.replace(/\.plbk$/, '.json'); if (!/\.plbk$/.test(file) || !fs.existsSync(file)) throw fail('Backup file not found. Give the path of a .plbk file.'); let m; try { m = JSON.parse(fs.readFileSync(j, 'utf8')); } catch (e) { throw fail(`Its list of contents (${path.basename(j)}) is missing or damaged.`); } if (m.format !== FORMAT) throw fail('This backup was made by a different version of the tool.'); return m; }
async function verify({ file, pass }) { // unchanged since it was made, opens with the key, and lists every table it should
  const m = manifestOf(file); if (await sha256(file) !== m.sha256) throw fail('The backup file has changed since it was made. Don’t rely on it.');
  await withTemp(async (d) => {
    const dump = path.join(d, 'db.dump'); await decrypt(file, dump, pass);
    const toc = await T.runTool(T.pgTool('pg_restore', m.dumpTool), ['--list', dump], { PATH: process.env.PATH, LC_ALL: 'C' });
    const got = new Set([...toc.matchAll(/ TABLE DATA (\S+) (\S+) /g)].map((x) => `${x[1]}.${x[2]}`)); const miss = Object.keys(m.fingerprint.tables).filter((t) => !got.has(t)); if (miss.length) throw fail(`The backup is missing: ${miss.join(', ')}.`);
    for (const f of m.files) { const out = path.join(d, 'photo'); await decrypt(path.join(file.replace(/\.plbk$/, '.files'), `${f.name}.plbk`), out, pass); if (await sha256(out) !== f.sha256) throw fail(`The photo ${f.name} in this backup is damaged.`); }
  });
  return m;
}

/* ---------- restore: only ever into an empty, separate database ---------- */
async function restore({ file, pass, target, live = [], log = () => {} }) {
  const m = manifestOf(file); if (!target) throw fail('No target. Set RESTORE_DATABASE_URL to an empty database.');
  const w = T.where(target); if (w.host === m.source.host && w.db === m.source.db && w.port === m.source.port) throw fail('The target is the same database the backup came from. Restore into a separate, empty database.');
  for (const u of live.filter(Boolean)) if (T.same(u, target)) throw fail('The target is the database this portal is set to use. Restore into a separate, empty database.');
  target = T.direct(target); const c = await T.connect(target);
  try { const n = (await c.query("SELECT count(*)::int n FROM pg_class k JOIN pg_namespace s ON s.oid=k.relnamespace WHERE k.relkind IN ('r','p','v','m','S') AND s.nspname NOT IN ('pg_catalog','information_schema') AND s.nspname NOT LIKE 'pg\\_%'")).rows[0].n; if (n) throw fail(`The target already has ${n} table(s) or counters in it. Nothing was changed. Use an empty database.`); } finally { await c.end(); }
  await withTemp(async (d) => {
    const dump = path.join(d, 'db.dump'); await decrypt(file, dump, pass); log(`restoring into ${T.label(target)}`);
    await T.runTool(T.pgTool('pg_restore', m.dumpTool), ['--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction', '--dbname', w.db, dump], T.pgEnv(target));
  });
  const got = await T.snapshot(target); return { manifest: m, differences: T.differences(m.fingerprint, got), fingerprint: got };
}
async function restoreFiles({ file, pass, storage, log = () => {} }) { // photos go back into a bucket; ones already there are left alone
  const m = manifestOf(file); const s = require('../../server/storage').bucket(storage); const have = new Set((await s.list()).map((o) => o.name)); let n = 0;
  await withTemp(async (d) => { for (const f of m.files) { if (have.has(f.name)) continue; const out = path.join(d, 'photo'); await decrypt(path.join(file.replace(/\.plbk$/, '.files'), `${f.name}.plbk`), out, pass); await s.put(f.name, f.mime, fs.readFileSync(out)); n++; } }); log(`photos restored: ${n}, already there: ${m.files.length - n}`); return n;
}

/* ---------- list, clear out, copy elsewhere ---------- */
function list(dir) { if (!fs.existsSync(dir)) return []; return fs.readdirSync(dir).filter((f) => f.endsWith('.json') && NAME.test(f.slice(0, -5)) && fs.existsSync(path.join(dir, f.replace(/json$/, 'plbk')))).map((f) => { const m = manifestOf(path.join(dir, f.replace(/json$/, 'plbk'))); return { name: m.name, file: path.join(dir, `${m.name}.plbk`), at: Date.parse(m.createdAt), bytes: m.bytes, rows: Object.values(m.fingerprint.tables).reduce((s, t) => s + t.rows, 0), source: m.source }; }).sort((a, b) => b.at - a.at); }
function prune(dir, { keepDays, keepMin, now = Date.now() }) { // only this tool's own files, only past the limit, and never fewer than keepMin
  const old = list(dir).slice(keepMin).filter((b) => now - b.at > keepDays * 86400000);
  for (const b of old) { fs.rmSync(b.file); fs.rmSync(b.file.replace(/plbk$/, 'json')); fs.rmSync(b.file.replace(/plbk$/, 'files'), { recursive: true, force: true }); } return old.map((b) => b.name);
}
const parts = (file) => { const d = path.dirname(file); const n = path.basename(file, '.plbk'); const fd = path.join(d, `${n}.files`); return [`${n}.plbk`, ...(fs.existsSync(fd) ? fs.readdirSync(fd).map((f) => `${n}.files/${f}`) : []), `${n}.json`]; }; // the list of contents goes last: its presence means the copy is complete
async function copyToDir(file, to) { fs.mkdirSync(to, { recursive: true, mode: 0o700 }); for (const p of parts(file)) { const dst = path.join(to, p); fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 }); fs.copyFileSync(path.join(path.dirname(file), p), `${dst}.part`); fs.renameSync(`${dst}.part`, dst); } const f = path.join(to, path.basename(file)); if (await sha256(f) !== manifestOf(f).sha256) throw fail('The second copy doesn’t match the first.'); return f; }
async function copyToBucket(file, storage) { const s = require('../../server/storage').bucket(storage, 'database-backups/'); for (const p of parts(file)) await s.put(p, p.endsWith('.json') ? 'application/json' : 'application/octet-stream', fs.readFileSync(path.join(path.dirname(file), p))); const back = await s.get(path.basename(file)); if (!back || crypto.createHash('sha256').update(back.data).digest('hex') !== manifestOf(file).sha256) throw fail('The copy in the bucket doesn’t match.'); }

// Tells the portal about a backup (its screen warns when they stop). Writes one small row; the backup itself is already safe if this fails.
async function report(url, m, { copies, restored } = {}) {
  const c = await T.connect(T.direct(url), false);
  try {
    if (!(await c.query("SELECT to_regclass('portal.backup_runs') t")).rows[0].t) return false; const rows = Object.values(m.fingerprint.tables).reduce((s, t) => s + t.rows, 0); const now = Date.now();
    await c.query('INSERT INTO portal.backup_runs(name, at, bytes, rows, tables, copies, verified_at, restored_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (name) DO UPDATE SET verified_at=EXCLUDED.verified_at, copies=GREATEST(portal.backup_runs.copies, EXCLUDED.copies), restored_at=COALESCE(EXCLUDED.restored_at, portal.backup_runs.restored_at)', [m.name, Date.parse(m.createdAt), m.bytes, rows, Object.keys(m.fingerprint.tables).length, copies || 1, now, restored ? now : null]); return true;
  } finally { await c.end(); }
}
module.exports = { settings, passphrase, report, create, verify, restore, restoreFiles, list, prune, copyToDir, copyToBucket, manifestOf, encrypt, decrypt };
