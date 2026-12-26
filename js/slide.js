/* Paramparik Life — slide-to-confirm control (reusable, no dependencies).

     const s = PL.slide({ label: 'Slide to Place Order', tapLabel: 'Tap to Place Order', onConfirm() {…} });
     parent.append(s.el);
     s.update({ amount: '₹305', note: 'excl. delivery' });
     s.set('processing' | 'success' | 'error' | 'idle', { title, text, actions });

   It only reports the gesture. The caller does the real work in onConfirm and says what happened with set(): the control never
   shows progress or success by itself. After a confirm it stays locked until set('idle') or set('error'), so one swipe is one call. */
(function (PL) {
  const { esc, icon, reduceMotion } = PL.u;
  const DONE_AT = 0.92;   // how far along counts as confirmed
  const PAD = 6;          // gap between thumb and track, same as --slide-pad in css/slide.css

  PL.slide = function (opts) {
    const o = Object.assign({ label: 'Slide to confirm', retryLabel: 'Slide to Try Again', tapLabel: 'Tap to confirm', altLabel: 'Can’t slide? Tap instead', backLabel: 'Use the slider', onConfirm() {} }, opts);
    const el = document.createElement('div');
    el.className = 'slide'; el.dataset.state = 'idle'; el.dataset.mode = 'slide';
    el.innerHTML = `<div class="slide__msg" role="alert" hidden></div>
      <div class="slide__track">
        <span class="slide__clip" aria-hidden="true"><i class="slide__fill"></i></span>
        <span class="slide__label" aria-hidden="true"><b></b><small></small></span>
        <span class="slide__hint" aria-hidden="true">${icon('chev')}${icon('chev')}${icon('chev')}</span>
        <span class="slide__busy" aria-hidden="true"><b></b><i><u></u><u></u><u></u></i></span>
        <button type="button" class="slide__tap"></button>
        <button type="button" class="slide__thumb" role="slider" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <svg class="slide__ring" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="17"/></svg>
          <svg class="slide__arrow" viewBox="0 0 52 52" aria-hidden="true"><path/><path/></svg>
        </button>
      </div>
      <button type="button" class="slide__alt"></button>
      <span class="sr" role="status" aria-live="polite"></span>`;
    const q = (s) => el.querySelector(s);
    const track = q('.slide__track'), thumb = q('.slide__thumb'), fill = q('.slide__fill'), label = q('.slide__label'), hint = q('.slide__hint');
    const tap = q('.slide__tap'), alt = q('.slide__alt'), msg = q('.slide__msg'), live = q('[role=status]');
    const [shaft, head] = el.querySelectorAll('.slide__arrow path');
    let state = 'idle', locked = false, pos = 0, drag = null, frame = 0, amount = '', note = '';

    /* ---------- position: only transforms and opacity change, so nothing around it is laid out again ---------- */
    const reach = () => Math.max(1, track.clientWidth - thumb.offsetWidth - PAD * 2);
    const part = () => Math.min(1, Math.max(0, pos / reach()));
    function paint() {
      frame = 0; const p = part();
      thumb.style.transform = `translate3d(${pos}px,0,0)`;
      fill.style.transform = `translate3d(${pos}px,0,0)`;
      label.style.opacity = hint.style.opacity = state === 'idle' || state === 'error' ? String(Math.max(0, 1 - p * 1.7)) : '';
      thumb.setAttribute('aria-valuenow', Math.round(p * 100));
    }
    const move = (x) => { pos = x; if (!frame) frame = requestAnimationFrame(paint); };
    function glide(x) { el.classList.add('is-gliding'); pos = x; if (frame) cancelAnimationFrame(frame); paint(); }
    const stopGlide = () => el.classList.remove('is-gliding');
    const home = () => glide(0);

    /* ---------- the arrow is three points and a shaft; the same three points move to become the tick ---------- */
    const ARROW = [27.5, 18.5, 35, 26, 27.5, 33.5], TICK = [16.5, 26.5, 23.2, 33.2, 36, 19.5];
    let morphing = 0;
    function shape(k) {
      const p = ARROW.map((a, i) => (a + (TICK[i] - a) * k).toFixed(2));
      head.setAttribute('d', `M${p[0]} ${p[1]}L${p[2]} ${p[3]}L${p[4]} ${p[5]}`);
      const left = 17 + 18 * Math.min(1, Math.max(0, k) * 1.6); shaft.setAttribute('d', left < 34.5 ? `M${left.toFixed(2)} 26H35` : '');
    }
    function morph(to) {
      cancelAnimationFrame(morphing);
      if (!to || reduceMotion()) return shape(to);
      const t0 = performance.now();
      const step = (now) => { const t = Math.min(1, Math.max(0, now - t0) / 320), u = t - 1; shape(1 + 2.1 * u * u * u + 1.1 * u * u); if (t < 1) morphing = requestAnimationFrame(step); }; // a slight overshoot, then rest
      morphing = requestAnimationFrame(step);
    }

    function texts() {
      const sub = [amount, note].filter(Boolean).join(' · ');
      const main = state === 'error' ? o.retryLabel : o.label;
      label.innerHTML = `<b>${esc(main)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}`;
      tap.innerHTML = `<b>${esc(o.tapLabel)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}`;
      thumb.setAttribute('aria-label', `${main}${sub ? ', ' + sub : ''}`);
      thumb.setAttribute('aria-valuetext', 'Move right to the end to confirm');
      alt.textContent = el.dataset.mode === 'tap' ? o.backLabel : o.altLabel;
    }

    /* ---------- confirming ---------- */
    function confirm() {
      if (locked) return;
      locked = true; drag = null; el.classList.remove('is-dragging');
      glide(reach());
      if (navigator.vibrate && !reduceMotion()) { try { navigator.vibrate(14); } catch (e) { /* not allowed here */ } }
      o.onConfirm(api);
    }

    /* ---------- finger, pen and mouse ---------- */
    thumb.addEventListener('pointerdown', (e) => {
      if (locked || drag || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      stopGlide(); drag = { id: e.pointerId, x: e.clientX, from: Math.max(0, pos), moved: 0 };
      try { thumb.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
      el.classList.add('is-dragging');
    });
    thumb.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const max = reach(); const x = drag.from + e.clientX - drag.x; drag.moved = Math.max(drag.moved, Math.abs(e.clientX - drag.x));
      if (x / max >= DONE_AT) return confirm();
      move(x < 0 ? Math.max(-PAD + 1, x * 0.18) : x); // a little give when it is pulled the wrong way
    });
    const release = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const still = drag.moved < 6 && e.type === 'pointerup'; drag = null; el.classList.remove('is-dragging'); home();
      if (still && !reduceMotion() && thumb.animate) thumb.animate([{ transform: 'translate3d(0,0,0)' }, { transform: 'translate3d(26px,0,0)', offset: 0.45 }, { transform: 'translate3d(0,0,0)' }], { duration: 520, easing: 'cubic-bezier(.3,.7,.3,1)' }); // a tap shows which way it goes
    };
    thumb.addEventListener('pointerup', release); thumb.addEventListener('pointercancel', release); thumb.addEventListener('lostpointercapture', release);
    thumb.addEventListener('touchmove', (e) => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false }); // the page keeps still while dragging, also where touch-action isn't enough
    thumb.addEventListener('dragstart', (e) => e.preventDefault());

    /* ---------- keyboard ---------- */
    thumb.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 0.2, ArrowUp: 0.2, PageUp: 0.4, ArrowLeft: -0.2, ArrowDown: -0.2, PageDown: -0.4, End: 1, Home: -1, Escape: -1 }[e.key];
      if (step == null) return;
      e.preventDefault(); if (locked) return;
      const p = Math.min(1, Math.max(0, part() + step)); if (p >= DONE_AT) return confirm(); glide(p * reach());
    });
    thumb.addEventListener('blur', () => { if (!locked && !drag && pos) home(); });

    /* ---------- the way for people who can't slide: a plain button, in two taps so it isn't pressed by accident ---------- */
    alt.addEventListener('click', () => { if (locked) return; const on = el.dataset.mode !== 'tap'; el.dataset.mode = on ? 'tap' : 'slide'; texts(); (on ? tap : thumb).focus({ preventScroll: true }); });
    tap.addEventListener('click', confirm);

    // the track changes width when the phone is turned
    if ('ResizeObserver' in window) new ResizeObserver(() => { if (locked) { stopGlide(); pos = reach(); paint(); } }).observe(track);

    const api = {
      el, track, thumb,
      get state() { return state; },
      update(x) { amount = x.amount == null ? amount : x.amount; note = x.note == null ? note : x.note; texts(); },
      set(next, info = {}) {
        state = next; el.dataset.state = next;
        locked = next !== 'idle' && next !== 'error';
        el.setAttribute('aria-busy', String(next === 'processing'));
        thumb.setAttribute('aria-disabled', String(locked)); tap.disabled = locked; alt.disabled = locked;
        if (locked) { const end = reach(); if (Math.abs(pos - end) > 1) glide(end); label.style.opacity = hint.style.opacity = ''; } else home();
        if (next === 'processing') q('.slide__busy b').textContent = info.title || 'Processing';
        morph(next === 'success' ? 1 : 0);
        msg.hidden = next !== 'error';
        msg.innerHTML = next === 'error' ? `${icon('info')}<div><b>${esc(info.title || 'Something went wrong')}</b><span>${esc(info.text || '')}</span>${info.actions || ''}</div>` : '';
        live.textContent = next === 'processing' ? (info.title || 'Processing') : next === 'success' ? `${info.title || ''} ${info.text || ''}` : '';
        texts();
      }
    };
    shape(0); texts();
    return api;
  };
})(window.PL);
