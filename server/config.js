'use strict';
/* Every setting that changes between computers, hosting accounts and owners is read here and nowhere else.
 *
 * To move the portal to another host, database, email provider, file store or web address, change environment variables;
 * the code stays the same. The full list, with explanations, is in .env.example.
 *
 * Rules: values are read when they are needed (so tests and scripts can set them), and no message made here ever
 * contains a setting's value, only its name.
 */
const str = (env, ...names) => { for (const n of names) { const v = String(env[n] == null ? '' : env[n]).trim(); if (v) return v; } return ''; };
const yes = (v) => /^(1|true|yes|on)$/i.test(v);
const noSlash = (v) => v.replace(/\/+$/, '');
const ENVS = ['development', 'test', 'staging', 'production'];

/* ---------- which environment is this? ---------- */
// Vercel says which kind of deployment it is, and that wins: a preview can never call itself production.
// Anywhere else it is "development" unless APP_ENV (or NODE_ENV=production) says otherwise.
function envName(env = process.env) {
  const v = str(env, 'VERCEL_ENV').toLowerCase(); const a = str(env, 'APP_ENV').toLowerCase();
  if (v === 'production') return 'production';
  if (v === 'preview') return 'staging';
  if (ENVS.includes(a)) return a;
  if (v === 'development') return 'development';
  if (str(env, 'VERCEL')) return 'staging'; // on Vercel but it doesn't say which: take the careful option
  if (env.NODE_ENV === 'production') return 'production';
  return env.NODE_ENV === 'test' ? 'test' : 'development';
}

/* ---------- database ---------- */
const PG_URL = /^postgres(ql)?:\/\//;
function dbHost(url) { try { const u = new URL(url); return decodeURIComponent(u.hostname || u.searchParams.get('host') || '').toLowerCase(); } catch (e) { return null; } }
const isLocalHost = (h) => h === '' || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' || h.startsWith('/');
const plainHost = (h) => String(h || '').toLowerCase().replace(/-pooler(?=\.)/, ''); // Neon's pooled and direct addresses are the same database
const DB_MESSAGES = {
  NO_DB: 'The database isn’t configured. Set DATABASE_URL to the Neon connection string.',
  BAD_DB: 'DATABASE_URL is set but isn’t a connection string. It must start with postgresql:// — without quotes, “psql” or “DATABASE_URL=” in front.',
  DB_BLOCKED: 'This copy of the portal isn’t production, and its DATABASE_URL points at a remote database. To protect live data it won’t connect. Use a local database, or set ALLOW_REMOTE_DATABASE to that database’s exact host name.'
};
// Returns { url, host, code }. A code means: don't connect, and why.
function database(env = process.env) {
  const url = str(env, 'DATABASE_URL', 'POSTGRES_URL');
  if (!url) return { url: '', host: '', code: 'NO_DB' };
  const host = PG_URL.test(url) ? dbHost(url) : null;
  if (host === null) return { url: '', host: '', code: 'BAD_DB' };
  if (envName(env) !== 'production' && !isLocalHost(host) && plainHost(str(env, 'ALLOW_REMOTE_DATABASE')) !== plainHost(host)) return { url: '', host, code: 'DB_BLOCKED' };
  return { url, host, code: null };
}

/* ---------- everything else ---------- */
function mail(env = process.env) {
  const port = Number(str(env, 'SMTP_PORT')) || 587; const user = str(env, 'SMTP_USER');
  return { host: str(env, 'SMTP_HOST'), port, user, pass: String(env.SMTP_PASS || ''), from: str(env, 'SMTP_FROM', 'MAIL_FROM') || user,
    secure: yes(str(env, 'SMTP_SECURE')) || port === 465 }; // TLS from the first byte; every other port must upgrade with STARTTLS (see mailer.js)
}
// "database" keeps uploaded photos in Postgres; "s3" is any S3-compatible store (Neon Object Storage, Cloudflare R2, AWS S3 …).
function storage(env = process.env, prefix = 'STORAGE') {
  const s = { provider: (str(env, `${prefix}_PROVIDER`) || 'database').toLowerCase(), bucket: str(env, `${prefix}_BUCKET`), endpoint: str(env, `${prefix}_ENDPOINT`), region: str(env, `${prefix}_REGION`),
    accessKeyId: str(env, `${prefix}_ACCESS_KEY_ID`), secretAccessKey: str(env, `${prefix}_SECRET_ACCESS_KEY`) };
  if (prefix === 'STORAGE' && !str(env, 'VERCEL')) { // on a computer, also accept the names Neon's tools write; the STORAGE_* names win. Not on Vercel, which sets AWS_REGION itself
    s.endpoint = s.endpoint || str(env, 'AWS_ENDPOINT_URL_S3'); s.region = s.region || str(env, 'AWS_REGION');
    if (!s.accessKeyId && !s.secretAccessKey) { s.accessKeyId = str(env, 'AWS_ACCESS_KEY_ID'); s.secretAccessKey = str(env, 'AWS_SECRET_ACCESS_KEY'); }
  }
  s.region = s.region || 'auto';
  return s;
}
const app = (env = process.env) => ({
  env: envName(env), onVercel: !!str(env, 'VERCEL'), port: Number(str(env, 'PORT')) || 3000, trustProxy: str(env, 'TRUST_PROXY'),
  publicUrl: noSlash(str(env, 'PUBLIC_URL')),  // this portal's own address
  shopUrl: noSlash(str(env, 'SHOP_URL')),      // the customer shop's address
  setupKey: str(env, 'SETUP_KEY'), cronSecret: str(env, 'CRON_SECRET'), businessWhatsApp: str(env, 'BUSINESS_WHATSAPP_NUMBER')
});

// Facts about this build that the host provides. None of them is private.
const build = (env = process.env) => ({ commit: str(env, 'VERCEL_GIT_COMMIT_SHA').slice(0, 7), branch: str(env, 'VERCEL_GIT_COMMIT_REF'), region: str(env, 'VERCEL_REGION') });

/* ---------- startup check ---------- */
const isWebUrl = (v) => { try { const u = new URL(v); return u.protocol === 'https:' || u.protocol === 'http:'; } catch (e) { return false; } };
// errors: the portal can't work. warnings: it works, but something is missing or half set up. Names only, never values.
function check(env = process.env) {
  const errors = []; const warnings = []; const a = app(env); const live = a.env === 'production' || a.env === 'staging';
  const raw = str(env, 'APP_ENV').toLowerCase();
  if (raw && !ENVS.includes(raw)) errors.push(`APP_ENV must be one of: ${ENVS.join(', ')}.`);
  else if (raw && raw !== a.env) warnings.push(`APP_ENV is ignored here: Vercel says this is a ${a.env} deployment.`);
  const d = database(env); if (d.code) errors.push(DB_MESSAGES[d.code]);
  else if (a.onVercel && isLocalHost(d.host)) errors.push('DATABASE_URL points at a database on the same computer, which can’t work on Vercel.');
  for (const [n, v] of [['PUBLIC_URL', a.publicUrl], ['SHOP_URL', a.shopUrl]]) {
    if (v && !isWebUrl(v)) errors.push(`${n} must be a full web address, like https://example.com.`);
    else if (!v && live) warnings.push(n === 'SHOP_URL' ? 'SHOP_URL isn’t set: product photos kept on the shop won’t show in the portal.' : 'PUBLIC_URL isn’t set: links in emails and photo addresses will use whichever address the visitor came in on.');
    else if (v && a.env === 'production' && /^http:/.test(v)) warnings.push(`${n} uses http://. Use https:// in production.`);
  }
  const m = mail(env);
  if (m.host && !(m.user && m.pass)) warnings.push(`Email is half set up: ${[!m.user && 'SMTP_USER', !m.pass && 'SMTP_PASS'].filter(Boolean).join(' and ')} missing, so sending will fail.`);
  else if (!m.host && (m.user || m.pass)) warnings.push('Email is off: SMTP_HOST isn’t set.');
  if (str(env, 'SMTP_PORT') && !(Number(str(env, 'SMTP_PORT')) > 0)) warnings.push('SMTP_PORT isn’t a number; 587 is used.');
  const s = storage(env);
  if (!['database', 's3'].includes(s.provider)) errors.push('STORAGE_PROVIDER must be “database” or “s3”.');
  else if (s.provider === 's3') { const miss = [['STORAGE_BUCKET', s.bucket], ['STORAGE_ACCESS_KEY_ID', s.accessKeyId], ['STORAGE_SECRET_ACCESS_KEY', s.secretAccessKey]].filter((x) => !x[1]).map((x) => x[0]); if (miss.length) errors.push(`STORAGE_PROVIDER is “s3” but ${miss.join(', ')} ${miss.length > 1 ? 'are' : 'is'} missing.`); }
  if (a.setupKey && a.setupKey.length < 16 && live) warnings.push('SETUP_KEY is short. Use at least 16 characters.');
  const lv = liveData(env); for (const [k, x, names] of [['WEATHER', lv.weather, ['open-meteo', 'openweather']], ['TRAFFIC', lv.traffic, ['tomtom']], ['ROUTING', lv.routing, ['osrm', 'tomtom']]]) { if (x.provider && !names.includes(x.provider)) warnings.push(`${k}_PROVIDER must be ${names.join(' or ')}.`); else if (x.provider && x.needsKey && !x.key) warnings.push(`${k}_API_KEY is missing, so ${k.toLowerCase()} isn’t connected.`); if (x.url && !isWebUrl(x.url)) warnings.push(`${k}_URL must be a full web address.`); }
  if (a.env === 'production' && lv.weather.provider === 'open-meteo' && !lv.weather.key) warnings.push('WEATHER_PROVIDER: Open-Meteo’s free service is for non-commercial use. A business needs its paid key in WEATHER_API_KEY, or another provider.');
  if (a.env === 'production' && lv.routing.provider === 'osrm' && !lv.routing.url) warnings.push('ROUTING_PROVIDER: the public OSRM server is a demo without any guarantee. Set ROUTING_URL to your own, or use another provider.');
  if (a.businessWhatsApp && !/^[1-9]\d{9,14}$/.test(a.businessWhatsApp.replace(/\D/g, ''))) warnings.push('BUSINESS_WHATSAPP_NUMBER isn’t a full number with country code; the number in Settings is used.');
  return { env: a.env, errors, warnings };
}
let reported = false;
function report(log = console) { // once per server start
  if (reported) return; reported = true; const r = check();
  for (const e of r.errors) log.error(`[config] ERROR (${r.env}): ${e}`);
  for (const w of r.warnings) log.warn(`[config] warning (${r.env}): ${w}`);
}

/* ---------- keeping secrets out of logs ---------- */
const SECRET_NAMES = /(PASS|SECRET|KEY|TOKEN|DATABASE_URL|POSTGRES_URL)/;
function redact(text, env = process.env) {
  let s = String(text == null ? '' : text).replace(/postgres(ql)?:\/\/\S+/gi, 'postgresql://…').replace(/([?&#]token=)[^\s&]+/gi, '$1…');
  for (const [k, v] of Object.entries(env)) if (SECRET_NAMES.test(k) && typeof v === 'string' && v.length >= 6) s = s.split(v).join('…');
  return s;
}
const maskEmail = (e) => String(e || '').replace(/^(.).*?(@.*)$/, '$1…$2');

/* ---------- maps ---------- */
// The map pictures and the place search. The defaults are OpenStreetMap's free public services, which are meant for light use.
const maps = (env = process.env) => ({ tiles: str(env, 'MAP_TILES_URL') || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', credit: str(env, 'MAP_CREDIT') || '© OpenStreetMap contributors', search: str(env, 'MAP_SEARCH_URL') || 'https://nominatim.openstreetmap.org/search', shopKey: str(env, 'SHOP_API_KEY') });

/* ---------- weather, traffic and road distances ---------- */
// Nothing is connected until a provider is named. Each has a daily limit of questions, so a mistake can't run up a bill.
const liveData = (env = process.env) => { const one = (k, keyless, limit) => { const provider = str(env, `${k}_PROVIDER`).toLowerCase(); return { provider, key: str(env, `${k}_API_KEY`), url: noSlash(str(env, `${k}_URL`)), needsKey: !keyless.includes(provider), limit: Number(str(env, `${k}_DAILY_LIMIT`)) || limit }; }; return { weather: one('WEATHER', ['open-meteo'], 900), traffic: one('TRAFFIC', [], 2000), routing: one('ROUTING', ['osrm'], 2000) }; };

const neonAuth = (env = process.env) => ({
  baseUrl: noSlash(str(env, 'NEON_AUTH_BASE_URL')),
  jwksUrl: str(env, 'NEON_AUTH_JWKS_URL'),
});

const realtime = (env = process.env) => ({
  url: str(env, 'NEON_REALTIME_URL'),
  secret: str(env, 'NEON_REALTIME_SECRET'),
});

module.exports = { live: liveData, maps, neonAuth, realtime, ENVS, envName, app, build, database, mail, storage, check, report, redact, maskEmail, dbHost, isLocalHost, plainHost, DB_MESSAGES };
