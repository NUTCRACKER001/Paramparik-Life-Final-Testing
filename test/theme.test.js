'use strict';
/* Light and dark, and the oil that carries one into the other. No browser needed: the real files run against a stand-in page. */
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const path = require('path'); const vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'admin', f), 'utf8');

/* a page with just enough in it for theme.js and oil.js */
function visit({ saved, dark = false, calm = false, hidden = false, blocked = false, oil } = {}) {
  const store = new Map(saved === undefined ? [] : [['pl_theme', saved]]); const heard = {}; const node = () => ({ style: {}, attrs: {}, on: {}, parts: {}, classList: { list: new Set(), add(c) { this.list.add(c); }, remove(c) { this.list.delete(c); } }, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(k, f) { this.on[k] = f; }, querySelector(s) { return (this.parts[s] ??= node()); }, getBoundingClientRect: () => ({ left: 1376, top: 24, width: 44, height: 44 }), offsetWidth: 44 });
  const page = { ...node(), dataset: {} }; const button = node(); const root = { ...node(), before() {} }; const device = { matches: dark, addEventListener(k, f) { this.change = f; } };
  const document = { documentElement: page, readyState: 'complete', hidden, querySelector: () => null, createElement: () => button, getElementById: () => root, addEventListener() {} };
  const w = { document, matchMedia: (q) => (q.includes('reduced') ? { matches: calm } : device), localStorage: { getItem: (k) => { if (blocked) throw new Error('blocked'); return store.has(k) ? store.get(k) : null; }, setItem: (k, v) => { if (blocked) throw new Error('blocked'); store.set(k, v); } }, requestAnimationFrame: (f) => setTimeout(() => f(1e9), 0), cancelAnimationFrame: clearTimeout, performance: { now: () => 0 }, addEventListener: (k, f) => { heard[k] = f; }, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, innerHeight: 900, innerWidth: 1440, console };
  w.window = w; if (oil) w.Oil = oil; vm.runInNewContext(read('theme.js'), w); return { page, button, device, store, heard, Theme: w.Theme, look: () => page.dataset.theme, press: () => button.on.click() };
}
const tick = () => new Promise((r) => setTimeout(r, 5));
/* an oil that waits to be told when it has covered the page and when it has gone */
const slowOil = () => { const o = { pours: [], live: 0, most: 0, prepare() {}, pour: (p) => { o.live++; o.most = Math.max(o.most, o.live); o.pours.push(p); return new Promise((r) => { p.end = () => { o.live--; r(true); }; }); } }; return o; };

test('the right colours are on before anything is painted', () => {
  const html = read('index.html'); assert.ok(html.indexOf('theme.js') > 0 && html.indexOf('theme.js') < html.indexOf('admin.css') && html.indexOf('theme.js') < html.indexOf('<body>'), 'theme.js comes before the styles'); assert.match(html, /<script src="theme\.js\?v=dev"><\/script>/, 'and is not deferred');
  assert.equal(visit({ saved: 'dark' }).look(), 'dark'); assert.equal(visit({ saved: 'light', dark: true }).look(), 'light');
});

test('until someone chooses, it follows the device; nonsense or a blocked memory counts as no choice', () => {
  for (const o of [{}, { saved: 'system' }, { saved: 'purple' }, { blocked: true }]) { assert.equal(visit({ ...o, dark: true }).look(), 'dark', JSON.stringify(o)); assert.equal(visit(o).look(), 'light', JSON.stringify(o)); }
});

test('the button goes through all three, and the first press always changes what you see', () => {
  for (const dark of [false, true]) { const v = visit({ dark, calm: true }); const seen = []; const looks = [v.look()]; for (let i = 0; i < 3; i++) { v.press(); seen.push(v.store.get('pl_theme')); looks.push(v.look()); } assert.deepEqual([...seen].sort(), ['dark', 'light', 'system']); assert.equal(seen[2], 'system'); assert.notEqual(looks[0], looks[1]); assert.notEqual(looks[1], looks[2]); }
});

test('the colours change only when the oil says the page is covered', async () => {
  const oil = slowOil(); const v = visit({ oil }); v.press(); assert.equal(v.look(), 'light', 'still light while it spreads'); const p = oil.pours[0]; assert.equal(p.dark, true, 'black oil for dark'); assert.deepEqual([p.x, p.y], [1398, 46], 'from the middle of the button'); p.covered(); assert.equal(v.look(), 'dark'); p.end(); await tick(); assert.equal(v.Theme.pouring, false);
  v.press(); assert.equal(oil.pours[1].dark, false, 'golden oil for light');
});

test('pressing again and again never pours twice at once, and ends on the last choice', async () => {
  const oil = slowOil(); const v = visit({ oil }); v.press(); v.press(); assert.equal(oil.pours.length, 1); oil.pours[0].covered(); oil.pours[0].end(); await tick(); assert.equal(oil.pours.length, 2, 'the change of mind gets its own pour'); oil.pours[1].covered(); oil.pours[1].end(); await tick();
  assert.equal(v.look(), 'light'); assert.equal(v.store.get('pl_theme'), 'light'); assert.equal(oil.most, 1); assert.equal(oil.pours.length, 2);
  // pressed while the oil is running off, when the page already has its new colours
  const late = slowOil(); const x = visit({ oil: late }); x.press(); late.pours[0].covered(); x.press(); assert.equal(late.pours.length, 1, 'waits for the first to finish'); assert.equal(x.look(), 'dark'); late.pours[0].end(); await tick(); assert.equal(late.pours.length, 2); assert.equal(late.most, 1);
});

test('a device that goes dark is followed only on “system”', async () => {
  const oil = slowOil(); const v = visit({ oil }); v.device.matches = true; v.device.change(); assert.equal(oil.pours.length, 1); oil.pours[0].covered(); oil.pours[0].end(); await tick(); assert.equal(v.look(), 'dark'); assert.equal(v.store.has('pl_theme'), false, 'following is not choosing');
  const w = visit({ saved: 'light', oil: slowOil() }); w.device.matches = true; w.device.change(); await tick(); assert.equal(w.look(), 'light');
});

test('no oil for people who asked for less movement, for a hidden window, or when it can’t be drawn; the colours still change', async () => {
  const oil = slowOil(); visit({ calm: true, oil }).press(); visit({ hidden: true, oil }).press(); assert.equal(oil.pours.length, 0); for (const bad of [{ prepare() {}, pour: async () => false }, { prepare() {}, pour: async () => { throw new Error('no'); } }]) { const v = visit({ oil: bad }); v.press(); await tick(); assert.equal(v.look(), 'dark'); assert.equal(v.Theme.pouring, false); }
});

test('the oil: always forward, solid before the change, gone at the end', () => {
  const w = { document: {}, console }; w.window = w; vm.runInNewContext(read('oil.js'), w); const { at, T } = w.Oil;
  for (const m of [{ near: -0.4, far: 6, last: 6.2 }, { near: 0, far: 13, last: 12.4 }, { near: -1, far: 24, last: 25 }]) {
    let was = at(0, m); let told = null; for (let t = 0; t <= T.cover + T.hold + T.run + 0.1; t += 1 / 120) { const e = at(t, m); assert.ok(e.front >= was.front - 1e-9 && e.back >= was.back - 1e-9, `went backwards at ${t.toFixed(2)}`); if (e.covered && told === null) { told = t; assert.ok(e.front >= m.far + 0.74, 'past the last corner'); assert.ok(e.back <= m.near - 1, 'and not yet running off'); } was = e; }
    assert.ok(told !== null && was.done && was.back > m.last + 1 && was.film === 0); const s = at(T.cover * 0.5, m).front; assert.ok(s > m.far * 0.2 && s < m.far * 0.8, 'slow, quick, slow');
  }
  assert.ok(T.cover + T.hold + T.run < 2.5, 'nobody waits long for a colour change');
});

test('it cleans up after itself and never leaves the page covered', () => {
  const s = read('oil.js'); assert.match(s, /cv\.remove\(\)/); assert.match(s, /visibilitychange/); assert.match(s, /webglcontextlost/); assert.match(s, /> 1500\) finish\(true\)/); assert.match(read('theme.css'), /\.oil\{[^}]*pointer-events:none/);
});

test('it fits the site’s security policy and stores one word', () => {
  for (const f of ['theme.js', 'oil.js']) assert.doesNotMatch(read(f), /\beval\(|new Function\(|\bfetch\(|XMLHttpRequest|sendBeacon|https?:\/\/|document\.cookie/, f); assert.equal((read('theme.js').match(/setItem\(/g) || []).length, 1); assert.match(read('theme.js'), /setItem\(KEY, m\)/); assert.doesNotMatch(read('oil.js'), /localStorage/);
});

/* ---- the dark colours ---- */
const lum = (h) => { const n = h.length === 4 ? [...h.slice(1)].map((c) => c + c) : h.slice(1).match(/../g); const [r, g, b] = n.map((x) => { const v = parseInt(x, 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const names = (css) => Object.fromEntries([...css.matchAll(/(--[\w-]+):\s*(#[0-9A-Fa-f]{3,6})\b/g)].map((m) => [m[1], m[2]]));

test('everything written on a dark surface can be read', () => {
  const css = read('theme.css'); const c = names(css.slice(0, css.indexOf('.side{')));
  for (const t of ['--text', '--muted', '--ink2', '--ink3']) for (const b of ['--warm', '--card', '--field', '--tint', '--tint2', '--track', '--seg-on']) if (!(t === '--muted' && b === '--seg-on')) assert.ok(ratio(c[t], c[b]) >= 4.5, `${t} on ${b}: ${ratio(c[t], c[b]).toFixed(2)}`);
  for (const k of ['danger', 'blue', 'violet', 'teal']) assert.ok(ratio(c[`--${k}`], c[`--${k}-bg`]) >= 4.5, k); assert.ok(ratio(c['--gold-ink'], c['--gold-bg']) >= 4.5);
});

test('every surface has a named colour, so nothing stays white in the dark', () => {
  const css = read('admin.css'); const white = [...css.matchAll(/([^{}]+)\{[^{}]*background:#fff\b[^{}]*\}/g)].map((m) => m[1].trim().split('\n').pop()); const meant = /logo-chip|setlogo|\.nav a\.is-on|\.switch/; assert.deepEqual(white.filter((s) => !meant.test(s)), [], 'use var(--card) or var(--field)');
  const root = css.slice(css.indexOf(':root{'), css.indexOf('}', css.indexOf(':root{'))); const dark = read('theme.css'); for (const m of dark.slice(0, dark.indexOf('.side{')).matchAll(/(--[\w-]+):/g)) if (!/^--side-/.test(m[1])) assert.ok(root.includes(m[1] + ':'), `${m[1]} is not used by the light design`);
});
