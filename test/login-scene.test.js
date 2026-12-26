'use strict';
/* The sign-in scene. The first half checks the files; the second half runs the real scene logic, without drawing it, for ten simulated minutes
   and checks on every frame that nothing slides, jumps, collides or stops. No database and no browser needed. */
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const path = require('path'); const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '..'); const DIR = path.join(ROOT, 'admin', 'ghani'); const ASSETS = path.join(DIR, 'assets');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8'); const modules = fs.readdirSync(DIR).filter((f) => f.endsWith('.js'));

test('every file the scene asks for exists, and nothing unused is shipped', () => {
  const used = new Set(['still.jpg', 'still-m.jpg']); for (const f of modules) for (const m of read('admin', 'ghani', f).matchAll(/'([\w-]+\.(?:glb|jpg|webp|hdr))'/g)) used.add(m[1]);
  for (const m of read('admin', 'ghani', 'materials.js').matchAll(/set\('(\w+)'(, true)?\)/g)) { used.add(`${m[1]}.jpg`); used.add(`${m[1]}_n.jpg`); if (m[2]) used.add(`${m[1]}_arm.jpg`); }
  const have = fs.readdirSync(ASSETS); assert.deepEqual([...used].filter((f) => !have.includes(f)), [], 'missing'); assert.deepEqual(have.filter((f) => !used.has(f)), [], 'not used by anything');
  for (const f of modules) for (const m of read('admin', 'ghani', f).matchAll(/from '\.\/([^']+)'/g)) assert.ok(fs.existsSync(path.join(DIR, m[1])), `${f} → ${m[1]}`);
});

test('the download stays within its budget', () => {
  const size = (d) => fs.readdirSync(d).reduce((s, f) => s + fs.statSync(path.join(d, f)).size, 0); assert.ok(size(ASSETS) < 9.5e6, `assets are ${(size(ASSETS) / 1e6).toFixed(1)} MB`); assert.ok(fs.statSync(path.join(DIR, 'vendor', 'three.js')).size < 7.5e5);
});

test('oil in a bottle has its own shader, so it can stop at a level', () => assert.match(read('admin', 'ghani', 'oil.js'), /customProgramCacheKey = \(\) => `oil-\$\{level\}/));

test('it fits the site’s security policy and never touches what is typed', () => {
  for (const f of [...modules.map((m) => `ghani/${m}`), 'login-stage.js']) { const s = read('admin', ...f.split('/')); assert.doesNotMatch(s, /\beval\(|new Function\(|https?:\/\/(?!www\.w3\.org)/, f); assert.doesNotMatch(s, /\bfetch\(|XMLHttpRequest|sendBeacon/, `${f} must not send anything`); }
  for (const f of modules) assert.doesNotMatch(read('admin', 'ghani', f), /#password|#email|\.value\b[^=;]*password/i, f);
  const stage = read('admin', 'login-stage.js'); assert.equal((stage.match(/\.value\b/g) || []).length, 2, 'only asks whether the boxes are empty'); assert.equal((stage.match(/setItem\(/g) || []).length, 1); assert.match(stage, /setItem\(PREF, on \? '1' : '0'\)/, 'remembers only whether the animation is wanted');
});

test('the sign-in forms still talk to the same addresses, and wait for a real answer', () => {
  const s = read('admin', 'auth.js'); for (const u of ['/auth/login', '/auth/setup', '/auth/forgot', '/auth/reset', '/auth/change-password']) assert.ok(s.includes(`PA.post('${u}'`), u);
  assert.match(s, /const d = await PA\.post\('\/auth\/login', \{ email, password, remember \}\); PA\.state\.admin = d\.admin;[\s\S]{0,400}PA\.celebrateLogin\(\)/); assert.match(read('admin', 'index.html'), /login-stage\.js[\s\S]*auth\.js/);
});

test('switched on, the opening plays every time the sign-in page is opened', () => {
  const s = read('admin', 'login-stage.js'); assert.match(s, /if \(film\) await_\(c\); else showCard\(c\);/); assert.doesNotMatch(s, /seen/i, 'no rule about having seen it before'); assert.doesNotMatch(s, /document\.addEventListener\('pointerdown'/, 'a stray click doesn’t end it'); assert.match(s, /e\.metaKey \|\| e\.ctrlKey \|\| e\.altKey\) return/, 'nor does reloading');
});

test('switched off, the sign-in page asks for no scene files at all', () => {
  const s = read('admin', 'login-stage.js'); const off = s.indexOf('if (!wanted(intro) || still())'); assert.ok(off > 0 && off < s.indexOf('load(c, c.film)')); assert.equal((s.match(/import\(/g) || []).length, 1, 'one place loads it'); assert.match(read('admin', 'auth.js'), /intro: st \? st\.loginIntro !== false : undefined/);
});

test('the bullock model’s licence credit is shipped and linked from the page', () => {
  const c = read('admin', 'ghani', 'CREDITS.txt'); assert.match(c, /vinish\.dev/); assert.match(c, /CC BY 4\.0/); assert.match(read('admin', 'login-stage.js'), /ghani\/CREDITS\.txt/); assert.ok(fs.existsSync(path.join(DIR, 'vendor', 'THREE-LICENSE.txt')));
});

/* ---- the logic itself ---- */
async function world() {
  const at = (f) => pathToFileURL(path.join(DIR, f)).href; globalThis.self ??= globalThis; const { T, unpack } = await import(at('kit.js'));
  const load = { texture: async () => new T.Texture(), sky: async () => new T.Texture(), model: async (f) => { const b = fs.readFileSync(path.join(ASSETS, f)); return unpack(await new T.GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '')); } };
  const [{ makeMaterials }, { GhaniMachine }, { BullockCharacter }, { FarmerCharacter, curlFor }, { Story, NEXT, REMINDER }, cam] = await Promise.all(['materials.js', 'ghani.js', 'bullock.js', 'farmer.js', 'story.js', 'camera.js'].map((f) => import(at(f)))); const mats = await makeMaterials(load); const scene = new T.Scene();
  const ghani = await new GhaniMachine().load(load, mats); const bullock = await new BullockCharacter().load(load, mats); const farmer = await new FarmerCharacter().load(load, mats); const story = await new Story({ tier: { grass: 0.3 }, scene }).load(load, mats, { ghani, bullock, farmer }); scene.add(ghani.group, bullock.group, farmer.group, story.group); return { T, scene, ghani, bullock, farmer, story, cam, NEXT, REMINDER, curlFor };
}

const run = (story, secs, each, hz = 60) => { for (let i = 0; i < secs * hz; i++) { story.update(1 / hz); if (each) each(i, `at ${(i / hz).toFixed(1)} s, ${story.state}`); } };

test('ten minutes of work: nothing slides, jumps, collides or gets stuck', async () => {
  const { T, scene, bullock, ghani, farmer: f, story } = await world(); story.begin(false); const foot = {}; const was = {}; let pos = f.pos.clone(); let ang = story.angle; let pots = 0; let feeds = 0; let pot = story.vessel.fill; let charge = story.seeds.charge; let still = 0; const pad = new T.Vector3(); const neck = new T.Vector3(); let gapLo = 9; let gapHi = 0; const body = { ...f.body };
  run(story, 600, (i, at) => {
    for (const k of ['L', 'R']) { const q = f.feet[k]; if (q.u < 0) { if (foot[k]) assert.ok(Math.hypot(q.p.x - foot[k].x, q.p.z - foot[k].z) < 1e-6, `foot slid ${at}`); foot[k] = q.p.clone(); } else foot[k] = null; }
    const step = pos.distanceTo(f.pos); assert.ok(step < 0.03, `he jumped ${step.toFixed(3)} m ${at}`); still = step < 1e-6 && f.hand.L.t >= 1 && f.hand.R.t >= 1 ? still + 1 / 60 : 0; assert.ok(still < 16, `he has been standing about ${at}`); pos.copy(f.pos);
    for (const k in body) { assert.ok(Math.abs(body[k] - f.body[k]) < 0.06, `his ${k} jerked ${at}`); body[k] = f.body[k]; }
    for (const [k, o] of [['basket', story.basket], ['pot', story.pot], ...story.bottles.map((b, n) => [`bottle ${n}`, b])]) { const p = o.obj.position; if (was[k]) assert.ok(was[k].distanceTo(p) < 0.035, `${k} jumped ${was[k].distanceTo(p).toFixed(3)} m ${at}`); was[k] = p.clone(); }
    assert.ok(story.angle >= ang - 1e-9 && story.angle - ang < 0.0055, `bullock ${at}`); ang = story.angle; assert.ok(Number.isFinite(f.hipY + f.pos.x + story.vessel.fill), `number ${at}`); assert.ok(!(story.oil.stream.landed && story.oil.stream.flow > 0.2 && story.pot.p.distanceTo(story.vessel.home) > 0.06), `oil on the ground ${at}`);
    for (const [r, o] of [[2.35, -0.40], [2.35, -0.2], [2.35, 0], [2.35, 0.24], [2.4, 0.42]]) assert.ok(Math.hypot(r * Math.cos(ang + o) - f.pos.x, -r * Math.sin(ang + o) - f.pos.z) > 0.55, `he and the bullock met ${at}`);
    if (story.vessel.fill < 0.01 && pot >= 0.01) pots++; pot = story.vessel.fill; if (story.seeds.charge > charge + 0.001 && charge < 0.5) feeds++; charge = story.seeds.charge;
    if (i % 20 === 0) { scene.updateMatrixWorld(true); neck.setFromMatrixPosition(bullock.b.Neck1.matrixWorld); pad.set(2.418, 1.41, 0).applyMatrix4(ghani.rotor.matrixWorld.clone().setPosition(0, 0, 0)); const g = Math.hypot(neck.x - pad.x, neck.z - pad.z); gapLo = Math.min(gapLo, g); gapHi = Math.max(gapHi, g); neck.setFromMatrixPosition(bullock.b.Head.matrixWorld); assert.ok(neck.y > 1.0 && neck.y < 1.55, `its head is at ${neck.y.toFixed(2)} m ${at}`); }
  });
  assert.deepEqual(story.faults, []); assert.ok(pots >= 3, `only ${pots} pots`); assert.ok(feeds >= 1, `fed ${feeds} times`); assert.ok(gapHi - gapLo < 0.03, `the yoke moves ${((gapHi - gapLo) * 100).toFixed(1)} cm against the neck`);
});

test('one state at a time, only allowed changes, and every state starts and ends at rest', async () => {
  const { farmer: f, story, NEXT } = await world(); story.begin(false); const seen = new Set(); let last = story.state; run(story, 600, (i, at) => { if (story.state === last) return; assert.ok(NEXT[last].includes(story.state), `${last} → ${story.state} ${at}`); seen.add(story.state); last = story.state; assert.equal(f.speed, 0, `moving ${at}`); assert.ok(Math.abs(f.body.bend) < 0.12 && f.body.drop < 0.08, `not upright ${at}: ${JSON.stringify(f.body)}`); });
  for (const s of ['IDLE', 'PREPARING_SEEDS', 'LOADING_PRESS', 'PRESSING', 'EXTRACTING_OIL', 'COLLECTING_OIL', 'HANDLING_BOTTLE', 'RETURNING_TO_IDLE']) assert.ok(seen.has(s), `${s} never happened`);
});

test('hands: whatever he carries is in them, and nothing moves unless it is held', async () => {
  const { farmer: f, story } = await world(); story.begin(false); const things = [['basket', story.basket], ['pot', story.pot], ...story.bottles.map((b, n) => [`bottle ${n}`, b])]; const was = {}; let held = 0;
  run(story, 600, (i, at) => { for (const [k, o] of things) { const p = o.obj.position; const moved = was[k] ? was[k].distanceTo(p) : 0; if (moved > 0.0005) assert.ok(o.held.length, `${k} moved on its own ${at}`); was[k] = p.clone(); if (!o.held.length) continue; held++; for (const h of o.held) { const g = f.hand[h].to(false).p.clone().add(o.obj.position).sub(o.p); const gap = g.distanceTo(f.palm(h)); assert.ok(gap < 0.008, `${k} and his ${h} hand are ${(gap * 1000).toFixed(0)} mm apart ${at}`); } /* measured from where both really are */ if (k !== 'basket' && o.held.length === 1) assert.notEqual(k, 'pot', `the pot in one hand ${at}`); } });
  assert.ok(held > 5000);
});

test('fingers close round things and not into them', async () => {
  const { curlFor } = await world(); const c = [0.030, 0.036, 0.146, 0.226].map(curlFor); for (let i = 1; i < c.length; i++) assert.ok(c[i] < c[i - 1], 'wider things, flatter hand'); assert.ok(c[1] > 0.4 && c[1] < 0.6 && c[3] < 0.15, c.join());
  const { farmer: f, story } = await world(); story.begin(false); const radius = (h) => (h > 0.272 ? 0.018 : h > 0.24 ? 0.026 : h > 0.2 ? 0.034 : 0.0436); // a palm must never be inside a bottle
  run(story, 300, (i, at) => { for (const b of story.bottles) { if (b.where === 'crate') continue; for (const s of ['L', 'R']) { const p = f.palm(s); const q = b.obj.position; const h = p.y - q.y; if (h > 0 && h < 0.30) assert.ok(Math.hypot(p.x - q.x, p.z - q.z) > radius(h) - 0.006, `his ${s} palm is inside a bottle ${at}`); } } });
});

test('every bottle starts empty and fills to the top, one after another', async () => {
  const { story } = await world(); story.begin(false); const done = []; let cur = story.active; let first = cur.b.fill; let last = first; run(story, 600, (i, at) => { const a = story.active; if (a !== cur) { if (cur) done.push([first, last]); cur = a; first = last = a ? a.b.fill : 0; return; } if (!a) return; assert.ok(a.b.fill >= last - 1e-9, `oil went down ${at}`); assert.ok(a.b.fill - last < 0.02, `it filled in one go ${at}`); last = a.b.fill; });
  const real = done.filter((d) => d[1] > 0); assert.ok(real.length >= 4, `${real.length} bottles`); real.forEach(([from, to], i) => { assert.equal(to, 1); if (i) assert.equal(from, 0); }); assert.equal(story.bottles.length, 4, 'always the same four');
});

test('the speed of the screen makes no difference', async () => {
  const day = async (hz) => { const { story } = await world(); story.begin(false); run(story, 130, null, hz); assert.deepEqual(story.faults, [], `${hz} a second`); return story.log; }; const [a, b, c] = [await day(24), await day(60), await day(144)];
  for (const o of [a, c]) for (let i = 0; i < Math.min(o.length, b.length, 16); i++) { assert.equal(o[i][1], b[i][1], `step ${i}`); assert.ok(Math.abs(o[i][0] - b[i][0]) < 3, `${b[i][1]}: ${o[i][0]} s and ${b[i][0]} s`); }
});

test('a visit ends the moment it is cancelled, and work goes on', async () => {
  const { T, story, farmer: f, REMINDER } = await world(); story.begin(false); assert.equal(REMINDER, 'Login kar lo yaar! 😊'); const c = { x: 1.4, z: 3.35, eye: new T.Vector3(1, 1.75, 12), card: new T.Vector3(3, 1.2, 5), text: REMINDER, cancelled: false }; assert.ok(story.visit(c)); assert.ok(!story.visit(c), 'one visit at a time'); let i = 0; while (!story.say && i++ < 60 * 90) story.update(1 / 60); assert.equal(story.say, c.text); assert.equal(story.state, 'LOGIN_REMINDER'); assert.ok(Math.hypot(f.pos.x - c.x, f.pos.z - c.z) < 0.05, 'he stops where he was asked to'); assert.ok([story.basket, story.pot, ...story.bottles].every((o) => !o.held.length), 'nothing in his hands');
  c.cancelled = true; story.say = null; for (let k = 0; k < 60 * 12; k++) { story.update(1 / 60); assert.equal(story.say, null, 'the bubble stays away'); } assert.equal(story.visiting, false); run(story, 60); assert.deepEqual(story.faults, []); assert.notEqual(story.state, 'LOGIN_REMINDER');
});

test('the opening runs without a cut and ends on the ordinary view', async () => {
  const { story, cam } = await world(); story.begin(true); const v = new cam.CinematicCamera(); v.frame(1440, 900, { x: 0, y: 0, w: 980, h: 900 }); v.play(); v.update(0, 0); let p = v.p.clone(); let l = v.l.clone(); let fov = v.fovNow; let t = 0; let worst = 0;
  while (v.playing && t < 40) { t += 1 / 60; story.update(1 / 60); v.update(1 / 60, t); worst = Math.max(worst, p.distanceTo(v.p), l.distanceTo(v.l)); assert.ok(Math.abs(v.fovNow - fov) < 0.35, `lens jumped at ${t.toFixed(1)} s`); p = v.p.clone(); l = v.l.clone(); fov = v.fovNow; } assert.ok(worst < 0.09, `the camera moved ${worst.toFixed(3)} m in one frame`); assert.deepEqual(story.faults, []); assert.ok(t > 30 && t < 33, `${t} s`); assert.ok(cam.CARD_AT < cam.OPENING); assert.ok(story.bottle.fill > 0.3, 'the bottle is filling as the card appears');
});
