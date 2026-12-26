'use strict';
/* The opening screen. The real loader.js runs against a stand-in page; no browser needed. */
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const path = require('path'); const vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'admin', f), 'utf8');

function open({ saved = {}, hash = '#/dashboard' } = {}) {
  const heard = {}; const timers = []; const el = () => ({ className: '', textContent: '', on: {}, kids: [], attrs: {}, gone: false, classList: { list: new Set(), add(c) { this.list.add(c); }, contains(c) { return this.list.has(c); } }, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, addEventListener(k, f) { this.on[k] = f; }, append(...a) { this.kids.push(...a); }, remove() { this.gone = true; }, parts: {}, querySelector(s) { return (this.parts[s] ??= el()); } });
  const root = { children: [], innerHTML: '' }; let screen = null; const location = { hash, reloads: 0, reload() { this.reloads++; } };
  const document = { getElementById: () => root, createElement: () => el(), querySelector: () => { if (!root.innerHTML.includes('class="oilload')) return null; screen ??= el(); return screen.classList.contains('is-stopped') ? null : screen; } };
  const w = { document, location, localStorage: { getItem: (k) => saved[k] ?? null }, addEventListener: (k, f) => { heard[k] = f; }, setTimeout: (f, ms) => { timers.push({ f, ms, on: true }); return timers.length; }, clearTimeout: (n) => { if (timers[n - 1]) timers[n - 1].on = false; } }; w.window = w; vm.runInNewContext(read('loader.js'), w);
  return { root, heard, timers, location, Loader: w.Loader, screen: () => screen };
}

test('it is there before the rest of the portal, and its look comes with the page', () => {
  const html = read('index.html'); const at = (s) => { const i = html.indexOf(s); assert.ok(i > 0, s); return i; }; assert.ok(at('<div id="root"></div>') < at('loader.js?v=dev') && at('loader.js?v=dev') < at('core.js?v=dev')); assert.ok(at('loader.css?v=dev') < at('</head>'));
  assert.match(open().root.innerHTML, /role="status"/);
});

test('it shows the shop’s name, line and logo', () => {
  const h = open().root.innerHTML; assert.match(h, />Paramparik Life</); assert.match(h, /<span>Pure<\/span><i><\/i><span>Natural<\/span><i><\/i><span>Trusted<\/span>/); assert.match(h, /logo-screen\.webp/); assert.match(read('loader.css'), /oilload__name\{[^}]*uppercase/);
  const other = open({ saved: { pl_brand: JSON.stringify({ name: 'A <i>& B</i>', tagline: '"Fresh"', logo: '' }) } }).root.innerHTML; assert.ok(other.includes('A &lt;i&gt;&amp; B&lt;/i&gt;') && other.includes('&quot;Fresh&quot;')); assert.doesNotMatch(other, /Paramparik|Trusted|<img/); assert.doesNotMatch(other, /<i>& B|"Fresh"/, 'nothing typed in Settings is ever treated as page code'); assert.match(open({ saved: { pl_brand: 'nonsense' } }).root.innerHTML, />Paramparik Life</);
});

test('on the way to the dark sign-in page it is dark; otherwise it follows the theme', () => {
  assert.match(open().root.innerHTML, /oilload is-dark/, 'not signed in last time'); assert.doesNotMatch(open({ saved: { pl_in: '1' } }).root.innerHTML, /is-dark/); assert.match(open({ saved: { pl_in: '1' }, hash: '#/reset?token=x' }).root.innerHTML, /is-dark/); assert.match(read('loader.css'), /html\[data-theme=dark\] \.oilload,/);
});

test('it never runs on after something has gone wrong', () => {
  const slow = open(); assert.equal(slow.timers.length, 1); assert.ok(slow.timers[0].ms <= 30000); slow.timers[0].f(); assert.ok(slow.screen().classList.contains('is-stopped')); assert.equal(slow.screen().attrs.role, 'alert'); const [why, again] = slow.screen().parts['.oilload__in'].kids; assert.match(why.textContent, /too long/); again.on.click(); assert.equal(slow.location.reloads, 1);
  const lost = open(); lost.heard.error({ target: { tagName: 'SCRIPT', src: 'https://x/admin/core.js?v=1' } }); assert.equal(lost.Loader.broken, true); assert.equal(lost.timers[0].on, false, 'nothing left waiting'); assert.match(read('boot.js'), /broken\)\) PA\.route\(\)/, 'and half a portal is not opened');
  const small = open(); small.heard.error({ target: { tagName: 'IMG', src: 'x.png' } }); small.heard.error({ target: { tagName: 'SCRIPT', src: 'https://x/admin/oil.js?v=1' } }); assert.equal(small.screen(), null, 'a picture or the theme’s oil doesn’t matter');
  assert.match(read('loader.css'), /\.is-stopped \*\{animation:none!important\}/); assert.match(read('core.js'), /if \(!e\.status && Loader\.fail\(e\.message\)\) return;/, 'no connection: say so, don’t pretend you were signed out');
  const done = open(); done.root.innerHTML = '<div class="app"></div>'; assert.equal(done.Loader.fail('late'), false, 'nothing to say once the portal is there');
});

test('only for opening the portal and signing out, never for ordinary work', () => {
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'admin')).filter((x) => x.endsWith('.js') && x !== 'loader.js')) { const n = (read(f).match(/Loader\.show\(/g) || []).length; assert.equal(n, f === 'core.js' ? 1 : 0, f); } assert.match(read('core.js'), /PA\.acts\.logout = [\s\S]{0,400}Loader\.show\(/);
});

test('every part of the drawing it refers to is there, and still for people who asked for less movement', () => {
  const h = open().root.innerHTML; const css = read('loader.css'); for (const m of h.matchAll(/url\(#([\w-]+)\)/g)) assert.ok(h.includes(`id="${m[1]}"`), m[1]); for (const m of h.matchAll(/(?:in2?|in)="(\w+)"/g)) if (!/^Source|^in$/.test(m[1])) assert.ok(h.includes(`result="${m[1]}"`), `filter step ${m[1]}`);
  for (const m of css.matchAll(/animation-name:([\w-]+)/g)) assert.ok(css.includes(`@keyframes ${m[1]}{`), m[1]); assert.match(css, /prefers-reduced-motion:reduce\)\{\.oilload \*\{animation:none!important\}/);
});

test('it is light to load and fits the site’s security policy', () => {
  const z = (f) => require('zlib').gzipSync(read(f)).length; assert.ok(z('loader.js') + z('loader.css') < 9000, `${z('loader.js') + z('loader.css')} bytes`); assert.doesNotMatch(read('loader.js'), /\beval\(|\bfetch\(|XMLHttpRequest|https?:\/\/|setItem\(|requestAnimationFrame/);
});
