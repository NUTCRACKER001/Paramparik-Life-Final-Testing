'use strict';
/* Settings: which environment this is, what stops the portal, and that no message ever contains a value. */
const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
const C = require('../server/config');
const REMOTE = 'postgresql://someone:s3cret-pass@ep-example-pooler.region.aws.neon.tech/shop?sslmode=require'; const LOCAL = 'postgresql://me@localhost:5432/dev';
const LIVE = { VERCEL: '1', VERCEL_ENV: 'production', DATABASE_URL: REMOTE, PUBLIC_URL: 'https://admin.example', SHOP_URL: 'https://shop.example', SETUP_KEY: 'a-long-enough-setup-key' };

test('environment: Vercel decides on Vercel; elsewhere it is development unless told otherwise', () => {
  const e = (x) => C.envName(x);
  assert.equal(e({}), 'development'); assert.equal(e({ APP_ENV: 'production' }), 'production'); assert.equal(e({ APP_ENV: 'Staging' }), 'staging'); assert.equal(e({ NODE_ENV: 'production' }), 'production'); assert.equal(e({ NODE_ENV: 'test' }), 'test');
  assert.equal(e({ VERCEL: '1', VERCEL_ENV: 'production' }), 'production'); assert.equal(e({ VERCEL: '1', VERCEL_ENV: 'preview', APP_ENV: 'production' }), 'staging', 'a preview can’t call itself production'); assert.equal(e({ VERCEL: '1' }), 'staging');
});
test('only production connects to a remote database, unless that exact one is allowed', () => {
  const code = (x) => C.database(x).code;
  assert.equal(code({ DATABASE_URL: REMOTE }), 'DB_BLOCKED'); assert.equal(code({ DATABASE_URL: REMOTE, VERCEL: '1', VERCEL_ENV: 'preview' }), 'DB_BLOCKED'); assert.equal(C.database({ DATABASE_URL: REMOTE }).url, '', 'the address isn’t handed out when blocked');
  assert.equal(code({ DATABASE_URL: REMOTE, ALLOW_REMOTE_DATABASE: '1' }), 'DB_BLOCKED', 'a plain “yes” isn’t enough'); assert.equal(code({ DATABASE_URL: REMOTE, ALLOW_REMOTE_DATABASE: 'ep-other.region.aws.neon.tech' }), 'DB_BLOCKED');
  assert.equal(code({ DATABASE_URL: REMOTE, ALLOW_REMOTE_DATABASE: 'ep-example.region.aws.neon.tech' }), null, 'pooled and direct names are the same database');
  assert.equal(code(LIVE), null); assert.equal(code({ APP_ENV: 'production', DATABASE_URL: REMOTE }), null);
  for (const u of [LOCAL, 'postgresql://me@127.0.0.1/dev', 'postgresql://me@localhost:5544/dev?host=/tmp/pg', 'postgresql:///dev?host=/tmp/pg']) assert.equal(code({ DATABASE_URL: u }), null, u);
  assert.equal(code({}), 'NO_DB'); assert.equal(code({ POSTGRES_URL: LOCAL }), null);
});
test('a pasted command, quotes or NAME= in DATABASE_URL gets its own clear message', () => {
  for (const v of [`psql '${REMOTE}'`, `DATABASE_URL=${REMOTE}`, `"${REMOTE}"`, 'hello']) { const r = C.check({ ...LIVE, DATABASE_URL: v }); assert.equal(C.database({ ...LIVE, DATABASE_URL: v }).code, 'BAD_DB'); assert.match(r.errors.join(), /isn’t a connection string/); }
});
test('startup check: a complete setup is clean; gaps are named', () => {
  assert.deepEqual(C.check(LIVE), { env: 'production', errors: [], warnings: [] }); assert.deepEqual(C.check({ DATABASE_URL: LOCAL }), { env: 'development', errors: [], warnings: [] });
  const w = (x) => C.check({ ...LIVE, ...x }).warnings.join('\n'); const e = (x) => C.check({ ...LIVE, ...x }).errors.join('\n');
  assert.match(w({ SHOP_URL: '' }), /SHOP_URL isn’t set/); assert.match(w({ PUBLIC_URL: 'http://admin.example' }), /https/); assert.match(e({ PUBLIC_URL: 'admin.example' }), /full web address/); assert.match(w({ SMTP_HOST: 'smtp.example', SMTP_USER: 'me' }), /SMTP_PASS missing/); assert.match(w({ SMTP_USER: 'me' }), /SMTP_HOST isn’t set/);
  assert.match(e({ STORAGE_PROVIDER: 's3', STORAGE_BUCKET: 'b' }), /STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY are missing/); assert.match(e({ STORAGE_PROVIDER: 'ftp' }), /database” or “s3/); assert.match(e({ DATABASE_URL: LOCAL }), /same computer/); assert.match(e({ APP_ENV: 'live' }), /APP_ENV must be one of/); assert.match(w({ SETUP_KEY: 'short' }), /SETUP_KEY is short/);
});
test('no message contains a setting’s value', () => {
  const secret = 'VERYSECRETVALUE'; const env = { VERCEL: '1', VERCEL_ENV: 'production', APP_ENV: secret, DATABASE_URL: `psql ${secret}`, PUBLIC_URL: secret, SHOP_URL: secret, SETUP_KEY: secret, SMTP_HOST: secret, SMTP_PASS: secret, SMTP_PORT: secret, STORAGE_PROVIDER: secret, BUSINESS_WHATSAPP_NUMBER: secret };
  const r = C.check(env); assert.ok(r.errors.length >= 4); assert.doesNotMatch(JSON.stringify(r), new RegExp(secret));
  assert.equal(C.redact(`failed for ${REMOTE} with my-password-1 at /reset?token=abc123`, { SMTP_PASS: 'my-password-1' }), 'failed for postgresql://… with … at /reset?token=…'); assert.equal(C.maskEmail('someone@example.com'), 's…@example.com');
});
test('email and storage names: SMTP_FROM wins over MAIL_FROM; STORAGE_* wins over AWS_*', () => {
  const b = { SMTP_HOST: 'h', SMTP_USER: 'u@x.y', MAIL_FROM: 'Old <o@x.y>' }; assert.equal(C.mail(b).from, 'Old <o@x.y>'); assert.equal(C.mail({ ...b, SMTP_FROM: 'New <n@x.y>' }).from, 'New <n@x.y>'); assert.equal(C.mail({ SMTP_USER: 'u@x.y' }).from, 'u@x.y');
  assert.equal(C.mail(b).port, 587); assert.equal(C.mail(b).secure, false); assert.equal(C.mail({ SMTP_PORT: '465' }).secure, true); assert.equal(C.mail({ SMTP_SECURE: 'false' }).secure, false);
  const aws = { AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b', AWS_ENDPOINT_URL_S3: 'https://e', AWS_REGION: 'r' }; assert.equal(C.storage(aws).provider, 'database'); assert.equal(C.storage(aws).accessKeyId, 'a'); assert.equal(C.storage({ ...aws, STORAGE_ACCESS_KEY_ID: 'c', STORAGE_SECRET_ACCESS_KEY: 'd' }).secretAccessKey, 'd');
  assert.equal(C.storage({ ...aws, VERCEL: '1' }).accessKeyId, '', 'on Vercel the host’s own AWS_* values are never used'); assert.equal(C.storage({ ...aws, VERCEL: '1' }).region, 'auto');
});
test('every setting the code reads is described in .env.example, which holds no real values; only config.js reads settings', () => {
  const root = path.join(__dirname, '..'); const ex = fs.readFileSync(path.join(root, '.env.example'), 'utf8'); const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const files = ['server', 'server/routes', 'scripts', 'scripts/lib'].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`)); const names = new Set(['STORAGE_PROVIDER', 'STORAGE_BUCKET', 'STORAGE_ENDPOINT', 'STORAGE_REGION', 'STORAGE_ACCESS_KEY_ID', 'STORAGE_SECRET_ACCESS_KEY', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ENDPOINT', 'BACKUP_S3_REGION', 'BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_SECRET_ACCESS_KEY']);
  for (const f of files) { const s = read(f); for (const m of s.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) names.add(m[1]); for (const m of s.matchAll(/(?:str\(env, |\bg\(|num\()((?:'[A-Z][A-Z0-9_]+'(?:, )?)+)/g)) for (const x of m[1].matchAll(/'([A-Z0-9_]+)'/g)) names.add(x[1]); }
  const auto = new Set(['PATH', 'VERCEL', 'VERCEL_GIT_COMMIT_SHA', 'VERCEL_GIT_COMMIT_REF', 'VERCEL_REGION', 'VERCEL_ENV', 'NODE_ENV', 'HOME', 'DATABASE_URL_UNPOOLED', 'POSTGRES_URL', 'MAIL_FROM', 'AWS_ENDPOINT_URL_S3', 'AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']); // set by the host, or older names still accepted
  assert.ok(names.size > 30, String(names.size)); assert.deepEqual([...names].filter((n) => !auto.has(n) && !new RegExp(`^#? ?${n}=`, 'm').test(ex)), []); assert.doesNotMatch(ex, /npg_|AKIA|@ep-|gmail\.com|vercel\.app/);
  assert.deepEqual(files.filter((f) => f.startsWith('server/') && f !== 'server/config.js' && /process\.env/.test(read(f))), []);
});
