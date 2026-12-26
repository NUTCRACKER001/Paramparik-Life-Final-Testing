/* CinematicCamera: one continuous move through the opening, with no cuts, ending in the framing used behind the sign-in card. */
import { T, V, clamp, lerp, smooth, smoother, ease } from './kit.js';

/* time, camera position, what it looks at, lens angle, how shallow the focus is */
const SHOTS = [
  [0.0, [-4.6, 2.75, 14.2], [-0.75, 1.55, 0], 30, 0.30],       // 1. the yard at sunrise
  [4.6, [-1.5, 2.0, 8.6], [-0.45, 1.15, 0.1], 30, 0.35],
  [7.2, [1.35, 1.92, 3.9], [-0.36, 1.12, 0.22], 31, 0.38],     // 2. the farmer feeds the press
  [10.6, [1.95, 1.98, 3.75], [-0.30, 1.10, 0.18], 31, 0.38],
  [13.4, [4.3, 2.3, 6.2], [-0.05, 0.98, 0], 32, 0.35],         // 3. round the machine as the bullock turns it
  [15.6, [2.9, 1.35, 5.0], [-0.02, 0.62, 0.35], 25, 0.45],
  [17.4, [1.12, 0.80, 3.72], [0.0, 0.265, 0.86], 13.5, 0.75],  // 4. the oil
  [19.3, [0.80, 0.76, 3.86], [0.0, 0.255, 0.86], 12.5, 0.75],
  [22.0, [-1.14, 1.00, 5.25], [-1.64, 0.78, 3.45], 21.5, 0.7],  // 5. the bottle
  [27.2, [-1.38, 0.86, 4.98], [-1.70, 0.75, 3.45], 19.5, 0.7]
];
export const CARD_AT = 27.9; export const OPENING = 31.2;
const LAST = SHOTS[SHOTS.length - 1][0]; const HOME = { p: V(1.0, 2.05, 12), l: V(0, 1.22, 0), a: 0.32 };

export class CinematicCamera {
  constructor() {
    this.cam = new T.PerspectiveCamera(30, 1, 0.12, 130); this.t = null; this.k = 1; this.sway = 0; this.focus = 9; this.aper = 0.3; this.push = 0; this.pushTo = 0; this.p = V(); this.l = V(); this.home = { fov: 30, x: 0, y: 0 }; this.leave = null;
    const n = SHOTS.length; this.key = SHOTS.map(([t, p, l, f, a]) => ({ t, v: [...p, ...l, f, a] })); this.key.forEach((k, i) => { const a = this.key[Math.max(0, i - 1)]; const b = this.key[Math.min(n - 1, i + 1)]; k.m = k.v.map((_, j) => i === 0 || i === n - 1 ? 0 : (b.v[j] - a.v[j]) / (b.t - a.t)); });
  }
  /* Where the scene sits when the card is showing: the machine is centred in the space the card leaves free. */
  frame(w, h, free) { // free = { x, y, w, h } in pixels
    this.w = w; this.h = h; const c = this.cam; c.aspect = w / h; const wide = free.w > 620; const need = wide ? 6.6 : 6.0; const tall = wide ? 5.0 : 4.5; const ppm = Math.min(free.w / need, free.h / tall); const dist = HOME.p.distanceTo(HOME.l); this.home = { fov: clamp(2 * Math.atan(h / ppm / 2 / dist) * 180 / Math.PI, 14, 62), x: w / 2 - (free.x + free.w * (wide ? 0.56 : 0.5)), y: h / 2 - (free.y + free.h * (wide ? 0.56 : 0.60)) };
  }
  play() { this.t = 0; this.k = 0; this.leave = null; }
  skip(seconds = 1.8) { if (this.t === null) return; this.leave = { p: this.p.clone(), l: this.l.clone(), f: this.fovNow, a: this.aper, t: 0, d: seconds }; this.t = null; this.k = 0; }
  get playing() { return this.t !== null || this.leave !== null; }
  path(t) { const K = this.key; let i = 0; while (i < K.length - 2 && t > K[i + 1].t) i++; const a = K[i]; const b = K[i + 1]; const d = b.t - a.t; const u = clamp((t - a.t) / d); const u2 = u * u; const u3 = u2 * u; return a.v.map((x, j) => (2 * u3 - 3 * u2 + 1) * x + (u3 - 2 * u2 + u) * d * a.m[j] + (3 * u2 - 2 * u3) * b.v[j] + (u3 - u2) * d * b.m[j]); }
  update(dt, t) {
    this.push = ease(this.push, this.pushTo, 2.4, dt); const s = this.k; const hp = HOME.p.clone().add(V(Math.sin(t * 0.13) * 0.10, Math.sin(t * 0.17 + 1) * 0.03, -this.push * 1.6)); const hl = HOME.l.clone().add(V(Math.sin(t * 0.11 + 2) * 0.03, 0, 0)); let fov = this.home.fov; let ap = HOME.a;
    if (this.t !== null) {
      this.t += dt; const v = this.path(Math.min(this.t, LAST)); const e = smoother((this.t - LAST) / (OPENING - LAST)); this.k = e; const n = V(v[0], v[1], v[2]); const nar = clamp(1.25 / this.cam.aspect, 1, 1.9); const f = 2 * Math.atan(Math.tan(v[6] * Math.PI / 360) * nar) * 180 / Math.PI;
      hp.lerpVectors(n, hp.clone(), e); hl.lerpVectors(V(v[3], v[4], v[5]), hl.clone(), e); fov = lerp(f, fov, e); ap = lerp(v[7], ap, e); if (this.t >= OPENING) { this.t = null; this.k = 1; }
    } else if (this.leave) { const L = this.leave; L.t += dt; const e = smoother(L.t / L.d); this.k = Math.max(s, e); hp.lerpVectors(L.p, hp.clone(), e); hl.lerpVectors(L.l, hl.clone(), e); fov = lerp(L.f, fov, e); ap = lerp(L.a, ap, e); if (e >= 1) this.leave = null; }
    this.p.copy(hp); this.l.copy(hl); this.fovNow = fov; this.aper = ap; const c = this.cam; c.position.copy(hp); c.fov = fov; c.setViewOffset(this.w, this.h, this.home.x * this.k, this.home.y * this.k, this.w, this.h); c.lookAt(hl); c.updateMatrixWorld(true); this.focus = ease(this.focus, hp.distanceTo(hl), 6, dt);
  }
  toScreen(v) { const q = v.clone().project(this.cam); return { x: (q.x * 0.5 + 0.5) * this.w, y: (0.5 - q.y * 0.5) * this.h }; }
  // the point on the ground line z = `z` that appears at pixel column x
  groundX(px, z) { let a = -6; let b = 8; for (let i = 0; i < 26; i++) { const m = (a + b) / 2; if (this.toScreen(V(m, 0.9, z)).x < px) a = m; else b = m; } return (a + b) / 2; }
}
