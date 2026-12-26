/* Paramparik Life — the moving parts used by the error, connection and maintenance screens.

     PL.motion.LeafMascot({ moods, mood, at })     the leaf character, with expressions, arms and legs
     PL.motion.AnimatedErrorSymbol()               the floating 404 sign: lamp, glow and red waves
     PL.motion.ConnectionAnimation()               leaf → dotted path → shop; .set(root, state), .light(root, n)
     PL.motion.OilMachineRepairAnimation()         the oil press and its repair; .start(root) → { finish(), stop() }
     PL.motion.LiquidOilTransition()               golden oil over the whole screen; await .cover(), await .clear()
     PL.motion.RecoveryActionButton(o)             a button that shows a check in progress; .set(button, state, label)

   These only draw: nothing here knows whether the shop is up. js/app.js decides, js/notice.js puts the parts on a screen.
   Moves are transforms and opacity (css/motion.css). Art: scripts/render_motion.py. */
(function (PL) {
  const { reduceMotion } = PL.u;
  const ROOT = document.documentElement.dataset.root || ''; // '/' on 404.html, which can be shown at any address

  /* ---------- pictures ---------- */
  // Fetched and held in memory while there still is a connection: the "no connection" picture can't be loaded when it is needed,
  // and browsers ask the server again even for a picture they already have.
  const held = {}, busy = {};
  function hold(names) {
    if (!/^http/.test(location.protocol)) return;
    names.filter((n) => !held[n] && !busy[n]).forEach(async (n) => {
      busy[n] = true;
      try {
        const r = await fetch(`${ROOT}assets/${n}.webp`);
        if (r.ok) { const src = URL.createObjectURL(await r.blob()); const i = new Image(); i.src = src; if (i.decode) await i.decode().catch(() => {}); held[n] = src; }
      } catch (e) { /* the plain address is used instead */ }
      busy[n] = false;
    });
  }
  const at = (l, t, w, h) => `left:${l}%;top:${t}%;width:${w}%${h ? `;height:${h}%` : ''}`;
  const img = (name, cls, ...p) => `<img class="${cls}" src="${held[name] || `${ROOT}assets/${name}.webp`}" alt="" style="${at(...p)}" draggable="false">`; // places printed by the art scripts

  // "Sound-ready": every beat of a scene is announced as an event. Nothing plays a sound; a listener could.
  const cue = (el, name) => el.dispatchEvent(new CustomEvent('pl:cue', { bubbles: true, detail: { name } }));

  // Nothing moves in a tab nobody is looking at.
  const still = () => document.documentElement.classList.toggle('is-away', document.hidden);
  document.addEventListener('visibilitychange', still); still();

  /* ---------- LeafMascot ---------- */
  function LeafMascot({ moods = ['calm', 'blink'], mood = 'calm', cls = '', place = '', carry = '' } = {}) {
    return `<div class="leafy ${cls}" data-mood="${mood}" style="${place}"><div class="leafy__turn"><div class="leafy__body">
      ${img('motion/leaf-leg', 'leafy__leg leafy__leg--l', 47.6, 77.4, 8.86, 15.91)}${img('motion/leaf-leg', 'leafy__leg leafy__leg--r', 59, 77.4, 8.86, 15.91)}
      ${img('motion/leaf-arm', 'leafy__arm leafy__arm--l', 28.4, 54.4, 7.27, 21.59)}${img('motion/leaf-arm', 'leafy__arm leafy__arm--r', 66.4, 53, 7.27, 21.59)}
      <div class="leafy__head">${moods.map((m) => img(`motion/leaf-${m}`, `leafy__m leafy__m--${m}`, 26.82, 2.73, 48.41, 87.5)).join('')}</div>${carry}
    </div></div></div>`;
  }
  LeafMascot.mood = (el, mood) => { if (el) el.dataset.mood = mood; };
  // A small "hello" when it is touched, clicked or passed over with a mouse
  LeafMascot.playful = (root) => {
    const b = root.querySelector('[data-poke]'); if (!b || reduceMotion()) return;
    const leaf = b.querySelector('.leafy'); let t = 0;
    const hello = () => { if (t) return; root.querySelector('.fin__stage').classList.add('is-poked'); const was = leaf.dataset.mood; LeafMascot.mood(leaf, 'glad'); t = setTimeout(() => { t = 0; LeafMascot.mood(leaf, was); const s = root.querySelector('.fin__stage'); if (s) s.classList.remove('is-poked'); }, 1050); };
    b.addEventListener('click', hello); b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hello(); });
  };

  /* ---------- AnimatedErrorSymbol ---------- */
  function AnimatedErrorSymbol() {
    const four = (cls, l) => `<div class="err4__n ${cls}" style="${at(l, 0, 42, 100)}">${img('motion/sign-4', '', 17.62, 11.43, 59.05, 82.38)}</div>`;
    return `<div class="err4"><i class="err4__shade"></i><i class="err4__glow"></i><i class="err4__wave"></i><i class="err4__wave err4__wave--2"></i>
      <div class="err4__float">${four('err4__n--a', 2)}${four('err4__n--b', 57)}
        <div class="err4__n err4__n--0" style="${at(29, 0, 42, 100)}">${img('motion/sign-0', '', 15.71, 2.86, 68.57, 92.38)}${img('motion/sign-0lit', 'err4__lit', 15.71, 2.86, 68.57, 92.38)}<i class="err4__lamp"></i></div></div></div>`;
  }

  /* ---------- ConnectionAnimation ---------- */
  // Dots along an arc from the leaf to the shop; four of them are lamps. The middle ones are the part that breaks.
  const N = 16, LAMPS = [0, 5, 10, 15], CUT = [6, 9], P0 = [20, 30], P1 = [40, -9], P2 = [67, 21];
  const point = (k) => [0, 1].map((i) => (1 - k) * (1 - k) * P0[i] + 2 * k * (1 - k) * P1[i] + k * k * P2[i]);
  const LINK = ['calm', 'blink', 'look', 'oh', 'glad'];
  const FACE = { cut: 'oh', trying: 'look', checking: 'look', back: 'glad' };
  function ConnectionAnimation(state = 'cut') {
    const lit = state === 'checking' ? 2 : 0;
    const dots = Array.from({ length: N }, (_, i) => {
      const [x, y] = point(i / (N - 1)); const mid = i >= CUT[0] && i <= CUT[1]; const lamp = LAMPS.indexOf(i);
      const bits = mid ? [[-170, -150], [150, -210], [70, 220]].map(([dx, dy], j) => `<b style="--x:${dx + (i - 7.5) * 60}%;--y:${dy + ((i * 37 + j * 53) % 90)}%;--w:${j * 30}ms"></b>`).join('') : '';
      const part = lamp < 0 ? LAMPS.findIndex((n) => n > i) : lamp;
      return `<i class="wire__dot ${mid ? 'is-mid' : i > CUT[1] ? 'is-far' : ''} ${lamp < 0 ? '' : 'is-lamp'} ${part < lit ? 'is-on' : ''}" data-part="${part}" style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;--i:${i}"><u></u>${bits}</i>`;
    }).join('');
    const [wx, wy] = point(0.5);
    return `<div class="wire" data-lit="${lit}"><i class="wire__sky"></i><i class="wire__ground"></i>
      <div class="wire__end">${img('motion/net-shop', '', 58.5, 13, 40, 26)}</div>
      <div class="wire__float">${img('notice/offline-parcel', 'wire__parcel', 48.5, 45, 31, 34.35)}</div>
      <div class="wire__me">${img('notice/offline-cloud', '', -1, 69, 42, 16.7)}${LeafMascot({ moods: LINK, mood: FACE[state], place: at(-6, 27, 46, 46) })}</div>
      <div class="wire__path">${dots}<span class="wire__warn" style="left:${wx.toFixed(2)}%;top:${(wy - 0.5).toFixed(2)}%"><svg viewBox="0 0 24 24"><path d="M12 6.500v7M12 17.300v.2"/></svg></span></div></div>`;
  }
  ConnectionAnimation.set = (root, state) => { LeafMascot.mood(root.querySelector('.wire .leafy'), FACE[state]); if (state === 'back') ConnectionAnimation.light(root, 4); };
  // n of the four lamps are lit; the dots between them join up as they are reached
  ConnectionAnimation.light = (root, n) => { const l = root.querySelector('.wire'); if (!l) return; l.dataset.lit = n; l.querySelectorAll('.wire__dot').forEach((d) => d.classList.toggle('is-on', +d.dataset.part < n)); };

  /* ---------- OilMachineRepairAnimation ---------- */
  const PRESS = ['calm', 'blink', 'look', 'oh', 'focus', 'glad'];
  const box = (cls, l, t, w, h) => img('motion/press-toolbox', cls, l, t, w, h);
  function OilMachineRepairAnimation() {
    return `<div class="press" data-act="run">
      <i class="press__sun"></i><i class="press__shade"></i><i class="press__shade press__shade--bowl"></i>
      <div class="press__it">${img('motion/press-body', '', 9.8, 28.7, 62.9, 54.6)}${img('motion/press-pestle', 'press__pestle', 21.2, 12.9, 21.2, 38.2)}${img('motion/press-front', '', 19.7, 35.8, 31.6, 24)}
        ${img('motion/press-wheel', 'press__wheel', 47.11, 35.16, 22.5, 22.17)}<div class="press__loose">${img('motion/press-cog', 'press__cog', 66.41, 50.9, 9.54, 9.54)}</div></div>
      ${img('motion/press-bowl', 'press__bowl', 1.5, 72, 19.6, 12)}
      <i class="press__glow"></i><i class="press__stream"><b></b></i><i class="press__ripple"></i><i class="press__ripple press__ripple--2"></i><i class="press__drop"></i><i class="press__drop press__drop--2"></i>
      ${[[7, 66, 5], [17, 60, 4], [3, 78, 3.5], [21, 76, 4.500], [30, 26, 4], [46, 20, 5], [63, 30, 4]].map(([l, t, w], k) => `<svg class="press__spark" viewBox="0 0 24 24" style="${at(l, t, w)};--k:${k}"><path d="M12 0c1 8 4 11 12 12-8 1-11 4-12 12-1-8-4-11-12-12 8-1 11-4 12-12Z"/></svg>`).join('')}
      ${box('press__box press__box--a', 31.8, 79.8, 15, 11.9)}${box('press__box press__box--b', 90.9, 79.8, 15, 11.9)}
      ${img('motion/press-spanner', 'press__spanner', 68.62, 53.4, 5.13, 16.43)}
      ${LeafMascot({ moods: PRESS, mood: 'calm', cls: 'press__leaf', place: at(0, 46.3, 46, 46), carry: box('leafy__carry', 54.7, 69.5, 32.6, 25.9) })}
    </div>`;
  }
  const HOME = 69, WORK = 65.7, BOX_A = 26, BOX_B = 65.500; // where the leaf stands, in % of the scene
  const STOP = {};
  OilMachineRepairAnimation.start = (root) => {
    const el = root.querySelector('.press'); if (!el) return { finish: async () => {}, stop() {} };
    const leaf = el.querySelector('.press__leaf'); const has = (c, on) => leaf.classList.toggle(c, on); const mood = (m) => LeafMascot.mood(leaf, m);
    let x = HOME, turn = 0, spin = [], speed = 1, ramp = 0;
    const put = (to) => { x = to; leaf.style.transform = `translate3d(${(to / 0.46).toFixed(2)}%,0,0)`; }; // % of its own width: 46% of the scene
    const act = (name, sound) => { el.dataset.act = name; if (sound) cue(el, sound); };
    put(HOME); has('is-left', true);
    if (reduceMotion() || !el.animate) { act('mend'); put(WORK); mood('focus'); return { finish: async () => { act('flow'); mood('glad'); }, stop() {} }; }

    // The gears run on their own; only their pace changes, so they slow down and pick up instead of jumping.
    const go = (sel, frames, duration, easing = 'linear') => el.querySelector(sel).animate(frames, { duration, iterations: Infinity, easing });
    spin = [go('.press__wheel', [{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], 9000), go('.press__cog', [{ transform: 'rotate(0)' }, { transform: 'rotate(-360deg)' }], 9000 * 8 / 14),
      go('.press__pestle', [{ transform: 'rotate(-3.5deg)' }, { transform: 'rotate(4deg)', offset: 0.5 }, { transform: 'rotate(-3.5deg)' }], 4500, 'ease-in-out')];
    const pace = (to, ms = 700) => {
      cancelAnimationFrame(ramp); const from = speed, t0 = performance.now();
      const step = (now) => { const k = Math.min(1, Math.max(0, (now - t0) / ms)); speed = from + (to - from) * k * (2 - k); spin.forEach((a) => { a.playbackRate = Math.max(speed, 0.0001); }); if (k < 1) ramp = requestAnimationFrame(step); };
      ramp = requestAnimationFrame(step);
    };
    const rest = (ms, mine) => new Promise((done, no) => { // time stands still while the page is hidden
      const tick = () => { if (mine !== turn) return no(STOP); if (document.hidden) return setTimeout(tick, 400); done(); };
      setTimeout(tick, ms);
    });
    async function walk(to, ms, mine) {
      has('is-left', to < x); await rest(200, mine); leaf.style.transitionDuration = ms + 'ms'; has('is-walking', true); cue(el, 'steps'); put(to);
      await rest(ms, mine); has('is-walking', false); await rest(120, mine);
    }
    async function lift(from, mine) { has('is-bending', true); await rest(300, mine); el.classList.remove('has-box-' + from); has('has-carry', true); cue(el, 'toolbox'); has('is-bending', false); await rest(280, mine); }
    async function drop(to, mine) { has('is-bending', true); await rest(280, mine); el.classList.add('has-box-' + to); has('has-carry', false); cue(el, 'toolbox'); has('is-bending', false); await rest(260, mine); }
    async function story() {
      const mine = ++turn; const r = (ms) => rest(ms, mine);
      try {
        el.classList.add('has-box-a'); act('run'); pace(1); mood('calm'); await r(2100);
        for (;;) {
          act('fail', 'clunk'); pace(0.25, 500); await r(420); mood('oh'); has('is-startled', true); pace(0, 700); await r(900); cue(el, 'drip'); has('is-startled', false); await r(900); // it stops, and he notices
          await walk(BOX_A, 1250, mine); await lift('a', mine); mood('look'); await walk(BOX_B, 1350, mine); await drop('b', mine);                                                       // fetches the toolbox
          mood('look'); has('is-left', true); act('look'); await r(300); leaf.style.transitionDuration = '300ms'; put(WORK); has('is-peering', true); await r(1000); has('is-peering', false); // has a look
          mood('focus'); has('is-reaching', true); act('mend', 'wrench'); await r(2700); cue(el, 'tight'); has('is-reaching', false); act('tap'); has('is-tapping', true); pace(0.5, 300); await r(420); pace(0, 300); await r(480); has('is-tapping', false); // tightens, then tries it by hand
          act('flow', 'flow'); pace(2.1, 1100); mood('glad'); has('is-glad', true); cue(el, 'cheer'); await r(2900); has('is-glad', false);                                              // it runs
          act('run'); pace(1.15, 1200); mood('calm'); await r(700); has('is-left', false); await r(200); await lift('b', mine); await walk(BOX_A, 1700, mine); await drop('a', mine); await walk(HOME, 1500, mine); has('is-left', true); await r(1700);  // tidies up; the old press won't hold for long
        }
      } catch (e) { if (e !== STOP) throw e; }
    }
    story();
    return {
      stop() { turn++; cancelAnimationFrame(ramp); spin.forEach((a) => a.cancel()); },
      async finish() { // the shop answers: whatever he was doing, now the press runs for good
        const mine = ++turn; ['is-walking', 'is-bending', 'is-startled', 'is-peering', 'is-reaching', 'is-tapping', 'has-carry'].forEach((c) => has(c, false));
        try {
          leaf.style.transitionDuration = '520ms'; has('is-left', true); put(HOME); act('flow', 'flow'); pace(2.1, 700); mood('glad'); await rest(380, mine);
          has('is-glad', true); cue(el, 'cheer'); await rest(1250, mine); act('pour', 'pour'); await rest(520, mine);
        } catch (e) { /* the screen was closed meanwhile */ }
      }
    };
  };

  /* ---------- LiquidOilTransition ---------- */
  // Three sheets of oil, each with its own moving edge, rise over the screen and drain away again. The edges are sums of a few
  // waves drawn once; afterwards only transforms move, so there is nothing to simulate or repaint.
  const W = 1200;
  const edge = (waves, lift = 0) => Array.from({ length: 97 }, (_, i) => { const x = (i * W * 2) / 96; return [x, 60 + lift - waves.reduce((s, [k, a, f]) => s + a * Math.sin((2 * Math.PI * k * x) / W + f), 0)]; });
  const line = (p) => 'M' + p.map(([x, y]) => `${x.toFixed(0)} ${y.toFixed(1)}`).join('L');
  const SHEETS = [['c', [[1, 24, 0.4], [2, 13, 2], [3, 6, 4]]], ['b', [[1, 20, 2.6], [2, 15, 0.6], [4, 4, 1]]], ['a', [[1, 26, 4.2], [2, 11, 3.4], [3, 7, 1.2]]]];
  function LiquidOilTransition() {
    const el = document.createElement('div'); el.className = 'oil'; el.setAttribute('aria-hidden', 'true');
    el.innerHTML = SHEETS.map(([n, w]) => {
      const top = edge(w); const under = top.map(([x, y], i) => [x, y + 7 + 5 * Math.sin((2 * Math.PI * x) / W * 2 + i * 0 + w[0][2])]); const gloss = under.map(([x, y]) => [x, y + 3.5 + 5.500 * Math.max(0, Math.sin((2 * Math.PI * x) / W * 2 + w[1][2]))]).reverse();
      return `<div class="oil__sheet oil__sheet--${n}"><div class="oil__edge"><svg viewBox="0 0 ${W * 2} 130" preserveAspectRatio="none">
        <defs><linearGradient id="oil-${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="oil__s1"/><stop offset=".5" class="oil__s2"/><stop offset="1" class="oil__s3"/></linearGradient></defs>
        <path fill="url(#oil-${n})" d="${line(top)}L${W * 2} 131L0 131Z"/><path class="oil__gloss" d="${line(under)}${line(gloss).replace('M', 'L')}Z"/></svg></div>
        <div class="oil__body">${n === 'a' ? '<i class="oil__shine"></i><i class="oil__shine oil__shine--2"></i><i class="oil__shine oil__shine--3"></i>' + [[16, 70, 15], [71, 58, 10], [38, 84, 20], [84, 80, 13], [55, 34, 8]].map(([l, t, s], k) => `<b style="left:${l}%;top:${t}%;width:${s}px;height:${s}px;--k:${k}"></b>`).join('') : ''}</div></div>`;
    }).join('');
    const ended = () => Promise.race([Promise.allSettled(el.getAnimations({ subtree: true }).filter((a) => /^oil(Rise|Fall)/.test(a.animationName)).map((a) => a.finished)), new Promise((r) => setTimeout(r, 2600))]);
    const skip = reduceMotion() || !el.getAnimations;
    return {
      async cover() { if (skip) return; document.body.append(el); el.classList.add('is-rising'); await ended(); },
      async clear() { if (skip) return; el.classList.remove('is-rising'); el.classList.add('is-falling'); await ended(); el.remove(); }
    };
  }

  /* ---------- RecoveryActionButton ---------- */
  // idle → checking (a light travels along it) → ok | failed. It keeps its place and its focus; pressing it during a check does nothing new.
  function RecoveryActionButton({ action, label, state = 'idle' }) {
    return `<button type="button" class="btn btn--lg btn--primary rab" data-action="${action}" data-state="${state}"><i class="rab__fill"></i><i class="rab__go"></i><svg class="rab__ok" viewBox="0 0 24 24" aria-hidden="true"><path d="m5.500 12.500 4.300 4.300L18.500 8"/></svg><span class="rab__t">${label}</span></button>`;
  }
  RecoveryActionButton.set = (b, state, label) => {
    if (!b) return; b.dataset.state = state; b.setAttribute('aria-disabled', String(state === 'checking' || state === 'ok'));
    const t = b.querySelector('.rab__t'); if (t.textContent !== label) { t.textContent = label; if (t.animate && !reduceMotion()) t.animate([{ opacity: 0, transform: 'translateY(7px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2,.7,.2,1)' }); }
  };

  const LINK_ART = [...LINK.map((m) => `motion/leaf-${m}`), 'motion/leaf-arm', 'motion/leaf-leg', 'motion/net-shop', 'notice/offline-parcel', 'notice/offline-cloud'];
  PL.motion = { hold, img, at, LINK_ART, LeafMascot, AnimatedErrorSymbol, ConnectionAnimation, OilMachineRepairAnimation, LiquidOilTransition, RecoveryActionButton };
})(window.PL);
