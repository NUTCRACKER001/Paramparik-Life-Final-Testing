'use strict';
/* Keeps the portal quick. Almost all of a screen's waiting time is trips to the database that wait for one another, so this counts them; a new question asked
   one-after-another instead of together fails here. Also checks that the pages load nothing from other sites and that the built files can be cached for good. */
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process'); const H = require('./helpers');
const root = path.join(__dirname, '..'); const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8'); const skip = process.env.TEST_PG_URL ? false : 'TEST_PG_URL is not set';

test('no screen makes the database wait in a queue', { skip }, async () => {
  const pg = require('pg'); let waves = 0; let depth = 0; const real = pg.Client.prototype.query; pg.Client.prototype.query = function (...a) { const cb = a[a.length - 1]; if (depth++ === 0) waves++; const later = (f) => setTimeout(f, 4); if (typeof cb === 'function') return void later(() => real.apply(this, [...a.slice(0, -1), (...r) => { depth--; cb(...r); }])); return new Promise(later).then(() => real.apply(this, a)).finally(() => { depth--; }); }; // a little distance, so that waiting shows
  const db = await H.createTestDb(); const D = require('../server/pg'); let srv; const env = { ...process.env };
  try {
    Object.assign(process.env, { DATABASE_URL: db.url, SETUP_KEY: 'TEST-SETUP-KEY-123' }); const id = await H.shopOrder(db.url, { items: [{ ...H.GHEE, qty: 1 }, { ...H.OIL, qty: 2 }] }); srv = await new Promise((r) => { const s = require('../server/app').listen(0, () => r(s)); }); const U = `http://localhost:${srv.address().port}/api/admin`; const HD = { 'Content-Type': 'application/json', 'X-Requested-With': 'PL-Admin' };
    const s = await fetch(U + '/auth/setup', { method: 'POST', headers: HD, body: JSON.stringify({ code: 'TEST-SETUP-KEY-123', name: 'Olivia Owner', email: 'owner@example.test', password: 'RiverStone2026q' }) }); assert.equal(s.status, 200); const cookie = s.headers.getSetCookie()[0].split(';')[0]; const get = async (u) => { const r = await fetch(U + u, { headers: { ...HD, cookie } }); assert.equal(r.status, 200, u); await r.text(); }; await get('/orders/poll?since=0'); await get('/orders/' + id);
    for (const [u, most] of [['/auth/state', 2], ['/dashboard?period=7d', 5], ['/orders', 3], ['/orders/' + id, 6], ['/orders/poll?since=1', 4], ['/payments', 3], ['/products', 3], ['/customers', 3], ['/settings/section/business', 5]]) { waves = 0; await get(u); assert.ok(waves <= most, `${u} waits ${waves} times for the database; ${most} is the limit`); }
  } finally { pg.Client.prototype.query = real; if (srv) { srv.close(); srv.closeAllConnections(); } await D.end(); process.env = env; await db.drop(); }
});

test('inside a transaction, questions still go one at a time', { skip }, async () => {
  const db = await H.createTestDb(); const D = require('../server/pg'); const was = process.env.DATABASE_URL; process.env.DATABASE_URL = db.url; try { const order = []; const ask = (n) => async () => { order.push('ask ' + n); await D.one('SELECT 1 x'); order.push('got ' + n); return n; }; assert.deepEqual(await D.tx(() => D.together(ask(1), ask(2))), [1, 2]); assert.deepEqual(order, ['ask 1', 'got 1', 'ask 2', 'got 2']); } finally { await D.end(); if (was) process.env.DATABASE_URL = was; else delete process.env.DATABASE_URL; await db.drop(); }
});

test('the server code runs in the database’s region', () => { const v = JSON.parse(read('vercel.json')); assert.deepEqual(v.regions, ['sin1'], 'ap-southeast-1 (Singapore). If the database moves, change this with it: docs/handover/DEPLOYMENT_GUIDE.md'); });

test('the portal loads nothing from other sites', () => {
  const html = read('admin', 'index.html'); assert.doesNotMatch(html.replace(/<!--[\s\S]*?-->/g, ''), /(src|href)="(https?:)?\/\//); assert.doesNotMatch(read('admin', 'admin.css') + read('admin', 'login.css'), /url\(["']?https?:/); for (const f of ['inter.woff2', 'manrope.woff2', 'LICENCES.txt']) assert.ok(fs.existsSync(path.join(root, 'admin', 'fonts', f)), f);
  const csp = JSON.parse(read('vercel.json')).headers[0].headers.find((h) => h.key === 'Content-Security-Policy').value; assert.doesNotMatch(csp + read('server', 'app.js'), /googleapis|gstatic/); assert.match(csp, /script-src 'self';/);
});

test('built files carry a fingerprint, so browsers keep them until they change', () => {
  execFileSync('node', ['scripts/build-static.js'], { cwd: root }); const html = read('dist', 'admin', 'index.html'); const refs = [...html.matchAll(/(?:src|href)="([\w.-]+\.(?:js|css))(\?v=[^"]*)?"/g)]; assert.ok(refs.length >= 11); for (const [, f, v] of refs) { assert.match(v || '', /^\?v=[0-9a-f]{10}$/, f); assert.ok(fs.existsSync(path.join(root, 'dist', 'admin', f)), f); }
});
