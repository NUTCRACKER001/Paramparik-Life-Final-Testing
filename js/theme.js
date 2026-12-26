/* Light, dark, or the same as this device. Runs in <head>, before anything is painted, so the page never flashes in the wrong colours.
   The choice belongs to this browser, not to the shop or the account. Only the word itself is stored.
   Works like admin/theme.js in the Admin Portal: same three choices, same button, same oil. Dark colours: css/theme.css. */
(function () {
  'use strict';
  const KEY = 'pl_theme'; const MODES = ['light', 'dark', 'system']; const NAMES = { light: 'Light', dark: 'Dark', system: 'System' };
  const page = document.documentElement; const device = matchMedia('(prefers-color-scheme: dark)'); const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const saved = () => { try { const m = localStorage.getItem(KEY); return MODES.includes(m) ? m : 'system'; } catch (e) { return 'system'; } };
  const look = (mode, dark = device.matches) => (mode === 'system' ? (dark ? 'dark' : 'light') : mode);
  /* The order puts the opposite of what you see first, so a press from "system" always changes something. */
  const next = (mode, dark) => { const [other, same] = dark ? ['light', 'dark'] : ['dark', 'light']; return { system: other, [other]: same, [same]: 'system' }[mode]; };
  let mode = saved(); let worn = ''; let pouring = false; let button = null;

  const wear = (t) => {
    worn = t; page.classList.add('theme-now'); page.dataset.theme = t; const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'dark' ? '#0D110E' : '#168A38';
    requestAnimationFrame(() => requestAnimationFrame(() => page.classList.remove('theme-now')));
  };
  wear(look(mode));

  /* Brings the page to the chosen look. One pour at a time: a press during a pour is remembered and, if it still matters, gets its own pour afterwards. */
  const settle = async () => {
    const want = look(mode); if (pouring || want === worn) return; const r = button && button.getBoundingClientRect();
    if (!r || !r.width || calm.matches || document.hidden || !window.Oil) return wear(want); // nowhere to pour from, or no wish to see it: just change
    pouring = true; button.classList.add('is-pouring'); const top = Math.min(Math.max(r.top + r.height / 2, -r.height), innerHeight);
    const ok = await window.Oil.pour({ x: r.left + r.width / 2, y: top, dark: want === 'dark', covered: () => wear(want) }).catch(() => false);
    if (!ok) wear(want); pouring = false; button.classList.remove('is-pouring'); settle();
  };

  /* ---------- the button ---------- */
  /* One drawing that can be all three signs: a disc, a second disc that bites into it, rays, and a ring. sun = small disc with rays; moon = bitten disc; system = ring, half filled. */
  const SIGN = { light: { r: 4.5, bx: 25, by: 0, br: 7, ray: 1, ring: 0, turn: 0 }, dark: { r: 8.4, bx: 17, by: 7.4, br: 7.2, ray: 0, ring: 0, turn: 0 }, system: { r: 7.6, bx: 72, by: 12, br: 60, ray: 0, ring: 1, turn: 0 } };
  let sign = { ...SIGN[mode] }; let morph = 0;
  const paint = (el) => {
    const q = (s) => el.querySelector(s); const at = (n, o) => { for (const k in o) n.setAttribute(k, +o[k].toFixed(3)); }; at(q('.disc'), { r: Math.max(0, sign.r) }); at(q('.bite'), { cx: sign.bx, cy: sign.by, r: Math.max(0, sign.br) }); at(q('.ring'), { opacity: Math.min(1, Math.max(0, sign.ring)) });
    const k = Math.min(1, Math.max(0, sign.ray)); q('.rays').setAttribute('transform', `rotate(${(sign.turn + (1 - k) * 45).toFixed(2)} 12 12) translate(12 12) scale(${(0.45 + 0.55 * k).toFixed(3)}) translate(-12 -12)`); at(q('.rays'), { opacity: k }); q('.whole').setAttribute('transform', `rotate(${sign.turn.toFixed(2)} 12 12)`);
  };
  const change = (to) => {
    cancelAnimationFrame(morph); const from = { ...sign, turn: sign.turn - 75 }; const goal = SIGN[to]; if (calm.matches) { sign = { ...goal }; return paint(button); }
    const start = performance.now(); const step = (now) => { const x = Math.min(1, Math.max(0, (now - start) / 560)); const k = 1 - (1 - x) ** 3 * Math.cos(x * 3.4); for (const n in goal) sign[n] = from[n] + (goal[n] - from[n]) * (x === 1 ? 1 : k); paint(button); if (x < 1) morph = requestAnimationFrame(step); }; morph = requestAnimationFrame(step);
  };
  const tell = () => { const to = next(mode, device.matches); const now = NAMES[mode] + (mode === 'system' ? ` (${look(mode)})` : ''); button.setAttribute('aria-label', `Theme: ${now}. Press for ${NAMES[to].toLowerCase()}.`); button.querySelector('.themebtn__is').textContent = now; };
  let hush = 0;
  const choose = (m) => { if (!MODES.includes(m)) return; mode = m; try { localStorage.setItem(KEY, m); } catch (e) { /* private window: it lasts until the page is closed */ } if (button) { change(m); tell(); button.classList.add('is-told'); clearTimeout(hush); hush = setTimeout(() => button.classList.remove('is-told'), 1900); } settle(); };
  const place = (to) => { const box = to || document.querySelector('.hdr__actions'); if (button && box && button.parentNode !== box) box.prepend(button); }; // the shop's own admin page has another header
  const build = () => {
    button = document.createElement('button'); button.type = 'button'; button.className = 'themebtn';
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><mask id="themebite" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><rect width="24" height="24" fill="#fff"/><circle class="bite" fill="#000"/></mask></defs><g class="rays" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<path d="M12 4.600V2.500" transform="rotate(${a} 12 12)"/>`).join('')}</g><g class="whole"><g mask="url(#themebite)"><circle class="disc" cx="12" cy="12" fill="currentColor"/></g></g><circle class="ring" cx="12" cy="12" r="7.600" fill="none" stroke="currentColor" stroke-width="1.700"/></svg><span class="themebtn__is" aria-hidden="true"></span>`;
    paint(button); tell(); button.addEventListener('click', () => choose(next(mode, device.matches))); place();
    const warm = () => { if (window.Oil && !calm.matches) window.Oil.prepare(); }; // only once a finger or the mouse is on its way: most customers never press it
    for (const e of ['pointerenter', 'focus', 'touchstart']) button.addEventListener(e, warm, { once: true, passive: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  device.addEventListener('change', () => { if (button) tell(); settle(); }); // the device went dark or light while "system" is chosen
  addEventListener('storage', (e) => { if (e.key !== KEY && e.key !== null) return; mode = saved(); if (button) { change(mode); tell(); } if (!pouring) wear(look(mode)); }); // chosen in another tab
  window.Theme = { get mode() { return mode; }, get look() { return worn; }, get pouring() { return pouring; }, choose, next, place };
})();
