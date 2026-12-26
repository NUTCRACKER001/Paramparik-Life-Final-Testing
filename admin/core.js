/* Paramparik Life admin — core: helpers, API client, modals, router, app shell. */
(function () {
  'use strict';
  const Loader = window.Loader || { show: (h) => { h.innerHTML = ''; }, fail: () => false }; const PA = (window.PA = { acts: {}, forms: {}, views: {}, state: { admin: null, mailConfigured: false, pending: 0, latest: 0, shopUrl: '' } });

  /* ---------- helpers ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const ic = (id, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const TZ = { timeZone: 'Asia/Kolkata' };
  const fmtDT = (ms) => new Date(ms).toLocaleString('en-IN', { ...TZ, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  const fmtD = (ms) => new Date(ms).toLocaleDateString('en-IN', { ...TZ, day: 'numeric', month: 'short', year: 'numeric' });
  const ago = (ms) => { const s = Math.max(1, Math.round((Date.now() - ms) / 1000)); if (s < 60) return 'just now'; const m = Math.round(s / 60); if (m < 60) return m + ' min ago'; const h = Math.round(m / 60); if (h < 24) return h + ' hr ago'; const d = Math.round(h / 24); return d + (d === 1 ? ' day ago' : ' days ago'); };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const STATUS = { pending: 'New', confirmed: 'Confirmed', preparing: 'Preparing', packed: 'Packed', ready: 'Ready for dispatch', shipped: 'Dispatched', delivered: 'Delivered', cancelled: 'Cancelled' };
  const PAY = { unpaid: 'Awaiting payment', processing: 'Processing', paid: 'Paid', failed: 'Failed', cancelled: 'Cancelled', refunded: 'Refunded' };
  const pill = (cls, text) => `<span class="pill pill--${String(cls).replace(/\s+/g, '.')}">${esc(text)}</span>`;
  Object.assign(PA, { $, $$, esc, money, ic, fmtDT, fmtD, ago, plural, debounce, STATUS, PAY, pill });
  // Product photos: full https addresses (uploaded here) are used as they are; shop paths like assets/products/x.jpg live on the shop's site.
  PA.imgUrl = (p) => (!p ? '' : /^https?:\/\//.test(p) ? String(p) : (PA.state.shopUrl || '') + '/' + String(p).replace(/^\//, ''));
  PA.thumb = (img) => `<span class="thumb">${img ? `<img src="${esc(PA.imgUrl(img))}" alt="" loading="lazy">` : ic('leaf')}</span>`;
  /* ---------- who may do what (the server decides; this only hides what would be refused) ---------- */
  PA.can = (p) => ((PA.state.admin && PA.state.admin.perms) || []).includes(p);
  /* ---------- the business's own name, logo and colours (Settings → Business profile, Branding) ---------- */
  const BUILT_IN = { name: 'Paramparik Life', tagline: '', logo: '', color: '#168A38', accent: '#E2A42B', prefix: 'Paramparik Life' };
  PA.brand = { ...BUILT_IN };
  PA.loadBrand = async () => {
    try { PA.brand = { ...BUILT_IN, ...(await PA.get('/brand')) }; localStorage.setItem('pl_brand', JSON.stringify(PA.brand)); } catch (e) { return; }
    wearBrand();
  };
  const wearBrand = () => {
    const s = document.documentElement.style; const own = PA.brand.color.toUpperCase() !== BUILT_IN.color; const set = (k, v) => (own ? s.setProperty(k, v) : s.removeProperty(k)); // the built-in palette is left exactly as designed
    set('--green', PA.brand.color); set('--deep', `color-mix(in srgb, ${PA.brand.color} 62%, #000)`); set('--deeper', `color-mix(in srgb, ${PA.brand.color} 42%, #000)`); set('--leaf', `color-mix(in srgb, ${PA.brand.color} 82%, #fff)`); set('--soft', `color-mix(in srgb, ${PA.brand.color} 7%, #fff)`);
    if (PA.brand.accent.toUpperCase() !== BUILT_IN.accent) s.setProperty('--gold', PA.brand.accent); else s.removeProperty('--gold');
    $$('.logo-chip').forEach((a) => { a.innerHTML = PA.logo(); });
  };
  // the name and colours from last time, so the portal opens in them instead of waiting; nothing private is in there
  const lastBrand = () => { try { const b = JSON.parse(localStorage.getItem('pl_brand')); if (b && b.name && b.color && b.accent) { PA.brand = { ...BUILT_IN, ...b }; return true; } } catch (e) { /* none yet */ } return false; };
  PA.logo = () => (PA.brand.logo || PA.brand.name === BUILT_IN.name ? `<img src="${esc(PA.brand.logo || '/assets/brand/logo-screen.webp')}" alt="${esc(PA.brand.name)}">` : `<b class="logo-text">${esc(PA.brand.name)}</b>`);
  PA.shortName = (n) => { const s = String(n || ''); const p = PA.brand.prefix; return p && s.toLowerCase().startsWith(p.toLowerCase() + ' ') ? s.slice(p.length + 1) : s; };
  PA.initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  /* ---------- API ---------- */
  PA.api = async (method, url, body) => {
    const opts = { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'PL-Admin' } };
    if (body instanceof Blob) { opts.body = body; opts.headers['Content-Type'] = body.type || 'application/octet-stream'; }
    else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
    let res; try { res = await fetch('/api/admin' + url, opts); } catch (e) { throw new Error('Can’t reach the server. Check your connection and try again.'); }
    let data = {}; try { data = await res.json(); } catch (e) { /* csv etc. */ }
    if (!res.ok) {
      if (res.status === 401 && data.code === 'signed_out' && PA.state.admin) { PA.forget(); PA.state.admin = null; PA.stopPoll(); PA.toast('You were signed out. Please sign in again.', { type: 'err' }); location.hash = '#/login'; }
      if (res.status === 403 && data.code === 'must_change') location.hash = '#/must-change';
      const err = new Error(data.error || 'Something went wrong. Please try again.'); err.fields = data.fields; err.data = data; err.status = res.status; throw err;
    }
    if (method !== 'GET') told.clear(); // something changed, so nothing remembered can be trusted
    return data;
  };
  /* What the main screens were told last time (kept only while the page is open, and forgotten on sign-out or after any change). Going back to a screen
     shows it at once from here while the server is asked again; if the answer is different, the screen is redrawn. See `route`. */
  const told = new Map(); const KEEP = /^\/(dashboard|orders|payments|customers)\?|^\/(products|admins|audit)$/; let drawing = null; PA.forget = () => told.clear();
  const remember = (u, d) => { const text = JSON.stringify(d); const same = told.has(u) && told.get(u).text === text; told.delete(u); told.set(u, { text, at: Date.now() }); if (told.size > 30) told.delete(told.keys().next().value); return same; };
  PA.get = async (u) => {
    const pass = drawing; const old = pass && told.get(u); if (old && (pass.fresh || Date.now() - old.at < 600000)) { pass.used.push(u); return JSON.parse(old.text); }
    const d = await PA.api('GET', u); if (KEEP.test(u)) remember(u, d); return d;
  };
  PA.post = (u, b) => PA.api('POST', u, b || {}); PA.patch = (u, b) => PA.api('PATCH', u, b); PA.put = (u, b) => PA.api('PUT', u, b); PA.del = (u) => PA.api('DELETE', u);

  /* ---------- feedback ---------- */
  PA.toast = (msg, o = {}) => {
    const host = $('#toasts'); while (host.children.length > 2) host.firstChild.remove();
    const t = document.createElement('div'); t.className = 'toast ' + (o.type || '');
    t.innerHTML = `${ic(o.type === 'err' ? 'warn' : o.type === 'new' ? 'bell' : 'check')}<span>${esc(msg)}</span>${o.action ? `<button type="button">${esc(o.action.label)}</button>` : ''}`;
    const gone = () => { t.classList.add('is-out'); setTimeout(() => t.remove(), 260); };
    if (o.action) t.querySelector('button').addEventListener('click', () => { o.action.fn(); gone(); });
    host.appendChild(t); setTimeout(gone, o.ms || (o.type === 'err' ? 5200 : 3200));
  };
  PA.copy = async (text, msg = 'Copied') => {
    try { await navigator.clipboard.writeText(text); } catch (e) { const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e2) { /* ignore */ } ta.remove(); }
    PA.toast(msg);
  };
  PA.busy = async (btn, fn) => {
    if (btn) { btn.classList.add('busy'); btn.disabled = true; }
    try { return await fn(); } finally { if (btn && btn.isConnected) { btn.classList.remove('busy'); btn.disabled = false; } }
  };
  const lock = () => document.body.classList.toggle('is-locked', !!($('.modal') || $('.drawer')));

  /* ---------- modal / drawer / confirm ---------- */
  PA.modal = (title, body, { foot = '', wide = false, onClose } = {}) => {
    PA.closeModal(true);
    const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div class="scrim" data-act="close-modal" style="z-index:-1"></div>
      <div class="modal__card ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal__head"><h2>${esc(title)}</h2><button class="icon-btn" data-act="close-modal" aria-label="Close">${ic('close')}</button></div>
      <div class="modal__body">${body}</div>${foot ? `<div class="modal__foot">${foot}</div>` : ''}</div>`;
    m._onClose = onClose; document.body.appendChild(m); lock();
    const f = $('input:not([type=hidden]):not([type=checkbox]),select,textarea', m); if (f && window.innerWidth > 900) f.focus({ preventScroll: true });
    return m;
  };
  PA.closeModal = (instant) => { const m = $('.modal'); if (!m) return; m.remove(); if (m._onClose) m._onClose(); lock(); };
  PA.drawer = (html) => {
    const open = $('#drawerWrap .drawer:not(.is-out)'); if (open) { open.innerHTML = html; return open; } // already open: new contents, without sliding in again
    PA.closeDrawer(true); const w = document.createElement('div'); w.id = 'drawerWrap'; w.innerHTML = `<div class="scrim" data-act="close-drawer"></div><aside class="drawer" role="dialog" aria-modal="true">${html}</aside>`;
    document.body.appendChild(w); lock(); return $('.drawer', w);
  };
  PA.closeDrawer = (instant) => {
    const w = $('#drawerWrap'); if (!w) return;
    if (instant || matchMedia('(prefers-reduced-motion:reduce)').matches) { w.remove(); lock(); return; }
    $('.drawer', w).classList.add('is-out'); $('.scrim', w).classList.add('is-out'); setTimeout(() => { w.remove(); lock(); }, 220);
  };
  PA.confirm = ({ title, text, ok = 'Confirm', danger = false }) => new Promise((resolve) => {
    let done = false; const finish = (v) => { if (done) return; done = true; PA.closeModal(); resolve(v); };
    const m = PA.modal(title, `<p class="muted" style="margin-bottom:4px">${esc(text)}</p>`, { foot: `<button class="btn btn--ghost" data-c="0">Cancel</button><button class="btn ${danger ? 'btn--danger' : ''}" data-c="1">${esc(ok)}</button>`, onClose: () => finish(false) });
    m.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) finish(b.dataset.c === '1'); });
  });

  /* ---------- global event delegation ---------- */
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]'); if (!a) return;
    const fn = PA.acts[a.dataset.act]; if (!fn) return;
    if (a.tagName === 'A' && !a.dataset.native) e.preventDefault();
    fn(a, e);
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-form]'); if (!f) return; e.preventDefault();
    const fn = PA.forms[f.dataset.form]; if (fn) fn(f, e);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if ($('.modal')) PA.closeModal(); else if ($('#drawerWrap')) PA.acts['close-drawer'](); } });
  PA.acts['close-modal'] = () => PA.closeModal();
  PA.acts['close-drawer'] = () => { PA.closeDrawer(); if (/^#\/orders\/[^/?]+/.test(location.hash)) history.replaceState(null, '', '#/orders'); };
  PA.acts['toggle-pw'] = (b) => { const i = b.parentElement.querySelector('input'); const show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.innerHTML = ic(show ? 'eyeoff' : 'eye'); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); };
  PA.acts.copy = (b) => PA.copy(b.dataset.text, b.dataset.msg || 'Copied');
  PA.pwField = (id, label, { auto = 'current-password', hint = '', ph = '' } = {}) => `<div class="field" data-f="${id}"><label for="${id}">${label}</label><div class="pw"><input id="${id}" name="${id}" type="password" autocomplete="${auto}" required${ph ? ` placeholder="${esc(ph)}"` : ''}><button type="button" data-act="toggle-pw" aria-label="Show password">${ic('eye')}</button></div>${hint ? `<span class="hint">${hint}</span>` : ''}<div class="err" role="alert"></div></div>`;
  PA.fieldErr = (form, name, msg) => { const f = form.querySelector(`[data-f="${name}"]`); if (!f) return; f.classList.toggle('has-err', !!msg); const e = $('.err', f); if (e) e.textContent = msg || ''; };
  PA.score = (pw) => { let s = 0; if (pw.length >= 10) s++; if (pw.length >= 14) s++; if (/[A-Za-z]/.test(pw) && /\d/.test(pw)) s++; if (/[^A-Za-z0-9]/.test(pw) || (/[a-z]/.test(pw) && /[A-Z]/.test(pw))) s++; return pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw) ? Math.min(s, 1) : Math.max(2, s); };

  /* ---------- tooltips for charts ---------- */
  const tip = () => $('#tip'); let tipOn = null;
  // a photo that can't be loaded becomes the leaf, not a broken picture
  document.addEventListener('error', (e) => { const i = e.target; if (i && i.tagName === 'IMG' && i.closest('.thumb')) i.outerHTML = ic('leaf'); }, true);
  document.addEventListener('pointermove', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]'); if (!t && !tipOn) return; const el = tip();
    if (!t) { tipOn = null; el.classList.remove('is-on'); return; }
    if (tipOn !== t) { tipOn = t; el.innerHTML = t.dataset.tip; el.classList.add('is-on'); }
    const w = el.offsetWidth; el.style.left = Math.min(window.innerWidth - w - 8, Math.max(8, e.clientX - w / 2)) + 'px'; el.style.top = (e.clientY - 56) + 'px';
  });

  /* ---------- router + shell ---------- */
  const NAV = [
    ['dashboard', 'Dashboard', 'home', 'orders.export'], ['orders', 'Orders', 'orders', 'orders.view'], ['payments', 'Payments', 'rupee', 'payments.view'], ['products', 'Products & stock', 'box', 'products.edit'], ['catalogues', 'Catalogues', 'doc', 'products.edit'], ['delivery', 'Delivery', 'pin', 'delivery.manage'], ['prices', 'Delivery prices', 'rupee', '@prices'], ['deliveries', 'Deliveries', 'truck', 'dispatch.view'], ['myshop', 'My shop', 'pin', '@manager'], ['rider', 'My deliveries', 'truck', '@rider'],
    ['customers', 'Customers', 'users', 'customers.view'], ['team', 'Team', 'users', '@team'], ['admins', 'Admin users', 'shield', 'admins.manage'], ['settings', 'Settings', 'gear', '@office']
  ];
  const manager = () => !!PA.state.admin && !!PA.state.admin.scoped; const rider = () => !!PA.state.admin && PA.state.admin.role === 'rider'; // manager(): anyone kept to their own shops
  const allowed = (n) => !n[3] || (n[3] === '@manager' ? manager() : n[3] === '@rider' ? rider() : n[3] === '@prices' ? PA.can('pricing.view') && !PA.can('delivery.manage') : n[3] === '@team' ? PA.can('team.manage') || PA.can('shop.team') : n[3] === '@office' ? !manager() && !rider() : PA.can(n[3]));
  const HOME = () => (rider() ? '#/rider' : manager() ? (PA.can('orders.view') ? '#/orders' : '#/myshop') : PA.can('orders.export') ? '#/dashboard' : PA.can('orders.view') ? '#/orders' : PA.can('system.view') ? '#/settings/developer' : '#/settings/account');
  const PUBLIC = ['login', 'setup', 'forgot', 'reset', 'must-change'];
  PA.go = (h) => { if (location.hash === h) PA.route(); else location.hash = h; };
  PA.parse = () => { const h = location.hash.replace(/^#\/?/, ''); const [path, qs] = h.split('?'); const parts = path.split('/').filter(Boolean); return { name: parts[0] || '', arg: parts[1], q: new URLSearchParams(qs || '') }; };

  let turn = 0; // only the newest visit may draw: a slow one that has been overtaken stops quietly
  PA.route = async () => {
    const r = PA.parse(); const mine = ++turn; const gone = () => mine !== turn;
    if (PUBLIC.includes(r.name)) { document.title = `${PA.brand.name} Admin`; return PA.renderAuth(r); }
    if (!PA.state.admin) { try { const s = await PA.get('/auth/state'); PA.state.mailConfigured = s.mailConfigured; PA.state.shopUrl = s.shopUrl || ''; if (s.admin) PA.state.admin = s.admin; else return PA.go(s.needsSetup ? '#/setup' : '#/login'); } catch (e) { if (!e.status && Loader.fail(e.message)) return; return PA.go('#/login'); } if (gone()) return; }
    if (PA.state.admin.must_change) return PA.go('#/must-change');
    if (!PA.brandLoaded) { PA.brandLoaded = true; const known = lastBrand(); if (known) wearBrand(); const p = PA.loadBrand(); if (!known) await p; if (gone()) return; }
    if (!r.name) return PA.go(HOME());
    const name = r.name; const def = NAV.find((n) => n[0] === name);
    if ((!def && name !== 'order') || (def && !allowed(def))) return PA.go(HOME());
    if (!$('#page')) PA.renderShell();
    PA.setNav(name);
    const host = $('#page'); const view = PA.views[name];
    if (name === 'orders' && r.arg) { if (!host.dataset.v || host.dataset.v !== 'orders') { host.dataset.v = 'orders'; const box = document.createElement('div'); host.replaceChildren(box); PA.openOrder(decodeURIComponent(r.arg)); await draw(box, view, r); return; } return PA.openOrder(decodeURIComponent(r.arg)); }
    if (host.dataset.v === name && name !== 'dashboard' && (host.dataset.r === location.hash || (name === 'orders' && $('#drawerWrap')))) { host.dataset.r = location.hash; PA.closeDrawer(); return; } // Back from an order closes it; the list underneath is still there
    PA.closeDrawer(true); host.dataset.v = name; host.dataset.r = location.hash; document.title = `${(def && def[1]) || 'Admin'} — ${PA.brand.name}`; PA.updateBadge();
    /* Each visit gets its own box. The page you are leaving stays until the new one is ready, so quick answers don't flash a placeholder; if it takes longer
       than a moment, the placeholder shows. The new box comes first in the page, so anything looked up by name is found in it. */
    for (const c of [...host.children]) if (c.hidden) c.remove(); const old = [...host.children]; const box = document.createElement('div'); box.hidden = old.length > 0; host.prepend(box);
    box.innerHTML = `<div class="page"><div class="skel" style="height:34px;width:240px;margin-bottom:22px"></div><div class="skel" style="height:220px;margin-bottom:18px"></div><div class="skel" style="height:260px"></div></div>`;
    const show = () => { clearTimeout(wait); if (!box.hidden || gone()) return; old.forEach((c) => c.remove()); box.hidden = false; window.scrollTo(0, 0); }; const wait = setTimeout(show, 160); if (!old.length) window.scrollTo(0, 0);
    try { await draw(box, view, r, show); } catch (e) { if (e.status !== 401) trouble(box, e); } show();
  };
  const trouble = (box, e) => { box.innerHTML = `<div class="page"><div class="panel empty">${ic('warn')}<h3>Couldn’t load this page</h3><p>${esc(e.message)}</p><br><button class="btn" data-act="reload-view">Try again</button></div></div>`; };
  const pass = (box, view, r, fresh) => { const p = drawing = { fresh, used: [] }; try { return [p, view(box, r)]; } finally { drawing = null; } };
  // draws a screen from what is remembered if it can, then checks with the server and redraws only if the answer has changed
  async function draw(box, view, r, shown = () => {}) {
    const [p, done] = pass(box, view, r, false); await done; shown(); if (!p.used.length) return;
    try { const now = await Promise.all(p.used.map((u) => PA.api('GET', u).then((d) => remember(u, d)))); if (now.every(Boolean) || !box.isConnected || $('.modal') || box.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return; const y = window.scrollY; await pass(box, view, r, true)[1]; window.scrollTo(0, y); } catch (e) { /* what is on screen stays; the next visit asks again */ }
  }
  /* After a change: the same screen again with new numbers, in place. No placeholder, and you stay where you were on the page. */
  PA.refresh = async () => {
    const r = PA.parse(); const box = $('#page > div:not([hidden])'); const view = PA.views[r.name]; if (!box || !view || $('.panel.empty [data-act=reload-view]', box)) { const h = $('#page'); if (h) { h.dataset.r = ''; h.dataset.v = ''; } return PA.route(); }
    PA.forget(); const slow = setTimeout(() => box.classList.add('is-busy'), 180); const y = window.scrollY; try { await view(box, r); } catch (e) { if (e.status !== 401) PA.toast(e.message, { type: 'err' }); } clearTimeout(slow); box.classList.remove('is-busy'); if (box.isConnected) window.scrollTo(0, y);
  };
  PA.acts['reload-view'] = () => PA.refresh();

  const bell = () => `<button class="icon-btn bell" data-act="notices" aria-label="Notices">${ic('bell')}<b data-bell hidden></b></button>`;
  PA.renderShell = () => {
    if (rider()) { $('#root').innerHTML = `<div class="rapp"><header class="rbar"><a class="logo-chip" href="#/rider">${PA.logo()}</a><span class="grow"></span>${bell()}<button class="icon-btn" data-act="raccount" aria-label="Your account">${ic('gear')}</button></header><main id="page"></main></div>`; hint(true); PA.startPoll(); return; }
    const a = PA.state.admin; const items = NAV.filter(allowed);
    const link = (n) => `<a href="#/${n[0]}" data-nav="${n[0]}">${ic(n[2])}<span>${n[1]}</span>${n[0] === 'orders' ? '<b class="count" id="navCount" hidden>0</b>' : n[0] === 'payments' ? '<b class="count count--alert" id="navPay" hidden>0</b>' : ''}</a>`;
    const bn = [['dashboard', 'Home', 'home'], ['orders', 'Orders', 'orders'], ['products', 'Stock', 'box'], ['payments', 'Payments', 'rupee'], ['myshop', 'My shop', 'pin'], ['deliveries', 'Deliveries', 'truck']].filter((b) => (b[0] !== 'deliveries' || manager()) && allowed(NAV.find((n) => n[0] === b[0])));
    const shop = PA.state.shopUrl;
    $('#root').innerHTML = `<div class="app">
      <aside class="side" aria-label="Main">
        <div class="side__brand"><a class="logo-chip" href="#/">${PA.logo()}</a><span class="side__sub">Admin panel</span></div>
        <nav class="nav">${items.map(link).join('')}</nav>
        <div class="side__foot">
          ${shop ? `<a class="side__link" href="${esc(shop)}/" target="_blank" rel="noopener">${ic('ext')} View shop</a>` : ''}
          <div class="me"><span class="avatar">${esc(PA.initials(a.name))}</span><span class="grow"><b>${esc(a.name)}</b><small>${esc(a.roleLabel || 'Admin')}</small></span>${bell()}
            <button class="icon-btn" style="color:#C7DCC9" data-act="logout" aria-label="Sign out" title="Sign out">${ic('out')}</button></div>
        </div></aside>
      <div class="main">
        <header class="topbar"><a class="logo-chip" href="#/">${PA.logo()}</a><span class="grow"></span>
          ${shop ? `<a class="icon-btn" href="${esc(shop)}/" target="_blank" rel="noopener" aria-label="View shop">${ic('ext')}</a>` : ''}${bell()}
          <button class="icon-btn" data-act="logout" aria-label="Sign out">${ic('out')}</button></header>
        <main id="page"></main>
      </div>
      <nav class="bottomnav" aria-label="Main">${bn.map((n) => `<a href="#/${n[0]}" data-nav="${n[0]}">${ic(n[2])}${n[1]}${n[0] === 'orders' ? '<b class="count" id="navCount2" hidden>0</b>' : ''}</a>`).join('')}<button data-act="more" data-nav="more">${ic('more')}More</button></nav></div>`;
    hint(true); PA.startPoll(); PA.updateBadge();
  };
  PA.setNav = (name) => { $$('[data-nav]').forEach((n) => n.classList.toggle('is-on', n.dataset.nav === name || (n.dataset.nav === 'more' && ['customers', 'admins', 'settings', 'catalogues', 'delivery', 'deliveries', 'team'].includes(name)))); };
  PA.acts.more = () => {
    const m = PA.modal('More', `<div class="more-sheet">${PA.can('delivery.manage') ? `<a href="#/delivery" data-act="go-close">${ic('pin')} Delivery areas</a>` : ''}${PA.can('dispatch.view') && !manager() ? `<a href="#/deliveries" data-act="go-close">${ic('truck')} Deliveries</a>` : ''}${PA.can('team.manage') || PA.can('shop.team') ? `<a href="#/team" data-act="go-close">${ic('users')} Team</a>` : ''}${PA.can('products.edit') ? `<a href="#/catalogues" data-act="go-close">${ic('doc')} Catalogues</a>` : ''}${PA.can('customers.view') ? `<a href="#/customers" data-act="go-close">${ic('users')} Customers</a>` : ''}
      ${PA.can('admins.manage') ? `<a href="#/admins" data-act="go-close">${ic('shield')} Admin users</a>` : ''}${manager() ? '' : `<a href="#/settings" data-act="go-close">${ic('gear')} Settings</a>`}
      ${PA.state.shopUrl ? `<a href="${esc(PA.state.shopUrl)}/" target="_blank" rel="noopener" data-native="1">${ic('ext')} View shop</a>` : ''}<button class="mi" data-act="logout">${ic('out')} Sign out</button></div>`);
  };
  PA.acts['go-close'] = (a) => { PA.closeModal(); PA.go(a.getAttribute('href')); };
  PA.acts.logout = async () => { PA.forget(); if (PA.leaveRider) PA.leaveRider(); hint(false); PA.brandLoaded = false; try { await PA.post('/auth/logout'); } catch (e) { /* ignore */ } PA.state.admin = null; PA.stopPoll(); PA.closeModal(); PA.closeDrawer(true); Loader.show($('#root'), { signin: true }); PA.go('#/login'); };

  /* ---------- new-order polling ---------- */
  let timer = null; let first = true;
  PA.updateBadge = () => {
    const n = PA.state.pending; ['navCount', 'navCount2'].forEach((id) => { const b = document.getElementById(id); if (b) { b.textContent = n > 99 ? '99+' : n; b.hidden = !n; } });
    const v = PA.state.verify || 0; const pb = document.getElementById('navPay'); if (pb) { pb.textContent = v > 99 ? '99+' : v; pb.hidden = !v; pb.title = `${v} UPI order${v === 1 ? '' : 's'} awaiting payment`; }
    document.title = (n ? `(${n}) ` : '') + document.title.replace(/^\(\d+\)\s/, '');
  };
  const beep = () => { try { const C = window.AudioContext || window.webkitAudioContext; const c = new C(); const o = c.createOscillator(); const g = c.createGain(); o.connect(g); g.connect(c.destination); o.type = 'sine'; o.frequency.setValueAtTime(880, c.currentTime); o.frequency.setValueAtTime(1175, c.currentTime + .12); g.gain.setValueAtTime(.0001, c.currentTime); g.gain.exponentialRampToValueAtTime(.12, c.currentTime + .02); g.gain.exponentialRampToValueAtTime(.0001, c.currentTime + .4); o.start(); o.stop(c.currentTime + .42); } catch (e) { /* needs a click first */ } };
  async function poll() {
    if (document.hidden || !PA.state.admin || !PA.can('orders.view')) return;
    try {
      const d = await PA.get('/orders/poll?since=' + PA.state.latest);
      PA.state.pending = d.pending; PA.state.verify = d.verify || 0; const heldBefore = PA.state.held || 0; PA.state.held = d.held || 0; PA.updateBadge();
      if (PA.state.held > heldBefore && PA.can('orders.assign')) PA.toast(`${PA.plural(PA.state.held, 'order')} waiting for a shop`, { type: 'err', ms: 7000, action: { label: 'See', fn: () => PA.go('#/orders') } });
      if (!first && d.fresh.length) {
        beep(); const o = d.fresh[0]; const extra = d.fresh.length > 1 ? ` and ${d.fresh.length - 1} more` : '';
        PA.toast(`New order ${o.number} from ${o.name} — ${money(o.total)}${extra}`, { type: 'new', ms: 7000, action: { label: 'Open', fn: () => PA.go('#/orders/' + encodeURIComponent(o.id)) } });
        if (PA.parse().name === 'orders' && PA.views.reloadOrders) PA.views.reloadOrders(); else if (PA.parse().name === 'dashboard') PA.refresh();
      }
      PA.state.latest = d.latest; first = false;
    } catch (e) { /* silent */ }
  }
  /* ---------- notices: the bell. Asked for every 25 seconds, and every 10 for a delivery person ---------- */
  let seenNotice = null; let ntimer = null; let notices = []; const showBell = (n) => $$('[data-bell]').forEach((b) => { b.textContent = n > 99 ? '99+' : n; b.hidden = !n; });
  async function look() {
    if (document.hidden || !PA.state.admin) return;
    try {
      const d = await PA.api('GET', '/notices'); const top = d.rows.length ? Number(d.rows[0].id) : 0; const fresh = seenNotice == null ? [] : d.rows.filter((r) => Number(r.id) > seenNotice && r.kind !== 'new_order'); seenNotice = Math.max(seenNotice || 0, top); notices = d.rows; showBell(d.unread);
      if (fresh.length) { beep(); if (rider() && navigator.vibrate) navigator.vibrate([180, 90, 180]); PA.toast(fresh[0].text + (fresh.length > 1 ? ` (and ${fresh.length - 1} more)` : ''), { type: ['rejected', 'problem', 'late', 'waiting', 'held'].includes(fresh[0].kind) ? 'err' : 'new', ms: 8000, action: { label: 'See', fn: () => PA.acts.notices() } }); if (rider() && PA.reloadRider) PA.reloadRider(); }
    } catch (e) { /* the next one tries again */ }
  }
  PA.acts.notices = () => { PA.modal('Notices', notices.length ? `<ul class="lines nlist">${notices.map((n) => `<li class="${n.read_at ? '' : 'is-new'}" data-act="nopen" data-o="${esc(n.order_id || '')}"><span class="grow"><span class="t">${esc(n.text)}</span><span class="s" style="display:block">${ago(Number(n.at))}</span></span></li>`).join('')}</ul>` : `<div class="empty">${ic('bell')}<h3>Nothing yet</h3></div>`); if (notices.length) { PA.api('POST', '/notices/read', { upto: Number(notices[0].id) }).catch(() => {}); notices = notices.map((n) => ({ ...n, read_at: n.read_at || Date.now() })); showBell(0); } };
  PA.acts.nopen = (l) => { PA.closeModal(); if (rider()) PA.go('#/rider'); else if (l.dataset.o && PA.can('orders.view')) PA.go('#/orders/' + encodeURIComponent(l.dataset.o)); };
  PA.startPoll = () => { first = true; PA.state.latest = 0; clearInterval(timer); poll(); timer = setInterval(poll, 25000); seenNotice = null; clearInterval(ntimer); look(); ntimer = setInterval(look, rider() ? 10000 : 25000); };
  PA.stopPoll = () => { clearInterval(timer); clearInterval(ntimer); if (PA.leaveRider) PA.leaveRider(); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { poll(); look(); } });

  // whether you were signed in last time: it only decides the colour of the opening screen (loader.js)
  const hint = (on) => { try { localStorage.setItem('pl_in', on ? '1' : '0'); } catch (e) { /* private window */ } }; lastBrand();

  window.addEventListener('hashchange', () => PA.route());
})();
