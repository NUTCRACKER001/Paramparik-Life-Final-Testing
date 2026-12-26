/* Paramparik Life — the moment an order is confirmed.

     PL.orderDone.bloom(track, thumb)      the confirmed slider grows into the new screen (resolves when the screen is covered)
     PL.orderDone.html(view)               the finished screen, as plain HTML: this is what stays, with or without animation
     PL.orderDone.play(root)               the parcel story on top of it, once
     PL.orderDone.preload()                fetches the parcel pictures while the customer is still filling in the form

   This file only draws. Everything it says (order number, status, payment, tracking ID) comes from the server's answer; it is never
   shown before that answer, and it never says that a payment or a WhatsApp message arrived. Art: scripts/render_parcel.py. */
(function (PL) {
  const { esc, icon, reduceMotion } = PL.u;
  const ART = 'assets/order/';
  // where each layer sits on the square stage, in % — printed by scripts/render_parcel.py
  const LAYERS = [
    ['lid-off', 10, 32.78, 50.56, 42.36], ['buddy', 64.03, 22.64, 22.36, 35.69], ['box', 22.08, 38.89, 56.67, 47.08],
    ['tick', 35.56, 14.44, 29.17, 24.31], ['box-front', 22.08, 45.14, 56.67, 40.83], ['lid', 19.86, 32.64, 61.39, 26.81]
  ];
  const LEAVES = [['leaf-a', 9, 13, 13], ['leaf-b', 82, 52, 14], ['leaf-b', 24, 4, 8]]; // file, left, top, width
  const SPARKS = [[30, 24, 5], [69, 13, 6], [59, 4, 4], [17, 42, 4], [90, 33, 5]];
  const at = (l, t, w, h) => `left:${l}%;top:${t}%;width:${w}%${h ? `;height:${h}%` : ''}`;
  const img = (name, cls, style) => `<img class="${cls}" src="${ART}${name}.webp" alt="" style="${style}" draggable="false">`;

  let ready = null;
  function preload() {
    return ready || (ready = Promise.all([...LAYERS, ...LEAVES].map(([n]) => { const i = new Image(); i.src = `${ART}${n}.webp`; return i.decode ? i.decode().catch(() => {}) : null; })));
  }

  const stage = () => `<div class="fin__stage" aria-hidden="true"><div class="fin__set">
      <i class="fin__light"></i><i class="fin__shadow"></i>
      <div class="fin__parcel">${LAYERS.map(([n, ...p]) => (n === 'tick' ? `<i class="fin__glow" style="${at(28, 4, 44, 44)}"></i>` : '') + img(n, `fin__l fin__l--${n}`, at(...p))).join('')}</div>
      ${LEAVES.map(([n, l, t, w], i) => img(n, `fin__leaf fin__leaf--${i + 1}`, at(l, t, w))).join('')}
      ${SPARKS.map(([l, t, w], i) => `<svg class="fin__spark" viewBox="0 0 20 20" style="${at(l, t, w)};--k:${i}"><path d="M10 0c.8 6 4 9.2 10 10-6 .8-9.2 4-10 10-.8-6-4-9.2-10-10 6-.8 9.2-4 10-10z"/></svg>`).join('')}
    </div></div>`;

  /* v: { orderId, date, status, pay: {text, tone}, trackingId, courier, total, text, body, actions, foot } — body/actions/foot are ready-made HTML */
  function html(v) {
    const copy = (val, what) => `<button type="button" class="fin__copy" data-action="copy-val" data-val="${esc(val)}" data-what="${esc(what)}" aria-label="Copy ${esc(what.toLowerCase())}">${icon('copy')}</button>`;
    return `<div class="fin"><div class="fin__in">
      <img class="fin__brand" src="assets/brand/logo.png" alt="Paramparik Life">
      ${stage()}
      <header class="fin__head"><h1>Order confirmed!</h1><p>Your order has found its way to us.</p><p>Thank you for choosing ${esc(PL.config.brand.name)}.</p></header>
      <dl class="fin__card">
        <div class="fin__row"><dt>Order number</dt><dd><b>${esc(v.orderId)}</b>${copy(v.orderId, 'Order number')}</dd></div>
        <div class="fin__row fin__row--track"><dt>Tracking ID</dt><dd data-fin="tracking">${tracking(v)}</dd></div>
        <div class="fin__row"><dt>Order date</dt><dd>${esc(v.date)}</dd></div>
        <div class="fin__row"><dt>Order status</dt><dd data-fin="status">${esc(v.status)}</dd></div>
        <div class="fin__row fin__row--wide"><dt>Payment</dt><dd data-fin="pay">${payment(v)}</dd></div>
      </dl>
      <div class="fin__body">${v.body}</div>
      <div class="fin__foot">${v.foot}</div>
    </div>
    <div class="fin__bar"><div>${v.actions}</div></div></div>`;
  }
  const tracking = (v) => (v.trackingId ? `<b>${esc(v.trackingId)}</b>${v.courier ? `<small>${esc(v.courier)}</small>` : ''}<button type="button" class="fin__copy" data-action="copy-val" data-val="${esc(v.trackingId)}" data-what="Tracking ID" aria-label="Copy tracking ID">${icon('copy')}</button>` : '<span class="fin__soon">Added at dispatch</span>');
  const payment = (v) => `<b>${esc(v.total)}</b><span class="fin__tag fin__tag--${v.pay.tone}">${esc(v.pay.text)}</span>`;

  /* ---------- slider → screen ---------- */
  function bloom(track, thumb) {
    if (reduceMotion() || !track.animate || !track.offsetWidth) return Promise.resolve(() => {});
    const r = track.getBoundingClientRect(), t = thumb.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight;
    const wrap = document.createElement('div'); wrap.className = 'bloom'; wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML = `<i class="bloom__green"></i><i class="bloom__ivory"></i><i class="bloom__tick">${thumb.querySelector('.slide__arrow').outerHTML}</i>`;
    const [green, ivory, tick] = wrap.children;
    [green, ivory].forEach((n) => { n.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border-radius:${r.height / 2}px`; });
    tick.style.cssText = `left:${t.left}px;top:${t.top}px;width:${t.width}px;height:${t.height}px`;
    // the tick keeps changing in the slider while it travels: follow it until it has settled
    const from = thumb.querySelectorAll('.slide__arrow path'), to = tick.querySelectorAll('path'); const t0 = performance.now();
    document.body.append(wrap);
    (function follow() { to.forEach((p, i) => p.setAttribute('d', from[i].getAttribute('d') || '')); if (performance.now() - t0 < 380 && wrap.isConnected) requestAnimationFrame(follow); })();
    const dx = W / 2 - (r.left + r.width / 2), dy = H / 2 - (r.top + r.height / 2);
    const full = `translate(${dx}px,${dy}px) scale(${(W / r.width) * 1.25},${(H / r.height) * 1.6})`;
    const wide = `translate(${dx * 0.3}px,${dy * 0.06}px) scale(${1 + (Math.min(W, 900) / r.width - 1) * 0.6},1.25)`;
    const grow = [{ transform: 'none', easing: 'cubic-bezier(.3,.6,.4,1)' }, { transform: wide, offset: 0.34, easing: 'cubic-bezier(.55,0,.2,1)' }, { transform: full }];
    const opt = { duration: 460, delay: 90, fill: 'both' };
    green.animate(grow, opt);
    const cover = ivory.animate(grow, opt);
    ivory.animate([{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1, offset: 0.92 }, { opacity: 1 }], opt);
    const tx = W / 2 - (t.left + t.width / 2), ty = H * 0.44 - (t.top + t.height / 2);
    tick.animate([{ transform: 'none', opacity: 1 }, { transform: 'scale(1.14)', opacity: 1, offset: 0.3 }, { transform: `translate(${tx * 0.8}px,${ty * 0.8}px) scale(1.25)`, opacity: 1, offset: 0.72 }, { transform: `translate(${tx}px,${ty}px) scale(.7)`, opacity: 0 }], { duration: 640, delay: 90, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' });
    const lift = () => { const a = wrap.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, delay: 40, easing: 'ease-out', fill: 'both' }); const end = () => wrap.remove(); a.finished.then(end, end); setTimeout(end, 700); };
    return Promise.race([cover.finished, new Promise((ok) => setTimeout(ok, 900))]).then(() => lift, () => lift); // a page in the background doesn't animate: go on anyway
  }

  /* ---------- the parcel, once ---------- */
  function play(root) {
    const fin = root.querySelector('.fin'); if (!fin || reduceMotion() || !fin.getAnimations) return;
    const s = fin.querySelector('.fin__stage').getBoundingClientRect();
    fin.style.setProperty('--from-y', Math.round(Math.max(0, window.innerHeight * 0.46 - (s.top + s.height / 2))) + 'px'); // begins in the visual centre
    fin.classList.add('is-playing');
    const all = () => fin.getAnimations({ subtree: true }).filter((a) => a.effect.getComputedTiming().endTime !== Infinity); // not the ones that go on quietly
    const end = () => { fin.removeEventListener('click', skip, true); fin.removeEventListener('keydown', skip, true); fin.classList.remove('is-playing'); };
    // A tap goes straight to the finished screen; buttons that aren't visible yet can't be pressed by accident.
    const skip = (e) => {
      const b = e.target.closest && e.target.closest('button,a');
      const seen = b && fin.contains(b) && [...(function* () { for (let n = b; n && n !== fin; n = n.parentElement) yield n; })()].every((n) => +getComputedStyle(n).opacity > 0.6);
      if (e.type === 'keydown' && !['Enter', ' ', 'Escape'].includes(e.key)) return;
      if (!seen) { e.preventDefault(); e.stopPropagation(); }
      all().forEach((a) => a.finish());
    };
    fin.addEventListener('click', skip, true); fin.addEventListener('keydown', skip, true);
    Promise.allSettled(all().map((a) => a.finished)).then(end);
  }

  PL.orderDone = { preload, html, tracking, payment, bloom, play };
})(window.PL);
