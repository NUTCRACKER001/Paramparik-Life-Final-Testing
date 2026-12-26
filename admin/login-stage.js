/* LoginInteraction: connects the sign-in card to the 3D ghani scene in ghani/. It decides when to load it, plays the opening, keeps a finished
   picture on screen until (or instead of) the live one, and sends the farmer over when someone has been sitting at the card for a while.
   It is decoration only. It never reads what is typed, never delays or blocks signing in, and if any part of it fails the card simply stays as it is. */
(function () {
  'use strict';
  const PA = window.PA; const { $, ic } = PA;
  const PREF = 'pls_intro'; const LOAD_LIMIT = 20000; const STALLED = 6000; // how long the opening may take to arrive, and how long with nothing arriving at all, before the card is shown without it
  const IDLE = [24, 75, 180];                                         // seconds without a touch before each visit; three visits at most
  // the choice made in Settings → Sign-in page. The server decides; the copy here is only for when the server can't be asked
  const remember = (on) => { try { localStorage.setItem(PREF, on ? '1' : '0'); } catch (e) { /* private window */ } };
  const wanted = (on) => { if (on !== undefined) { remember(on); return on; } try { return localStorage.getItem(PREF) !== '0'; } catch (e) { return true; } };
  const still = () => matchMedia('(prefers-reduced-motion:reduce)').matches || !!(navigator.connection && navigator.connection.saveData) || !window.WebGL2RenderingContext;
  const CAPTIONS = [[1.0, 6.2, 'Rooted in tradition.'], [16.8, 19.9, 'Tradition in every drop.'], [22.4, 26.4, 'Nature in every bottle.']];

  let S = null; // what belongs to the page on screen: { root, ctl, film, waiting, … }

  const html = () => `<div class="pls-stage" aria-hidden="true"><div class="pls-still"></div><canvas class="pls-canvas"></canvas><div class="pls-shade"></div><p class="pls-caption"></p><div class="pls-bubble"><div class="pls-bubble-in"><span></span></div></div></div>
    <button type="button" class="pls-skip">Skip to sign in</button>
    <div class="pls-copy"><h2 class="pls-title"><span>Live the</span> <span class="pls-gold">Healthy Way.</span></h2><p>Tradition in every drop. Nature in every bottle.</p><div class="pls-foot">${ic('lock')}<span>Authorised staff only</span></div></div>
    <p class="pls-credit"><button type="button" class="pls-replay" hidden>Watch the opening</button><a href="ghani/CREDITS.txt" target="_blank" rel="noopener">Scene credits</a></p>`;

  const q = (s, c) => c.root.querySelector(s);
  const wide = () => innerWidth > 860;
  // the part of the picture the card leaves free: to its left on a wide screen, above it on a narrow one
  const free = (c) => { const k = q('#authcard', c).getBoundingClientRect(); return wide() ? { x: 0, y: 0, w: Math.max(320, k.left - 4), h: innerHeight } : { x: 0, y: 0, w: innerWidth, h: Math.max(180, k.top + scrollY + 6) }; };

  function showCard(c) {
    if (c.shown) return; c.shown = true; noWait(c); c.root.classList.remove('is-film', 'is-waiting'); q('.pls-skip', c).hidden = true; q('.pls-caption', c).classList.remove('is-on'); c.touched = performance.now(); const w = c.waiting; c.waiting = []; setTimeout(() => w.forEach((f) => { if (S === c) f(); }), 380); replay(c);
  }
  const replay = (c) => { q('.pls-replay', c).hidden = !(c.ctl && c.shown && q('form[data-form=login]', c)); }; // the opening belongs to the sign-in page only
  const noWait = (c) => { clearTimeout(c.limit); clearTimeout(c.stall); };
  // the opening plays whenever the sign-in page is opened, for as long as it is switched on in Settings. While it loads, the yard is already there as a picture
  function await_(c) { c.film = true; c.root.classList.add('is-film', 'is-waiting'); c.root.style.setProperty('--pls-load', '0'); c.limit = setTimeout(() => skip(c), LOAD_LIMIT); c.stall = setTimeout(() => skip(c), STALLED); }
  function arriving(c, k) { if (S !== c || !c.root.classList.contains('is-waiting')) return; c.root.style.setProperty('--pls-load', Math.max(+c.root.style.getPropertyValue('--pls-load') || 0, k).toFixed(3)); clearTimeout(c.stall); c.stall = setTimeout(() => skip(c), STALLED); }
  function skip(c) { if (!c.film) return; c.film = false; if (c.ctl) c.ctl.skip(); showCard(c); }
  function giveUp(c, why) { console.info('Sign-in scene: showing the still picture instead.', why ? why.message || why : ''); c.ctl = null; c.root.classList.remove('is-live'); bubble(c, null); showCard(c); q('.pls-replay', c).hidden = true; } // the finished picture is already underneath

  function bubble(c, b) {
    const el = q('.pls-bubble', c); if (!b) { if (c.talking) { c.talking = false; el.classList.remove('is-on'); } return; }
    if (!c.talking) { c.talking = true; el.querySelector('span').textContent = b.text; el.classList.add('is-on'); c.bw = el.offsetWidth; c.bh = el.offsetHeight; }
    const k = q('#authcard', c).getBoundingClientRect(); const right = wide() ? k.left - 14 : innerWidth - 10; const x = Math.max(10, Math.min(b.x - c.bw * 0.42, right - c.bw)); const y = Math.max(8, b.y - c.bh - 12); el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; el.style.setProperty('--tail', `${Math.max(18, Math.min(c.bw - 18, b.x - x)).toFixed(0)}px`);
  }
  function caption(c, t) { const n = t === null ? -1 : CAPTIONS.findIndex(([a, b]) => t >= a && t < b); if (n === c.cap) return; c.cap = n; const el = q('.pls-caption', c); if (n >= 0) el.textContent = CAPTIONS[n][2]; el.classList.toggle('is-on', n >= 0); }

  // the scene's parts import one another; naming them all up front lets them arrive together instead of in a queue
  const PARTS = ['vendor/three', 'kit', 'materials', 'environment', 'ghani', 'bullock', 'farmer', 'story', 'bottle', 'oil', 'seeds', 'camera', 'lens', 'stage'];
  const early = () => { if ($('link[data-scene]')) return; for (const n of PARTS) { const l = document.createElement('link'); l.rel = 'modulepreload'; l.href = `ghani/${n}.js`; l.dataset.scene = '1'; document.head.append(l); } };

  async function load(c, opening) {
    try {
      early();
      const { start } = await import('./ghani/stage.js'); if (S !== c) return;
      const ctl = await start({
        canvas: q('.pls-canvas', c), get opening() { return opening && c.film; }, free: () => free(c), card: () => (S === c ? q('#authcard', c).getBoundingClientRect() : null),
        onProgress: (k) => arriving(c, k), onCard: () => { c.film = false; showCard(c); }, onShot: (t) => caption(c, t), onBubble: (b) => bubble(c, b), onFail: (e) => { if (S === c) giveUp(c, e); }, onSlow: () => { if (S === c && c.ctl) { c.ctl.stop(); giveUp(c, 'this device is too slow for it'); } }
      });
      if (S !== c) { if (ctl) ctl.stop(); return; } c.ctl = ctl; noWait(c); c.root.classList.remove('is-waiting'); c.root.classList.add('is-live'); replay(c); if (!c.film) showCard(c);
    } catch (e) { if (S === c) giveUp(c, e); }
  }

  /* ---- waiting at the card ---- */
  const touch = () => { const c = S; if (!c) return; c.touched = performance.now(); if (c.call) { c.call.cancel(); c.call = null; } };
  function quiet(c) { // only when nothing at all is going on: nothing being sent, no password half typed, no message to read
    if (!c.ctl || !c.shown || document.hidden || c.ctl.playing || c.busy) return false; const a = document.activeElement; if (c.engaged || (a && a.type === 'password' && a.value)) return false; return !q('.btn.busy,.btn.pls-ok', c) && !q('#authmsg .notice', c) && !!q('form[data-form=login]', c);
  }
  function tick() { const c = S; if (!c) return; if (!c.root.isConnected) return unmount(); if (c.visits < IDLE.length && (performance.now() - c.touched) / 1000 > IDLE[c.visits] && quiet(c)) { const v = c.ctl.visit(); if (v) { c.call = v; c.visits += 1; c.touched = performance.now(); } } }

  function mount(root, { film = false, intro } = {}) {
    unmount(); const c = S = { root, ctl: null, film: false, shown: false, waiting: [], visits: 0, engaged: false, touched: performance.now(), cap: -1, call: null }; c.timer = setInterval(tick, 1000);
    q('.pls-skip', c).addEventListener('click', () => skip(c)); q('.pls-replay', c).addEventListener('click', () => { const f = q('.pls-canvas', c); if (c.ctl) c.ctl.stop(); c.ctl = null; const n = f.cloneNode(false); f.replaceWith(n); c.shown = false; c.cap = -1; root.classList.remove('is-live'); q('.pls-skip', c).hidden = false; q('.pls-replay', c).hidden = true; await_(c); load(c, true); });
    for (const ev of ['keydown', 'pointerdown', 'pointermove', 'input', 'wheel', 'touchstart']) root.addEventListener(ev, touch, { passive: true });
    root.addEventListener('input', (e) => { if (e.inputType) c.engaged = !!q('form', c) && [...q('form', c).elements].some((i) => i.type !== 'checkbox' && i.value); }); // someone filling in the form is not waiting to be reminded
    root.addEventListener('focusin', (e) => { const id = e.target && e.target.id; if (id === 'email') react('glance'); else if (id === 'password' || id === 'confirm' || id === 'current') react('privacy'); });
    if (!wanted(intro) || still()) { root.classList.add('is-still'); showCard(c); return; } // switched off, or not suitable here: the picture and the card, and nothing else is loaded
    if (film) await_(c); else showCard(c);
    // the page and its card come first; the scene is fetched once the browser has nothing more urgent to do
    const go = () => { if (S === c) load(c, c.film); }; if (window.requestIdleCallback && !c.film) requestIdleCallback(go, { timeout: 1200 }); else setTimeout(go, 60);
  }
  function unmount() { const c = S; if (!c) return; S = null; clearInterval(c.timer); noWait(c); if (c.ctl) c.ctl.stop(); }
  /* The button ends the opening, and so does starting to type: the card appears and that first letter goes into the email box. A stray click, or a shortcut
     such as reload, doesn't end it. */
  document.addEventListener('keydown', (e) => {
    const c = S; if (!c || !c.film || e.metaKey || e.ctrlKey || e.altKey) return; const letter = e.key.length === 1 && e.key !== ' '; if (!letter && !['Enter', 'Escape', 'Tab', ' '].includes(e.key)) return; if (e.target === q('.pls-skip', c) && (e.key === 'Enter' || e.key === ' ')) return; // the button answers for itself
    skip(c); if (!letter) e.preventDefault(); const box = q('#authcard input:not([type=hidden])', c); if (box) box.focus({ preventScroll: true });
  }, true);
  // leaving the sign-in pages frees the graphics memory straight away
  new MutationObserver(() => { if (S && !S.root.isConnected) unmount(); }).observe(document.getElementById('root'), { childList: true });

  function react(kind) { const c = S; if (!c) return; c.busy = kind === 'submit'; if (kind === 'submit') touch(); if (c.ctl) c.ctl.react(kind); }
  PA.loginStage = {
    html, mount, unmount, react,
    preference: remember,
    card() { const c = S; if (!c) return; skip(c); touch(); c.busy = false; c.engaged = false; replay(c); if (c.ctl) c.ctl.relayout(); },
    whenCard(f) { const c = S; if (!c) return f(); if (c.shown) setTimeout(() => { if (S === c) f(); }, 420); else c.waiting.push(f); },
    // after a real sign-in: the light lifts and he looks up. Never longer than a second, and nothing at all if the scene isn't running
    celebrate() { const c = S; if (!c || !c.ctl || document.hidden) return Promise.resolve(); touch(); return Promise.race([c.ctl.celebrate(), new Promise((r) => setTimeout(r, 1000))]); }
  };
})();
