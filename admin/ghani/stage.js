/* The stage: builds the scene, runs it, and gives the sign-in page a few simple controls. If anything here fails, the page shows the still picture and signing in works as usual. */
import { T, V, Bin, loader, wind, clamp, ease } from './kit.js';
import { makeMaterials } from './materials.js';
import { TraditionalEnvironment } from './environment.js';
import { GhaniMachine } from './ghani.js';
import { BullockCharacter } from './bullock.js';
import { FarmerCharacter } from './farmer.js';
import { Story, REMINDER } from './story.js';
import { CinematicCamera, CARD_AT } from './camera.js';
import { Lens } from './lens.js';

const TIERS = {
  high: { name: 'high', shadow: 2048, grass: 1, msaa: 4, dof: true, pr: 1.5 },
  mid: { name: 'mid', shadow: 1536, grass: 0.55, msaa: 4, dof: true, pr: 1.15 },
  low: { name: 'low', shadow: 1024, grass: 0.30, msaa: 2, dof: false, pr: 1.35 }
};
export function pickTier() {
  const n = navigator; const small = Math.min(screen.width, screen.height) < 600; const cores = n.hardwareConcurrency || 4; const mem = n.deviceMemory || 8; if (small || mem <= 3 || cores <= 3) return 'low'; if (window.innerWidth < 1100 || cores <= 6 || mem <= 4) return 'mid'; return 'high';
}

/* options: canvas, opening (play the film first), free() → the part of the canvas the card leaves clear, card() → the card's box or null,
   onProgress(0…1), onCard() when the card should appear, onBubble({x, y, text} | null), tier, manual (tests drive the clock) */
export async function start(o) {
  let tier = { ...TIERS[o.tier || pickTier()] }; const bin = new Bin(); const canvas = o.canvas; let renderer;
  renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true }); const gl = renderer.getContext(); const info = gl.getExtension('WEBGL_debug_renderer_info'); const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''; if (/swiftshader|llvmpipe|basic render|software/i.test(name) && !o.force) { renderer.dispose(); throw new Error('no graphics hardware'); }
  if (!o.tier) { const weak = /Intel.*\bU?HD\b|Mali-(T|G[1-6]\d\b)|Adreno \(TM\) [1-5]\d\d|PowerVR/i.test(name); const middling = /Intel|Iris|Radeon\(TM\) (Vega )?Graphics|Mali|Adreno/i.test(name); if (weak) tier = { ...TIERS.low, pr: Math.min(1, TIERS.low.pr) }; else if (middling && tier.name === 'high') tier = { ...TIERS.mid }; }
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap; renderer.autoClear = false; renderer.setClearColor(0x0B2A1B, 1); renderer.info.autoReset = false;
  const scene = new T.Scene(); const ctx = { scene, renderer, bin, tier, width: 1, height: 1 }; const load = loader((k) => o.onProgress && o.onProgress(k)); let dead = false;
  let typed = -1e9; let used = performance.now(); const onType = () => { typed = used = performance.now(); }; const onUse = () => { used = performance.now(); }; document.addEventListener('input', onType); for (const e of ['pointermove', 'pointerdown', 'keydown']) document.addEventListener(e, onUse, { passive: true }); addEventListener('focus', onUse);
  const free = () => { dead = true; document.removeEventListener('input', onType); for (const e of ['pointermove', 'pointerdown', 'keydown']) document.removeEventListener(e, onUse); removeEventListener('focus', onUse); cancelAnimationFrame(raf); ro && ro.disconnect(); document.removeEventListener('visibilitychange', onShow); canvas.removeEventListener('webglcontextlost', onLost); bin.scene(scene); bin.empty(); lens && lens.dispose(); renderer.dispose(); };
  let raf = 0; let ro = null; let lens = null; let last = 0; let onShow = () => {}; let onLost = () => {};
  try {
    const mats = await makeMaterials(load); const [env, ghani, bullock, farmer] = await Promise.all([new TraditionalEnvironment(ctx).load(load, mats), new GhaniMachine().load(load, mats), new BullockCharacter().load(load, mats), new FarmerCharacter().load(load, mats)]); if (dead) return null;
    const story = await new Story(ctx).load(load, mats, { ghani, bullock, farmer }); scene.add(ghani.group, bullock.group, farmer.group, story.group); const view = new CinematicCamera(); lens = new Lens(renderer, tier); let pr = 1; let t = 0; let cardShown = !o.opening; let glow = 0; let glowTo = 0;
    const size = () => { const w = canvas.clientWidth || 2; const h = canvas.clientHeight || 2; pr = Math.min(window.devicePixelRatio || 1, tier.pr); if (w * h * pr * pr > 3.4e6) pr = Math.sqrt(3.4e6 / (w * h)); ctx.width = w; ctx.height = h; renderer.setPixelRatio(pr); renderer.setSize(w, h, false); lens.size(w, h, pr); view.frame(w, h, o.free ? o.free() : { x: 0, y: 0, w, h }); };
    size(); story.begin(!!o.opening); if (o.opening) view.play(); view.update(0, 0); view.focus = view.p.distanceTo(view.l);

    const step = (dt) => {
      t += dt; wind.time.value = t; wind.strength.value = 1 + 0.35 * Math.sin(t * 0.19) + 0.2 * Math.sin(t * 0.47 + 1); story.update(dt); env.update(dt, t); view.update(dt, t); glow = ease(glow, glowTo, 3, dt); lens.U.uTime.value = t; lens.U.uFocus.value = view.focus; lens.U.uAper.value = view.aper; lens.U.uFade.value = 1 + glow * 0.22;
      if (o.onShot) o.onShot(view.t); // seconds into the opening, or null once it is over
      if (!cardShown && (view.t === null || view.t >= CARD_AT)) { cardShown = true; o.onCard && o.onCard(); }
      if (o.onBubble) { if (story.say) { const h = farmer.rig.p.Head; const s = view.toScreen(farmer.local(h.x, h.y + 0.30, h.z)); o.onBubble({ x: s.x, y: s.y, text: story.say }); } else o.onBubble(null); }
    };
    let tickNo = 0; const draw = () => { if (tier.name === 'low') { renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = tickNo++ % 2 === 0; } renderer.info.reset(); lens.render(scene, view.cam); };

    /* Watches the real frame time and quietly gives up detail on slower machines: sharpness first, then the soft focus, then grass. A steady 30 frames a
       second is fine for a yard at work. Below about 20 the finished picture is kinder than a stutter, so the live scene steps aside. */
    let n = 0; let sum = 0; let warm = 14; let cut = 0;
    const CUTS = [() => { tier.pr = Math.max(0.8, pr * 0.78); }, () => { tier.dof = false; }, () => env.group.traverse((m) => { if (m.isInstancedMesh) m.count = Math.round(m.count * 0.45); }), () => { tier.pr = Math.max(0.6, pr * 0.75); }];
    const watch = (ms) => {
      if (warm > 0) { warm--; return; } n++; sum += Math.min(ms, 400); if (n < 40 && (sum < 1600 || n < 6)) return; const avg = sum / n; n = 0; sum = 0; warm = 6;
      if (avg > 90) { cut = CUTS.length; } if (avg < (cut < 2 ? 23 : 36)) return;
      if (cut >= CUTS.length) { if (avg > 48) { if (o.onSlow) o.onSlow(avg); } return; }
      for (let k = avg > 48 ? 2 : 1; k > 0 && cut < CUTS.length; k--) CUTS[cut++](); if (avg > 48 && view.t !== null) view.skip(1.2); size();
    };
    /* The opening is drawn at full speed. Afterwards it is a background: half the frames, half the shadows, and it rests while someone types,
       while another window is in use, and after four quiet minutes. That leaves the computer free for the person signing in. */
    let owed = 0; const resting = (now) => now - typed < 1200 || !document.hasFocus() || now - used > 240000;
    const loop = (now) => { if (dead) return; raf = requestAnimationFrame(loop); const ms = now - last; last = now; if (ms <= 0) return; if (view.t === null) { if (resting(now)) { owed = 0; n = 0; sum = 0; return; } owed += ms; if (owed < 30) return watch(ms); } const dt = view.t === null ? owed : ms; owed = 0; if (view.t === null && tier.name !== 'low') { renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = tickNo++ % 2 === 0; } try { step(clamp(dt / 1000, 0.001, 0.05)); draw(); } catch (e) { free(); o.onFail && o.onFail(e); return; } watch(ms); };
    onShow = () => { cancelAnimationFrame(raf); if (!document.hidden && !dead && !o.manual) { last = performance.now(); n = 0; sum = 0; raf = requestAnimationFrame(loop); } }; onLost = (e) => { e.preventDefault(); if (!dead) { free(); o.onFail && o.onFail(new Error('graphics context lost')); } };
    document.addEventListener('visibilitychange', onShow); canvas.addEventListener('webglcontextlost', onLost); ro = new ResizeObserver(() => { if (!dead) { size(); if (!o.manual) { step(0.001); draw(); } } }); ro.observe(canvas); if (renderer.compileAsync) await renderer.compileAsync(scene, view.cam).catch(() => {}); if (dead) return null; step(0.001); draw(); onShow();

    const cardPoint = () => { const c = o.card && o.card(); const r = canvas.getBoundingClientRect(); return c && c.left - r.left > 420 ? view.cam.position.clone().lerp(V(view.groundX(c.left - r.left + c.width / 2, 3.4), 1.25, 3.4), 0.72) : V(1.5, 0.2, 7); };
    return {
      stop: free, step, draw, view, story, renderer, tier, focusOn(d) { lens.U.uFocus.value = d; lens.U.uAper.value = 0.05; }, get playing() { return view.playing; },
      skip() { if (!view.playing) return; view.skip(); if (!cardShown) { cardShown = true; o.onCard && o.onCard(); } },
      relayout: size,
      /* asks him to walk over. False if he is already on his way. `cancel()` sends him back at once. */
      visit() {
        if (view.playing) return null; const c = o.card && o.card(); const r = canvas.getBoundingClientRect(); const side = c && c.left - r.left > 420; const z = 3.35; const x = side ? clamp(view.groundX(c.left - r.left, z) - 0.98, 0.35, 2.6) : 0.75; const call = { x, z, eye: view.cam.position.clone().setY(1.75), card: cardPoint(), text: REMINDER, cancelled: false }; if (!story.visit(call)) return null; return { cancel() { call.cancelled = true; story.say = null; if (story.call === call) story.call = null; } };
      },
      /* small, quiet answers to what is happening at the card */
      react(kind) { if (view.playing) return; const look = (at, left) => { story.gazeOver = { at, left }; }; if (kind === 'glance') look(cardPoint(), 1.4); else if (kind === 'privacy') look(V(-5, 1.0, -2), 2.4); else if (kind === 'submit') look(cardPoint(), 3); else if (kind === 'fail') { look(V(0, 0.2, 4), 0.9); glowTo = 0; view.pushTo = 0; } },
      celebrate() { story.say = null; glowTo = 1; view.pushTo = 1; story.gazeOver = { at: view.cam.position.clone().setY(1.7), left: 4 }; return new Promise((r) => setTimeout(r, 900)); }
    };
  } catch (e) { free(); throw e; }
}
