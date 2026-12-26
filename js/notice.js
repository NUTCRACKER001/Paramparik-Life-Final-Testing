/* Paramparik Life — the screens for when something is in the way. They share the layout of the confirmation screen (.fin).

     PL.notice.denied({ title, text, note, handoff })   the store refused the order: a parcel that couldn't be completed
     PL.notice.NetworkRecoveryExperience                .html(v), .set(root, v), .checking(root), .failed(root, say)
                                                        no connection ('cut') or an unknown outcome ('checking'): an interrupted message
     PL.notice.MaintenanceExperience                    .html(v), .start(root), .status(root, v), .button(root, state)
                                                        the shop's server is down (503) or stumbled (500): the leaf repairs the oil press
     PL.notice.NotFoundExperience                       .html({ home, shop }), .start(root)     a page that doesn't exist (also on 404.html)
     PL.notice.play(root)                               the entrance, once

   This file only draws. js/app.js decides which screen is true. The moving parts are in js/motion.js. */
(function (PL) {
  const { esc, icon } = PL.u;
  const M = PL.motion;
  const at = M.at;
  const img = (name, cls, ...p) => M.img('notice/' + name, cls, ...p);
  const preload = () => M.hold([...M.LINK_ART, ...['denied-box', 'denied-front', 'denied-lid', 'denied-warn'].map((n) => 'notice/' + n)]);

  /* ---------- order not placed ---------- */
  const SAFE = ['Nothing was ordered. Your cart and details are safe.', 'Nothing was ordered. The rest of your cart and your details are safe.'];
  function denied(v) {
    return `<div class="fin ntc ntc--denied"><div class="fin__in">
      <div class="fin__stage" aria-hidden="true"><div class="fin__set">
        <i class="fin__light"></i><i class="fin__shadow"></i><i class="ntc__halo" style="${at(25, 5, 50, 50)}"></i>
        <div class="ntc__box">${img('denied-box', '', 25, 50.28, 50.83, 39.58)}${img('denied-lid', 'ntc__lid', 23.19, 46.11, 54.58, 23.89)}${img('denied-warn', 'ntc__warn', 34.86, 16.39, 29.44, 26.11)}${img('denied-front', 'ntc__lip', 25, 56.39, 50.83, 33.47)}</div>
      </div></div>
      <header class="fin__head"><h1>We couldn’t place your order.</h1><p>Something needs attention before we can confirm your order.</p></header>
      <section class="fin__card ntc__card"><span class="ntc__ic">${icon('info')}</span><div><h2>${esc(v.title)}</h2><p>${esc(v.text)}</p><p class="ntc__note" ${v.note ? '' : 'hidden'}>${esc(v.note || '')}</p></div>
        <p class="ntc__safe">${icon('check')}<span>${v.note ? SAFE[1] : SAFE[0]}</span></p></section>
      <div class="fin__foot"><button type="button" data-action="notice-support">Contact Support</button>${v.handoff ? '<button type="button" data-action="order-handoff">Send the order on WhatsApp instead</button>' : ''}</div>
    </div>
    <div class="fin__bar"><div><button type="button" class="btn btn--primary btn--lg" data-action="notice-review">Review Order</button><button type="button" class="btn btn--lg fin__track" data-action="notice-cart">Return to Cart</button></div></div></div>`;
  }

  /* ---------- no connection / checking ---------- */
  const WORDS = {
    cut: () => ({ h: 'Oops! You’re disconnected.', p: 'We can’t reach our store right now. Check your internet connection and try again.', main: ['net-retry', 'Reconnect Now'], second: ['net-shop', 'Return to Shop'], foot: 'Your cart is safe. We’ll be here when you’re back.' }),
    checking: (v) => ({ h: 'Checking your order...', p: v.slow ? 'This is taking longer than usual. We’ll keep checking.' : 'We’re finding out whether your order reached our store.', main: v.slow ? ['net-check', 'Check Again'] : null, second: v.slow ? ['notice-support', 'Contact Support'] : null, foot: 'Your cart is safe. An order is never placed twice.' }),
    back: (v) => ({ h: v.found ? 'Your order reached us.' : 'You’re back online.', p: v.found ? 'Opening your confirmation.' : 'One moment, please.', main: null, second: null, foot: 'Your cart is safe.' })
  };
  const second = (b) => (b ? `<button type="button" class="btn btn--lg fin__track" data-action="${b[0]}">${b[1]}</button>` : '');
  function words(v) {
    const w = WORDS[v.state](v);
    return { head: `<h1>${w.h}</h1><p>${w.p}</p>`, info: v.info ? `<p class="ntc__info">${icon('bag')}<span>${esc(v.info)}</span></p>` : '', foot: `<p>${w.foot}</p>`, bar: (w.main ? M.RecoveryActionButton({ action: w.main[0], label: w.main[1] }) : '') + second(w.second) };
  }
  const NetworkRecoveryExperience = {
    html(v) {
      const w = words(v);
      return `<div class="fin ntc ntc--link is-${v.state}"><div class="fin__in">
        <div class="fin__stage" aria-hidden="true"><div class="fin__set">${M.ConnectionAnimation(v.state)}</div></div>
        <header class="fin__head" data-n="head">${w.head}</header>
        <div class="fin__body" data-n="info">${w.info}</div>
        <p class="ntc__still" role="status" aria-live="polite"></p>
        <div class="fin__foot ntc__foot" data-n="foot">${w.foot}</div>
      </div>
      <div class="fin__bar"><div data-n="bar">${w.bar}</div></div></div>`;
    },
    // moves between 'checking' → 'cut' → 'back' on the same scene
    set(root, v) {
      const fin = root.querySelector('.ntc--link'); if (!fin) return false;
      fin.classList.remove('is-cut', 'is-checking', 'is-back', 'is-trying'); fin.classList.add('is-' + v.state);
      if (v.state !== 'back') M.ConnectionAnimation.light(root, v.state === 'checking' ? 2 : 0);
      M.ConnectionAnimation.set(root, v.state);
      const w = words(v); const b = fin.querySelector('.fin__bar .rab');
      fin.querySelectorAll('[data-n]').forEach((n) => { if (n.dataset.n === 'bar' && v.state === 'back' && b) return; if (n.innerHTML !== w[n.dataset.n]) n.innerHTML = w[n.dataset.n]; });
      if (v.state === 'back' && b) { M.RecoveryActionButton.set(b, 'ok', 'Connection Restored'); if (b.nextElementSibling) b.nextElementSibling.classList.add('is-gone'); } // the button they pressed gives the answer
      fin.querySelector('.ntc__still').textContent = '';
      return true;
    },
    // pressed: the button and the path show the check, lamp by lamp, for as long as the shop is really being asked
    checking(root, label = 'Connecting...') {
      const fin = root.querySelector('.ntc--link'); if (!fin) return;
      fin.classList.add('is-trying'); fin.querySelector('.ntc__still').textContent = '';
      M.RecoveryActionButton.set(fin.querySelector('.rab'), 'checking', label);
      M.LeafMascot.mood(fin.querySelector('.leafy'), 'look'); M.ConnectionAnimation.light(root, 1);
      setTimeout(() => { if (fin.classList.contains('is-trying')) M.ConnectionAnimation.light(root, 2); }, 260);
      setTimeout(() => { if (fin.classList.contains('is-trying')) M.ConnectionAnimation.light(root, 3); }, 620);
    },
    failed(root, say) {
      const fin = root.querySelector('.ntc--link'); if (!fin) return;
      fin.classList.remove('is-trying'); M.RecoveryActionButton.set(fin.querySelector('.rab'), 'failed', 'Try Again');
      M.ConnectionAnimation.light(root, 0); M.LeafMascot.mood(fin.querySelector('.leafy'), 'oh'); fin.querySelector('.ntc__still').textContent = say;
    }
  };

  /* ---------- the shop itself: down for a while (503) or something unexpected (500) ---------- */
  const SERVICE = {
    down: ['Something is being refreshed!', 'Our team is working on making everything run smoothly again. We’ll be back shortly.'],
    error: ['Something went wrong on our side.', 'It’s nothing you did. Please try again in a moment.']
  };
  const STATUS = { down: ['Temporarily unavailable', 'wait'], error: ['Unexpected problem', 'wait'], away: ['No answer. Please check your connection', 'wait'], ready: ['Answering again', 'ok'], back: ['Back to normal', 'ok'] };
  const clock = (t) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  const MaintenanceExperience = {
    html(v) {
      const [h, p] = SERVICE[v.state]; const [st, tone] = STATUS[v.state];
      return `<div class="fin ntc ntc--service ${v.info || v.handoff ? 'has-more' : ''}"><div class="fin__in">
        <div class="fin__stage" aria-hidden="true"><div class="fin__set">${M.OilMachineRepairAnimation()}</div></div>
        <header class="fin__head"><h1>${h}</h1><p>${p}</p></header>
        <dl class="svc"><div><dt>Service status</dt><dd data-s="status" class="is-${tone}" role="status"><i></i><span>${st}</span></dd></div><div><dt>Last checked</dt><dd data-s="at">${clock(v.at)}</dd></div></dl>
        ${v.info ? `<p class="ntc__info">${icon('bag')}<span>${esc(v.info)}</span></p>` : ''}
        ${v.handoff ? '<div class="fin__foot"><button type="button" data-action="order-handoff">Send the order on WhatsApp instead</button></div>' : ''}
      </div>
      <div class="fin__bar"><div>${M.RecoveryActionButton({ action: 'service-retry', label: 'Retry Connection' })}${second(['service-leave', v.browsing ? 'Keep Browsing' : 'Return Home'])}</div></div></div>`;
    },
    start: (root) => M.OilMachineRepairAnimation.start(root),
    status(root, state, time) {
      const d = root.querySelector('[data-s=status]'); if (!d) return; const [st, tone] = STATUS[state];
      if (d.lastChild.textContent !== st) d.lastChild.textContent = st; d.className = 'is-' + tone; if (time) root.querySelector('[data-s=at]').textContent = clock(time);
    },
    button(root, state) { M.RecoveryActionButton.set(root.querySelector('.rab'), state, { checking: 'Checking...', failed: 'Try Again', ok: 'Connection Restored', idle: 'Retry Connection' }[state]); }
  };

  /* ---------- a page that doesn't exist ---------- */
  const NotFoundExperience = {
    html: ({ home, shop }) => `<div class="fin ntc ntc--lost"><div class="fin__in">
        <div class="fin__stage"><div class="fin__set">
          <i class="lost__sun" aria-hidden="true"></i><i class="lost__shade" aria-hidden="true"></i><div class="lost__sign" aria-hidden="true">${M.AnimatedErrorSymbol()}</div>
          <button type="button" class="lost__leaf" data-poke aria-label="Say hello to the leaf">${M.LeafMascot({ moods: ['calm', 'blink', 'look', 'oh', 'glad'], place: at(0, 0, 100, 100) })}</button>
        </div></div>
        <header class="fin__head"><p class="lost__code">404 — PAGE NOT FOUND</p><h1>Looks like this page wandered off!</h1><p>The page you’re looking for doesn’t exist or may have moved.</p></header>
      </div>
      <div class="fin__bar"><div><a class="btn btn--lg btn--primary" href="${esc(home)}" data-action="lost-home">Back to Home</a><a class="btn btn--lg fin__track" href="${esc(shop)}" data-action="lost-shop">Explore Our Products</a></div></div></div>`,
    start(root) { M.LeafMascot.playful(root); }
  };

  // the news about the bag can come a moment after the screen
  const addNote = (root, text) => { const n = root.querySelector('.ntc__note'); if (n) { n.textContent = text; n.hidden = false; root.querySelector('.ntc__safe span').textContent = SAFE[1]; } };

  PL.notice = { preload, addNote, denied, NetworkRecoveryExperience, MaintenanceExperience, NotFoundExperience, play: (root) => PL.orderDone.play(root) };
})(window.PL);
