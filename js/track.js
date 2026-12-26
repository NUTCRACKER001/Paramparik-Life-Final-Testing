/* Paramparik Life — order tracking page (#/track, or #/track?orderId=PL-XXXXXX from a shared link).

     PL.track.mount(root, { orderId, phone })   phone is known only right after ordering in this tab, or after it was entered here; otherwise it is asked for
     PL.track.onOffline(retry), .onTrouble(state, retry), .onSupport(text)   set by js/app.js

   Everything shown is what the store has recorded (POST /api/orders/track). A step is ticked only when the store says so, a place or an
   arrival time appears only when a delivery phone really reported one, and nothing is guessed in between. The mobile number is never put
   in the address. The page asks again by itself while the order is open and somebody is looking.
   Pictures: js/track-scene.js. Map: js/live-map.js. Looks: css/track.css. */
(function (PL) {
  const { esc, icon, money, plural, reduceMotion } = PL.u;
  const svg = (d, cls = '') => `<svg class="tk-i ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const TICK = 'm6 12.600 4 4 8-8.600';
  const STAGES = [ // key, name, icon, first line, second line, scene
    ['new', 'Order placed', 'M6 8.500h12l1 11.500H5zM9 8.500V7a3 3 0 0 1 6 0v1.500', 'Your fresh goodness journey has started!', 'Thank you for your order. The store will look at it and confirm it next.', 'placed'],
    ['confirmed', 'Confirmed', 'M9 4.500h6v3H9zM9 6H6v14h12V6h-3M9 13.500l2 2 4-4', 'We’ve received your order!', 'The store has confirmed it. Next, your items are prepared.', 'confirmed'],
    ['preparing', 'Preparing', 'M10 3.500h4M10.500 3.500V8L8 11v8.500h8V11l-2.500-3V3.500M8 14.500h8', 'Your order is being prepared with care.', 'Your items are being put together.', 'preparing'],
    ['packed', 'Packed', 'm12 3.500 8 4.300v8.400l-8 4.300-8-4.300V7.800zM4 7.800l8 4.300 8-4.300M12 12.100v8.400', 'Freshly packed and ready!', 'Your parcel is closed and waiting to be sent out.', 'packed'],
    ['dispatched', 'Dispatched', 'M3 6.500h11v10H3zM14 10h4l3 3.300v3.200h-7M7 19.200a1.900 1.900 0 1 0 0-3.800 1.900 1.900 0 0 0 0 3.800M17 19.200a1.900 1.900 0 1 0 0-3.800 1.900 1.900 0 0 0 0 3.800', 'Your delivery is on its way!', 'Your parcel has left our store.', 'dispatched'],
    ['out', 'Out for delivery', 'M12 21s6.500-5.600 6.500-11a6.500 6.500 0 0 0-13 0c0 5.400 6.500 11 6.500 11zM12 12.300a2.300 2.300 0 1 0 0-4.600 2.300 2.300 0 0 0 0 4.600', 'Almost there! Your delivery is getting closer.', 'Your delivery partner has started the trip to you.', 'out'],
    ['completed', 'Delivered', 'M4 11.500 12 4.800l8 6.700M6.500 10v9.500h11V10M9.500 14.500l2 2 3.500-3.700', 'Delivered with care. Enjoy the goodness!', 'Your order has reached you.', 'delivered']
  ];
  const PICKUP = [...STAGES.slice(0, 4), ['ready', 'Ready for pickup', STAGES[5][2], 'Your order is ready for pickup!', 'You can collect it from our store.', 'shelf'], ['completed', 'Collected', STAGES[6][2], 'Collected. Enjoy the goodness!', 'Thank you for visiting our store.', 'collected']];
  const GONE = ['cancelled', 'Cancelled', 'M7.500 7.500l9 9M16.500 7.500l-9 9', 'This order was cancelled.', 'Nothing will be delivered. If you have a question, please message us.', 'cancelled'];
  const TROUBLE = { customer_unavailable: ['We couldn’t reach you.', 'Your delivery partner tried to deliver your order. Please message us so we can arrange a new time.'], address_issue: ['We couldn’t find your address.', 'Please message us so we can check the address and send your order again.'], failed: ['Your delivery didn’t work out this time.', 'Please message us and we’ll arrange a new one.'] };

  /* ---------- what the store's answer means ---------- */
  function read(o) {
    const pickup = o.mode === 'Store Pickup'; let list = pickup ? PICKUP : STAGES; const step = (o.delivery || {}).step || '';
    const rank = { new: 0, confirmed: 1, preparing: 2, packed: 3, ready: pickup ? 4 : 3, dispatched: pickup || !step ? 4 : 5, completed: list.length - 1 };
    const off = o.status === 'cancelled', done = o.status === 'completed', st = o.stages || {}; let now = rank[o.status] || 0;
    if (off) { list = [...list.filter(([k], i) => !i || st[k]), GONE]; now = list.length - 1; } // the steps it really reached, and no others
    const times = list.map(([k]) => (k === 'out' ? (o.delivery || {}).startedAt : k === 'ready' ? (st.ready || st.dispatched || {}).at : (st[k] || {}).at) || '');
    const m = { pickup, list, off, done, now, times, step, name: list[now][1], title: list[now][3], text: list[now][4], scene: list[now][5], tone: off || step === 'problem' ? 'warn' : done ? 'done' : 'on' };
    if (o.status === 'ready' && !pickup) m.text = 'Your parcel is ready and waiting for its delivery partner.';
    if (o.status === 'dispatched' && !step && o.courier) m.text = `Your parcel is travelling with ${o.courier}.`;
    if (step === 'arrived' && !done) { m.text = 'Your delivery partner has arrived at your address.'; m.scene = 'arrived'; }
    if (step === 'problem' && !done) { const t = TROUBLE[o.delivery.problem] || TROUBLE.failed; m.name = 'Needs your help'; m.title = t[0]; m.text = t[1]; m.scene = 'problem'; }
    m.key = [o.status, step, (o.delivery || {}).problem || ''].join('|');
    return m;
  }
  const statusText = (o) => read(o).name;
  const payText = (o) => ({ PAID: ['Paid', 'ok'], REFUNDED: ['Refunded', 'ok'], FAILED: ['Payment failed', 'bad'], CANCELLED: ['Payment cancelled', 'bad'] }[o.payStatus] || { FAILED: ['Payment failed', 'bad'], EXPIRED: ['Payment not received', 'due'] }[o.paymentAttemptStatus] || ['Payment pending', 'due']);
  const ist = (iso, f) => { const d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleString('en-IN', Object.assign({ timeZone: 'Asia/Kolkata' }, f)) : ''; };
  const day = (iso) => ist(iso, { day: 'numeric', month: 'short' }), clock = (iso) => ist(iso, { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s?([ap])\.?m\.?$/i, (s, a) => ' ' + a.toUpperCase() + 'M');
  const when = (iso) => (iso ? `${day(iso)}, ${clock(iso)}` : '');

  // The fact beside the order number: a time only where there is one
  function expect(o, m) {
    const live = (o.delivery || {}).live; const last = m.times[m.list.length - 1];
    if (m.off) return ['Cancelled on', when(((o.stages || {}).cancelled || {}).at) || 'Not recorded'];
    if (m.done) return [m.pickup ? 'Collected on' : 'Delivered on', when(last) || 'Not recorded'];
    if (m.pickup) return ['Pickup', m.now === 4 ? 'Ready now' : 'Shown here when it’s ready'];
    if (m.step === 'arrived') return ['Estimated delivery', 'At your address now'];
    if (m.step === 'problem') return ['Estimated delivery', 'To be arranged again'];
    if (live && live.etaMinutes) return ['Estimated delivery', `In about ${live.etaMinutes[0]}–${live.etaMinutes[1]} min`];
    return ['Estimated delivery', 'To be confirmed by the store'];
  }

  /* ---------- the parts of the page ---------- */
  const LEAVES = '<i class="tk-leaf tk-leaf--1"></i><i class="tk-leaf tk-leaf--2"></i><i class="tk-leaf tk-leaf--3"></i>';
  const copy = (val, what) => `<button type="button" class="fin__copy" data-action="copy-val" data-val="${esc(val)}" data-what="${what}" aria-label="Copy ${what.toLowerCase()}">${icon('copy')}</button>`;
  const facts = (o, m) => { const [k, v] = expect(o, m); return `<div><dt>Order ID</dt><dd>${esc(o.orderId)}${copy(o.orderId, 'Order ID')}</dd></div><div><dt>${k}</dt><dd data-t="eta">${esc(v)}</dd></div>`; };
  const words = (m) => `<span class="tk-state"><i></i>${esc(m.name)}</span><h1 tabindex="-1">${esc(m.title)}</h1><p>${esc(m.text)}</p>`;
  const hero = (o, m) => `<section class="tk-card tk-hero" data-tone="${m.tone}">${LEAVES}<div class="tk-hero__txt"><div class="tk-hero__say">${words(m)}</div><dl class="tk-facts">${facts(o, m)}</dl></div><div class="tk-hero__pic">${PL.trackScene.html(m.scene)}</div></section>`;

  const line = (m) => `<section class="tk-card tk-prog"><h2>Order progress</h2><ol class="tk-line" style="--n:${m.list.length}">${m.list.map(([, name, d], i) => `<li style="--i:${i}"><u><b></b></u><i class="tk-dot">${svg(d, 'tk-i--own')}${svg(TICK, 'tk-i--ok')}</i><div><b>${name}</b><small></small></div></li>`).join('')}</ol></section>`;
  function setLine(root, m, from) { // from = the step shown before; the line runs on from there
    root.querySelectorAll('.tk-line li').forEach((li, i) => {
      const past = m.done || i < m.now, cur = !m.done && i === m.now; li.style.setProperty('--d', Math.max(0, i - Math.max(0, from)) * 130 + 'ms');
      li.classList.toggle('is-past', past); li.classList.toggle('is-now', cur); li.classList.toggle('is-bad', cur && m.tone === 'warn'); if (cur || (m.done && i === m.now)) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
      const t = i <= m.now ? m.times[i] : ''; const s = li.querySelector('small'); s.innerHTML = t ? `<time datetime="${esc(t)}"><span>${day(t)}</span> <span>${clock(t)}</span></time>` : '';
    });
  }

  const ago = (s) => (s < 45 ? 'just now' : s < 90 ? 'a minute ago' : s < 3600 ? `${Math.round(s / 60)} min ago` : `at ${clock(new Date(Date.now() - s * 1000).toISOString())}`);
  const far = (km) => (km < 1 ? `${Math.max(50, Math.round(km * 20) * 50)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`);
  // the card about the road, once the parcel has left
  function wayKind(o, m) { if (m.pickup || m.off || m.done || o.status !== 'dispatched' || m.step === 'problem') return ''; return (o.delivery || {}).live ? 'live' : m.step ? 'quiet' : o.trackingId || o.courier ? 'courier' : 'none'; }
  function way(o, m, kind) {
    if (!kind) return '';
    if (kind === 'live') return `<section class="tk-card tk-way tk-way--live"><div class="tk-way__top"><h2>Live delivery</h2><span class="tk-seen"><i></i><span data-t="seen"></span></span></div><div class="tk-map" role="group" aria-label="Map of your delivery"></div><p class="tk-way__plain">The map picture can’t be loaded just now. The distance and times below are live.</p><dl class="tk-road"><div><dt>Remaining distance</dt><dd data-t="km"></dd></div><div><dt>Estimated arrival</dt><dd data-t="eta2"></dd></div><div><dt>Last location update</dt><dd data-t="last"></dd></div></dl><p class="tk-fine" data-t="fine"></p></section>`;
    const text = { none: 'Live tracking will be available once your delivery partner starts the trip.', quiet: m.step === 'arrived' ? 'Your delivery partner is at your address. This trip has no live location.' : 'Your delivery partner is on the way. This trip has no live location, so we can’t show it on a map.', courier: o.courier ? `Your parcel is with ${o.courier}, so there’s no live map here.${o.trackingId ? ' You can follow it with your tracking ID.' : ''}` : 'You can follow your parcel with your tracking ID.' }[kind];
    return `<section class="tk-card tk-way tk-way--note"><span class="tk-way__ic">${svg(STAGES[5][2])}</span><div><h2>Live delivery</h2><p>${esc(text)}</p>${o.trackingId ? `<p class="tk-awb"><small>Tracking ID</small><b>${esc(o.trackingId)}</b>${copy(o.trackingId, 'Tracking ID')}</p>` : ''}</div></section>`;
  }

  const pic = (i, big) => `<span class="tk-pic ${big ? '' : 'tk-pic--s'}">${i.image ? `<img src="${esc(i.image)}" alt="" loading="lazy" onerror="this.remove()">` : ''}${icon('bag')}</span>`;
  function goods(o, m, open) {
    const [pay, tone] = payText(o); const n = o.items.reduce((s, i) => s + i.qty, 0); const first = o.items[0] || { name: 'Your order' }; const more = o.items.length - 1;
    const dl = m.pickup ? 'Free (pickup)' : !o.deliveryKnown ? 'To be confirmed' : +o.deliveryCharge ? money(o.deliveryCharge) : 'Free';
    const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    return `<section class="tk-card tk-goods ${open ? 'is-open' : ''}"><h2><button type="button" class="tk-goods__top" data-trk="fold" aria-expanded="${Boolean(open)}" aria-controls="tkFold"><span class="tk-pics">${o.items.slice(0, 3).map((i) => pic(i)).join('')}</span>
        <span class="tk-goods__sum"><b>${esc(first.name)}${more > 0 ? ` <em>+ ${more} more</em>` : ''}</b><small>${plural(n, 'item')} · ${esc(money(o.grandTotal))}</small></span><span class="fin__tag fin__tag--${tone}">${esc(pay)}</span><span class="tk-goods__more">${icon('chev-d')}</span></button></h2>
      <div class="tk-fold" id="tkFold"><div class="tk-fold__in"><div class="tk-goods__body"><ul class="tk-items">${o.items.map((i) => `<li>${pic(i, true)}<div><b>${esc(i.name)}</b><small>${esc(i.label)} · Quantity ${i.qty}</small></div><span>${i.lineTotal == null ? '' : esc(money(i.lineTotal))}</span></li>`).join('')}</ul>
        <dl class="tk-dl">${row('Order number', esc(o.orderId))}${row('Order date', esc(when(o.createdAt)))}${row('Payment', `<span class="fin__tag fin__tag--${tone}">${esc(pay)}</span>`)}${m.pickup ? row('Delivery', 'Store pickup') : row('Delivery address', (o.address || []).map(esc).join('<br>') || 'Not recorded')}${o.courier ? row('Courier', esc(o.courier)) : ''}${o.trackingId ? row('Tracking ID', esc(o.trackingId) + copy(o.trackingId, 'Tracking ID')) : ''}
          <div class="tk-dl__line"><dt>Items</dt><dd>${esc(money(o.subtotal))}</dd></div>${row('Delivery charge', dl)}<div class="tk-dl__sum"><dt>Order total${o.deliveryKnown || m.pickup ? '' : ' <small>excluding delivery</small>'}</dt><dd>${esc(money(o.grandTotal))}</dd></div></dl></div></div></div></section>`;
  }
  const acts = (m) => `<div class="tk-acts">${m.done ? '<button type="button" class="btn btn--primary btn--lg" data-trk="details">View order details</button>' : ''}<button type="button" class="btn btn--wa btn--lg" data-trk="help">${icon('wa')} ${m.tone === 'warn' ? 'Message us' : 'Get help on WhatsApp'}</button><button type="button" class="btn btn--secondary btn--lg" data-trk="again">Refresh status</button></div>
    <p class="tk-foot"><span data-t="asked"></span><button type="button" data-trk="other">Track another order</button></p>`;

  const skeleton = () => `<div class="wrap trk trk--wait" aria-busy="true"><p class="sr" role="status">Looking up your order…</p><section class="tk-card tk-hero"><div class="tk-hero__txt"><i class="sk" style="width:104px;height:28px"></i><i class="sk" style="width:86%;height:34px"></i><i class="sk" style="width:64%;height:34px"></i><i class="sk" style="width:74%;height:16px"></i><i class="sk sk--box"></i></div><div class="tk-hero__pic"><i class="sk sk--pic"></i></div></section>
    <section class="tk-card tk-prog"><i class="sk" style="width:130px;height:20px"></i><div class="sk-line">${'<i class="sk"></i>'.repeat(7)}</div></section><section class="tk-card"><div class="sk-row"><i class="sk"></i><span><i class="sk" style="width:62%;height:16px"></i><i class="sk" style="width:38%;height:13px"></i></span></div></section><p class="tk-slow" hidden>This is taking longer than usual. We’re still asking the store…</p></div>`;

  /* ---------- asking for the order ---------- */
  let cur = null, turn = 0; // cur = the order on the screen; only the latest request may draw
  const MEM = 'pl_track'; const mem = { get() { try { return JSON.parse(sessionStorage.getItem(MEM)) || {}; } catch (e) { return {}; } }, set(v) { try { if (v) sessionStorage.setItem(MEM, JSON.stringify(v)); else sessionStorage.removeItem(MEM); } catch (e) { /* asked again after a refresh */ } } };
  const cheered = { has(id) { try { return sessionStorage.getItem('pl_cheered') === id; } catch (e) { return false; } }, add(id) { try { sessionStorage.setItem('pl_cheered', id); } catch (e) { /* fine */ } } };

  function drop() { if (!cur) return; clearTimeout(cur.timer); clearInterval(cur.clock); if (cur.watch) cur.watch(); if (cur.map) cur.map.stop(); cur = null; }
  function form(root, v, error) {
    drop();
    root.innerHTML = `<div class="wrap trk trk--ask"><section class="tk-card tk-hero" data-tone="on">${LEAVES}<div class="tk-hero__txt"><div class="tk-hero__say"><h1 tabindex="-1">Track your order</h1><p>Enter your order number and the mobile number you ordered with.</p></div>
      <form id="trkForm" novalidate>
        ${error ? `<div class="trk__err" role="alert">${icon('info')}<span>${esc(error)}</span></div>` : ''}
        <div class="fields">
          <div class="field"><label for="t_id">Order number</label><input id="t_id" value="${esc(v.orderId || '')}" placeholder="PL-XXXXXX" autocomplete="off" autocapitalize="characters" spellcheck="false"></div>
          <div class="field"><label for="t_phone">Mobile number</label><div class="phone"><span>+91</span><input id="t_phone" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="98765 43210" value="${esc(v.phone || '')}"></div></div>
        </div>
        <button class="btn btn--primary btn--lg btn--block" type="submit">Track order</button>
      </form></div><div class="tk-hero__pic">${PL.trackScene.html('placed')}</div></section></div>`;
    root.querySelector('#trkForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const next = { orderId: root.querySelector('#t_id').value.trim().toUpperCase(), phone: root.querySelector('#t_phone').value.replace(/\D/g, '').slice(-10) };
      if (!next.orderId || next.phone.length !== 10) return form(root, next, !next.orderId ? 'Please enter your order number.' : 'Please enter your 10-digit mobile number.');
      load(root, next);
    });
  }
  const LIMIT = 'Too many tries. Please wait a few minutes and try again.';
  async function load(root, v) {
    drop(); const mine = ++turn; root.innerHTML = skeleton(); window.scrollTo({ top: 0, behavior: 'instant' });
    const slow = setTimeout(() => { const s = root.querySelector('.tk-slow'); if (s && mine === turn) s.hidden = false; }, 6000);
    try {
      const o = await PL.api.trackOrder(v.orderId, v.phone); clearTimeout(slow);
      if (mine === turn) show(root, o, v);
    } catch (err) {
      clearTimeout(slow);
      if (mine !== turn) return;
      if (err.offline && PL.track.onOffline && !(await PL.net.reach()) && mine === turn) { form(root, v); return PL.track.onOffline(() => PL.track.mount(root, v)); }
      if (mine !== turn) return;
      if (err.status >= 500 && PL.track.onTrouble && await PL.net.reach() !== 'unset' && mine === turn) { form(root, v); return PL.track.onTrouble([502, 503, 504].includes(err.status) ? 'down' : 'error', () => PL.track.mount(root, v)); }
      if (mine !== turn) return;
      if (err.status === 404) mem.set(null);
      form(root, v, err.offline ? 'We couldn’t reach the store. Please check your connection and try again.' : err.status === 404 ? err.message : err.status === 429 ? LIMIT : 'Tracking isn’t available just now. Please try again in a moment.');
    }
  }

  /* ---------- on the screen ---------- */
  const t = (name) => cur.root.querySelector(`[data-t=${name}]`); const say = (name, text) => { const e = t(name); if (e && e.textContent !== text) e.textContent = text; };
  function show(root, o, v) {
    const m = read(o); mem.set({ orderId: o.orderId, phone: v.phone });
    const link = '#/track?orderId=' + encodeURIComponent(o.orderId); if (location.hash.startsWith('#/track') && location.hash !== link) history.replaceState(history.state, '', link); // a refresh finds the same order again
    const kind = wayKind(o, m); const wide = window.innerWidth >= 960;
    root.innerHTML = `<div class="wrap trk is-in"><p class="sr" role="status" id="tkSay"></p><div class="tk-note" hidden role="status"></div>${hero(o, m)}${line(m)}<div class="tk-wayslot">${way(o, m, kind)}</div>${goods(o, m, wide)}<div class="tk-actslot">${acts(m)}</div></div>`;
    cur = { root, v, o, m, kind, at: Date.now(), timer: 0, clock: 0, map: null, watch: null };
    root.onclick = press; requestAnimationFrame(() => requestAnimationFrame(() => { if (cur && cur.root === root) setLine(root, cur.m, 0); }));
    liveBits(); cheer(o, m); cur.clock = setInterval(tick, 5000); plan(); if (m.list[m.now + 1]) PL.trackScene.preload(m.list[m.now + 1][5]);
    const h = root.querySelector('h1'); if (h) h.focus({ preventScroll: true });
  }
  // A newer answer from the store: only what is different changes, and only what changed moves
  function update(o) {
    const c = cur, was = c.o, before = c.m; if (o.updatedAt && was.updatedAt && o.updatedAt < was.updatedAt) return; // an older answer that arrived late
    const m = read(o); c.o = o; c.m = m; c.at = Date.now(); const root = c.root;
    if (m.key !== before.key) {
      const say2 = root.querySelector('.tk-hero__say'), picBox = root.querySelector('.tk-hero__pic'), old = picBox.querySelector('.tsc'); const soft = root.animate && !reduceMotion();
      root.querySelector('.tk-hero').dataset.tone = m.tone; say2.innerHTML = words(m); picBox.insertAdjacentHTML('beforeend', PL.trackScene.html(m.scene));
      if (soft && old) { old.classList.add('is-leaving'); const E = 'cubic-bezier(.22,.8,.3,1)'; old.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-5%) scale(.97)' }], { duration: 320, easing: 'ease-in', fill: 'forwards' }).finished.then(() => old.remove(), () => old.remove()); picBox.lastElementChild.animate([{ opacity: 0, transform: 'translateX(6%) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 620, delay: 180, easing: E, fill: 'backwards' }); [...say2.children].forEach((n, i) => n.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 480, delay: 120 + i * 70, easing: E, fill: 'backwards' })); } else if (old) old.remove();
      if (m.list.length !== before.list.length || m.off) { root.querySelector('.tk-prog').outerHTML = line(m); setLine(root, m, 0); } else setLine(root, m, before.now);
      root.querySelector('#tkSay').textContent = `${m.name}. ${m.title}`; root.querySelector('.tk-actslot').innerHTML = acts(m); cheer(o, m); if (m.list[m.now + 1]) PL.trackScene.preload(m.list[m.now + 1][5]);
    }
    const kind = wayKind(o, m); if (kind !== c.kind || (kind !== 'live' && (o.trackingId !== was.trackingId || o.courier !== was.courier || m.key !== before.key))) { if (c.map) { c.map.stop(); c.map = null; } c.kind = kind; root.querySelector('.tk-wayslot').innerHTML = way(o, m, kind); }
    const f = root.querySelector('.tk-facts'), html = facts(o, m); if (f.innerHTML !== html) f.innerHTML = html;
    const bits = (x) => JSON.stringify([x.payStatus, x.paymentAttemptStatus, x.courier, x.trackingId, x.items, x.address, x.deliveryCharge, x.deliveryKnown, x.grandTotal]); if (bits(o) !== bits(was)) { const g = root.querySelector('.tk-goods'); g.outerHTML = goods(o, m, g.classList.contains('is-open')); }
    note(''); liveBits(); plan();
  }
  function liveBits() {
    const { o, m, kind, root } = cur;
    if (kind === 'live') {
      const l = o.delivery.live; const box = root.querySelector('.tk-map'); if (!cur.map) { cur.map = PL.LiveMap(box); const plain = () => root.querySelector('.tk-way').classList.add('is-plain'); box.addEventListener('lmap:plain', plain); if (box.classList.contains('is-plain')) plain(); }
      cur.map.set({ rider: { lat: l.lat, lng: l.lng }, home: l.home, stale: l.ageSeconds > 300 });
      say('km', l.km == null ? 'Not known' : m.step === 'arrived' ? 'At your address' : `About ${far(l.km)}`);
      say('eta2', m.step === 'arrived' ? 'Here now' : l.etaMinutes ? `In ${l.etaMinutes[0]}–${l.etaMinutes[1]} min` : 'Not known yet');
      say('fine', `${l.home ? 'The dotted line joins the two places directly; it isn’t the road. Distance is measured the same way.' : 'Your order has no map pin, so we can’t show how far away it is.'}${l.etaMinutes ? ' The arrival time comes from how fast this trip has moved in the last minutes, so it can change.' : ''}`);
    }
    tick();
  }
  function tick() { // the clock on the page; no request
    if (!cur) return; if (cur.root.hidden) return drop();
    const s = (Date.now() - cur.at) / 1000; const l = cur.kind === 'live' && cur.o.delivery.live;
    if (l) { const age = l.ageSeconds + s; say('last', ago(age).replace(/^./, (a) => a.toUpperCase())); say('seen', age > 300 ? 'Location is old' : 'Live'); cur.root.querySelector('.tk-way').classList.toggle('is-stale', age > 300); }
    say('asked', cur.lost ? '' : `Checked ${ago(s)}`);
  }

  /* ---------- staying up to date ---------- */
  const over = (o) => ['completed', 'cancelled'].includes(o.status);
  const gap = () => (cur.busy ? 180000 : cur.kind === 'live' ? 20000 : cur.o.status === 'dispatched' ? 45000 : 90000);
  function plan() { clearTimeout(cur.timer); if (!over(cur.o)) cur.timer = setTimeout(() => refresh(), gap()); }
  async function refresh(byHand) {
    const c = cur; if (!c) return; if (c.root.hidden) return drop();
    if (document.hidden) return; // continues when somebody looks again
    if (c.asking) return; c.asking = true; clearTimeout(c.timer); const mine = turn;
    const b = byHand && c.root.querySelector('[data-trk=again]'); if (b) { b.setAttribute('aria-disabled', 'true'); b.textContent = 'Checking…'; }
    let o, err; try { o = await PL.api.trackOrder(c.v.orderId, c.v.phone); } catch (e) { err = e; }
    c.asking = false; if (cur !== c || mine !== turn) return; if (c.root.hidden) return drop();
    const b2 = c.root.querySelector('[data-trk=again]'); if (b2) { b2.removeAttribute('aria-disabled'); b2.textContent = 'Refresh status'; }
    if (o) { c.busy = false; c.fails = 0; return update(o); }
    if (err.status === 404) { mem.set(null); return form(c.root, c.v, err.message); }
    if (err.status === 429) { c.busy = true; if (byHand) note(LIMIT, 'slow'); return plan(); }
    lost(err.offline ? 'We can’t reach the store. Please check your connection.' : 'The store isn’t answering just now.');
  }
  // The order stays on the screen, marked as old, until the store answers again
  function lost(text) {
    if (!cur) return; note(`${text} You’re seeing the last update, from ${clock(new Date(cur.at).toISOString())}.`, 'lost'); tick();
    if (cur.watch) return; const c = cur; clearTimeout(c.timer); c.fails = (c.fails || 0) + 1;
    if (c.fails > 2) { c.timer = setTimeout(() => refresh(), 60000); return; } // the store answers, but not this question: don't keep pressing
    c.watch = PL.net.watch(() => { c.watch = null; if (cur === c) refresh(); }, { well: true });
  }
  function note(text, kind) { const n = cur.root.querySelector('.tk-note'); cur.lost = kind === 'lost'; cur.root.querySelector('.trk').classList.toggle('is-lost-link', cur.lost); if (!text) { if (cur.watch) { cur.watch(); cur.watch = null; } n.hidden = true; n.textContent = ''; return; } n.innerHTML = `${icon('info')}<span>${esc(text)}</span>`; n.hidden = false; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && cur && !over(cur.o) && Date.now() - cur.at > 10000) refresh(); });
  addEventListener('offline', async () => { const c = cur; if (c && !c.root.hidden && !(await PL.net.reach(3000)) && cur === c) lost('We can’t reach the store. Please check your connection.'); });

  function cheer(o, m) { // once per order, and only when the store says "Delivered"
    if (!m.done || cheered.has(o.orderId)) return; cheered.add(o.orderId); if (reduceMotion()) return;
    const h = cur.root.querySelector('.tk-hero'); const b = document.createElement('div'); b.className = 'tk-cheer'; b.setAttribute('aria-hidden', 'true');
    b.innerHTML = Array.from({ length: 12 }, (_, i) => { const a = (-165 + i * 12.7) * Math.PI / 180, r = 34 + (i * 37 % 22); return `<i class="tk-leaf" style="--x:${(Math.cos(a) * r).toFixed(1)};--y:${(Math.sin(a) * r).toFixed(1)};--r:${(i * 83) % 320 - 160}deg;--w:${i * 45 % 260}ms;--s:${(0.6 + (i * 29 % 50) / 100).toFixed(2)}"></i>`; }).join('');
    h.append(b); setTimeout(() => b.remove(), 4200);
  }
  function press(e) {
    const b = e.target.closest('[data-trk]'); if (!b || !cur) return; const what = b.dataset.trk; const g = cur.root.querySelector('.tk-goods');
    const fold = (on) => { g.classList.toggle('is-open', on); g.querySelector('[data-trk=fold]').setAttribute('aria-expanded', on); };
    if (what === 'fold') fold(!g.classList.contains('is-open'));
    if (what === 'details') { fold(true); g.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); }
    if (what === 'again' && b.getAttribute('aria-disabled') !== 'true') refresh(true);
    if (what === 'help' && PL.track.onSupport) PL.track.onSupport(`Hello ${PL.config.brand.name}, I have a question about my order ${cur.o.orderId} (${cur.m.name}).`);
    if (what === 'other') { mem.set(null); turn++; const root = cur.root; if (location.hash.startsWith('#/track?')) history.replaceState(history.state, '', '#/track'); form(root, {}); root.querySelector('#t_id').focus(); }
  }

  PL.track = {
    payText, statusText,
    mount(root, v = {}) {
      turn++; drop(); const m = mem.get(); const phone = v.phone || (v.orderId && m.orderId === v.orderId ? m.phone : '');
      if (v.orderId && phone) load(root, { orderId: v.orderId, phone }); else form(root, v);
    }
  };
})(window.PL);
