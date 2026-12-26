'use strict';
/* Shared by the maintenance scripts: loading a private settings file, the database fingerprint, and running pg_dump / pg_restore. */
const fs = require('fs'); const path = require('path'); const { spawn, spawnSync } = require('child_process');
const { Client } = require('pg');
const config = require('../../server/config');
const ROOT = path.join(__dirname, '..', '..');

// Backup and transfer settings live in their own private file, so the portal itself never loads them. Real environment variables win.
function loadEnvFile(name = process.env.BACKUP_ENV_FILE || '.env.backup') {
  const f = path.resolve(ROOT, name); if (!fs.existsSync(f)) return false;
  if ((fs.statSync(f).mode & 0o077) && process.platform !== 'win32') console.warn(`[note] ${path.basename(f)} can be read by other users of this computer. Run: chmod 600 "${f}"`);
  process.loadEnvFile(f); return true;
}
const fail = (m) => { const e = new Error(m); e.plain = true; return e; };
function main(fn) { // prints a clear message without secrets, and exits non-zero on any problem
  Promise.resolve().then(fn).then((code) => { process.exitCode = code || 0; }).catch((e) => { console.error(`\nSTOPPED: ${config.redact(e.plain ? e.message : e.message || e)}\n`); process.exitCode = 1; });
}
const args = (argv = process.argv.slice(2)) => { const o = { _: [] }; for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const n = argv[i + 1]; if (n !== undefined && !n.startsWith('--')) { o[a.slice(2)] = n; i++; } else o[a.slice(2)] = true; } else o._.push(a); } return o; };

/* ---------- addresses ---------- */
function where(url) { // what a database address points at, without the user or password
  let u; try { u = new URL(url); } catch (e) { throw fail('That database address isn’t valid. It must start with postgresql://.'); }
  if (!/^postgres(ql)?:$/.test(u.protocol)) throw fail('That database address isn’t valid. It must start with postgresql://.');
  return { host: config.plainHost(config.dbHost(url)) || 'localhost', port: u.port || u.searchParams.get('port') || '5432', db: decodeURIComponent(u.pathname.slice(1)) };
}
const label = (url) => { const w = where(url); return `${w.db} @ ${w.host}`; };
const same = (a, b) => { const x = where(a); const y = where(b); return x.host === y.host && x.port === y.port && x.db === y.db; };
const direct = (url) => { const u = new URL(url); if (/\.neon\.tech$/.test(u.hostname)) u.hostname = config.plainHost(u.hostname); return u.toString(); }; // dumps need Neon's direct address, not the pooled one
async function connect(url, readOnly = true) {
  const c = new Client({ connectionString: url, connectionTimeoutMillis: 20000, application_name: 'paramparik-maintenance' }); await c.connect();
  if (readOnly) await c.query('SET default_transaction_read_only = on');
  return c;
}
// Everything pg_dump needs goes through its environment, so the password never shows in the process list.
function pgEnv(url) {
  const u = new URL(url); const q = u.searchParams; const host = decodeURIComponent(u.hostname) || q.get('host') || 'localhost'; const socket = (q.get('host') || '').startsWith('/') ? q.get('host') : '';
  const local = config.isLocalHost(socket || host);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, LC_ALL: 'C', PGHOST: socket || host, PGPORT: u.port || '5432', PGDATABASE: decodeURIComponent(u.pathname.slice(1)), PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGAPPNAME: 'paramparik-maintenance', PGCONNECT_TIMEOUT: '20' };
  if (!local) { env.PGSSLMODE = 'verify-full'; env.PGSSLROOTCERT = 'system'; } // always encrypted, and only to the real server
  return env;
}

/* ---------- pg_dump / pg_restore ---------- */
const major = (v) => Number(String(v).match(/(\d+)/)[1]);
// The dump tools must be at least as new as the database server. Looks in BACKUP_PG_BIN, the PATH and the usual install folders.
function pgTool(name, min = 0) {
  const dirs = process.env.BACKUP_PG_BIN ? [process.env.BACKUP_PG_BIN] : [...String(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/opt/libpq/bin', '/usr/local/opt/libpq/bin', ...[19, 18, 17, 16].flatMap((v) => [`/opt/homebrew/opt/postgresql@${v}/bin`, `/usr/local/opt/postgresql@${v}/bin`, `/usr/lib/postgresql/${v}/bin`, `C:\\Program Files\\PostgreSQL\\${v}\\bin`])];
  let best = null;
  for (const d of dirs) for (const x of [name, `${name}.exe`]) {
    const p = path.join(d, x); if (!d || !fs.existsSync(p)) continue;
    const r = spawnSync(p, ['--version'], { encoding: 'utf8' }); if (r.status !== 0) continue;
    const v = major(r.stdout.split(/\s+/).find((w) => /^\d/.test(w)) || '0'); if (v >= min && (!best || v > best.version)) best = { path: p, version: v };
  }
  if (!best) throw fail(`${name} version ${min || 'any'} or newer isn’t installed. On a Mac: brew install libpq. Or set BACKUP_PG_BIN to the folder it is in.`);
  return best;
}
function runTool(tool, argv, env, { stdin, stdout } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(tool.path, argv, { env, stdio: [stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'] }); let err = ''; let out = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); }); p.on('error', reject);
    if (stdout) stdout(p.stdout); else p.stdout.on('data', (d) => { out += d; });
    if (stdin) { stdin.on('error', reject); p.stdin.on('error', () => {}); stdin.pipe(p.stdin); }
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(fail(`${path.basename(tool.path)} failed: ${config.redact(err.trim().split('\n').slice(-6).join(' '), { ...process.env, X_PASS: env.PGPASSWORD })}`))));
  });
}

/* ---------- fingerprint: what is in a database, precise enough to prove a copy is complete ---------- */
const USER = "NOT IN ('pg_catalog','information_schema') AND %s NOT LIKE 'pg\\_%%'"; const notSystem = (c) => USER.replace(/%s/g, c).replace(/%%/g, '%');
const qi = (s) => '"' + String(s).replace(/"/g, '""') + '"';
async function fingerprint(c) { // c: a client; run inside one REPEATABLE READ transaction for a consistent picture
  const q = async (s, p) => (await c.query(s, p)).rows;
  const f = { server: (await q('SHOW server_version'))[0].server_version, tables: {}, columns: {}, indexes: {}, constraints: {}, sequences: {}, orphans: {}, extensions: [], other: {} };
  for (const t of await q(`SELECT n.nspname s, k.relname t FROM pg_class k JOIN pg_namespace n ON n.oid=k.relnamespace WHERE k.relkind IN ('r','p') AND n.nspname ${notSystem('n.nspname')} ORDER BY 1,2`)) {
    const cols = (await q("SELECT column_name c, data_type d, is_nullable n, coalesce(column_default,'') e FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position", [t.s, t.t]));
    // rows are compared by content (order doesn't matter); columns are named so two databases are compared field by field
    const r = (await q(`SELECT count(*)::int n, coalesce(md5(string_agg(h,'' ORDER BY h)),'-') h FROM (SELECT md5(row(${cols.map((x) => qi(x.c)).join(',')})::text) h FROM ${qi(t.s)}.${qi(t.t)}) x`))[0];
    f.tables[`${t.s}.${t.t}`] = { rows: r.n, data: r.h }; f.columns[`${t.s}.${t.t}`] = cols.map((x) => `${x.c} ${x.d}${x.n === 'NO' ? ' not null' : ''}${x.e ? ' default ' + x.e : ''}`);
  }
  for (const i of await q(`SELECT schemaname||'.'||indexname k, indexdef d FROM pg_indexes WHERE schemaname ${notSystem('schemaname')} ORDER BY 1`)) f.indexes[i.k] = i.d;
  // contype 'n' (not-null) is left out: only newer servers list it here, and nullability is already compared per column
  for (const k of await q(`SELECT n.nspname||'.'||r.relname||'.'||c.conname k, pg_get_constraintdef(c.oid) d FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE c.contype<>'n' AND n.nspname ${notSystem('n.nspname')} ORDER BY 1`)) f.constraints[k.k] = k.d;
  for (const s of await q(`SELECT schemaname||'.'||sequencename k, coalesce(last_value,0)::text v FROM pg_sequences WHERE schemaname ${notSystem('schemaname')} ORDER BY 1`)) f.sequences[s.k] = s.v;
  // relationships: rows that point at a parent that isn't there
  for (const k of await q(`SELECT c.conname n, c.conrelid::regclass::text a, c.confrelid::regclass::text b, (SELECT array_agg(att.attname::text ORDER BY o) FROM unnest(c.conkey) WITH ORDINALITY u(x,o) JOIN pg_attribute att ON att.attrelid=c.conrelid AND att.attnum=u.x) ac, (SELECT array_agg(att.attname::text ORDER BY o) FROM unnest(c.confkey) WITH ORDINALITY u(x,o) JOIN pg_attribute att ON att.attrelid=c.confrelid AND att.attnum=u.x) bc FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE c.contype='f' AND n.nspname ${notSystem('n.nspname')}`))
    f.orphans[`${k.a}.${k.n}`] = (await q(`SELECT count(*)::int n FROM ${k.a} a WHERE ${k.ac.map((x) => `a.${qi(x)} IS NOT NULL`).join(' AND ')} AND NOT EXISTS (SELECT 1 FROM ${k.b} b WHERE ${k.ac.map((x, i) => `b.${qi(k.bc[i])}=a.${qi(x)}`).join(' AND ')})`))[0].n;
  // links the shop keeps in columns without a formal constraint
  const has = (t, col) => f.columns[t] && f.columns[t].some((x) => x.startsWith(col + ' '));
  if (has('public.order_activity', 'order_id') && has('public.orders', 'order_id')) f.orphans['order_activity → orders (by order number)'] = (await q('SELECT count(*)::int n FROM public.order_activity a WHERE NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.order_id=a.order_id)'))[0].n;
  f.extensions = (await q('SELECT extname FROM pg_extension ORDER BY 1')).map((x) => x.extname);
  f.other = (await q(`SELECT (SELECT count(*)::int FROM pg_views WHERE schemaname ${notSystem('schemaname')}) views, (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname ${notSystem('n.nspname')}) functions, (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal) triggers`))[0];
  return f;
}
async function snapshot(url) { const c = await connect(url); try { await c.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'); return await fingerprint(c); } finally { await c.end(); } }
// Every way two databases differ. An empty list means the copy is complete.
function differences(a, b) {
  const out = []; const names = (x, y) => [...new Set([...Object.keys(x || {}), ...Object.keys(y || {})])].sort();
  for (const t of names(a.tables, b.tables)) {
    const x = a.tables[t]; const y = b.tables[t];
    if (!y) out.push(`table ${t}: missing from the copy`); else if (!x) out.push(`table ${t}: only in the copy`);
    else if (x.rows !== y.rows) out.push(`table ${t}: ${x.rows} rows, but ${y.rows} in the copy`); else if (x.data !== y.data) out.push(`table ${t}: same number of rows, but some contents differ`);
    if (x && y && JSON.stringify(a.columns[t]) !== JSON.stringify(b.columns[t])) out.push(`table ${t}: columns differ`);
  }
  for (const [k, word] of [['indexes', 'index'], ['constraints', 'constraint'], ['sequences', 'counter']]) for (const n of names(a[k], b[k])) if (a[k][n] !== b[k][n]) out.push(`${word} ${n}: ${b[k][n] === undefined ? 'missing from the copy' : a[k][n] === undefined ? 'only in the copy' : 'differs'}`);
  for (const [n, v] of Object.entries(b.orphans || {})) if (v > ((a.orphans || {})[n] || 0)) out.push(`relationship ${n}: ${v} row(s) in the copy point at something missing`);
  for (const k of ['views', 'functions', 'triggers']) if ((a.other || {})[k] !== (b.other || {})[k]) out.push(`${k}: ${(a.other || {})[k]} vs ${(b.other || {})[k]}`);
  return out;
}
const summary = (f) => `${Object.keys(f.tables).length} tables, ${Object.values(f.tables).reduce((s, t) => s + t.rows, 0)} rows, ${Object.keys(f.indexes).length} indexes, ${Object.keys(f.constraints).length} constraints`;

module.exports = { ROOT, config, loadEnvFile, fail, main, args, where, label, same, direct, connect, pgEnv, pgTool, runTool, major, fingerprint, snapshot, differences, summary, qi };
