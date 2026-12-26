/* FarmerCharacter: a skinned figure posed from what he is doing.
   Feet are planted in the world and stay there until lifted. Hands are told what to touch, not where to be: his back, knees and shoulders are worked out on
   every frame so that the hands can reach it, the way a person's are. There are no recorded clips, so he can be stopped or called away without a jump. */
import { T, V, v3, q4, clamp, lerp, smooth, smoother, span, spring, ease, wrap, TAU, rng } from './kit.js';

export const PALM = { along: 0.090, off: 0.030 };                         // the middle of the palm, measured from the wrist on the model itself
export const PINCH = { along: 0.109, off: 0.077, curl: 0.46 };            // where thumb and forefinger meet, and how curled they are then
const UP = V(0, 1, 0); const X = V(1, 0, 0); const SIDES = ['L', 'R']; const OTHER = { L: 'R', R: 'L' }; const PARAMS = ['bend', 'drop', 'side', 'twist'];
const TAPER = [0.2, 0, 0.1, 0.75, 1];                                   // how much more open each finger is on something that widens towards the little finger
const STEPS = [0.07, 0.025, 0.008]; const LIMIT = { bend: [-0.25, 1.30], drop: [0, 0.56], side: [-0.32, 0.32], twist: [-0.60, 0.60] };
const _m1 = new T.Matrix4(); const _m2 = new T.Matrix4(); const _e = new T.Euler(0, 0, 0, 'YXZ'); const _q = new T.Quaternion(); const _q2 = new T.Quaternion();
const frameOf = (m, a, b) => { const x = v3().copy(a).normalize(); const z = v3().crossVectors(x, b).normalize(); const y = v3().crossVectors(z, x); return m.makeBasis(x, y, z); };
const turn = (a0, b0, a1, b1) => q4().setFromRotationMatrix(frameOf(_m2, a1, b1).multiply(frameOf(_m1, a0, b0).transpose())); // carries one pair of directions onto another
const rot = (x, y, z) => q4().setFromEuler(_e.set(x, y, z));

/* How far fingers may close round something of radius `r` before they would sink into it: walks the two finger joints, measured from this hand, round the curve. */
export function curlFor(r) {
  const cx = PALM.along; const cy = PALM.off + r; const clear = r + 0.0075; let best = 0; for (let c = 0; c <= 1; c += 0.01) { const a1 = 0.19 + 1.045 * c; const x1 = 0.106 + 0.035 * Math.cos(a1); const y1 = 0.035 * Math.sin(a1); const a2 = a1 + 0.38 + 1.375 * c; let ok = Math.hypot(x1 - cx, y1 - cy) >= clear; for (const t of [0.35, 0.7, 1]) ok = ok && Math.hypot(x1 + 0.056 * t * Math.cos(a2) - cx, y1 + 0.056 * t * Math.sin(a2) - cy) >= clear; if (!ok) break; best = c; } return best;
}

/* The skeleton on its own: every bone rests upright, so a bone's world rotation is simply "how it has turned". */
class Rig {
  constructor(root) {
    this.b = {}; this.rest = {}; this.par = {}; this.q = {}; this.p = {}; root.updateMatrixWorld(true); const inv = root.matrixWorld.clone().invert();
    root.traverse((o) => { if (o.isBone && !this.b[o.name]) { this.b[o.name] = o; this.rest[o.name] = V().setFromMatrixPosition(o.matrixWorld).applyMatrix4(inv); this.par[o.name] = o.parent.isBone ? o.parent.name : null; this.q[o.name] = new T.Quaternion(); this.p[o.name] = this.rest[o.name].clone(); } });
    for (const n of ['Hips', 'Chest', 'Head', 'Arm_L', 'Hand_R', 'Thigh_L', 'Foot_R', 'F3a_L']) if (!this.b[n]) throw new Error(`farmer.glb has no “${n}” bone`);
  }
  at(n) { const p = this.par[n]; return p ? this.p[n].copy(this.rest[n]).sub(this.rest[p]).applyQuaternion(this.q[p]).add(this.p[p]) : this.p[n]; }
  set(n, q) { this.at(n); this.q[n].copy(q); const p = this.par[n]; this.b[n].quaternion.copy(p ? _q.copy(this.q[p]).invert().multiply(q) : q); }
  rel(n, q) { this.set(n, _q2.copy(this.q[this.par[n]]).multiply(q)); }
}
const B = { mid: V(), end: V() };
function bend(a, t, l1, l2, pole) { // two bones reaching a point, with the joint between them towards `pole`
  const d = v3().copy(t).sub(a); const D = clamp(d.length(), 0.08, (l1 + l2) * 0.998); d.normalize(); const k = (l1 * l1 + D * D - l2 * l2) / (2 * D); const h = Math.sqrt(Math.max(0, l1 * l1 - k * k));
  const p = v3().copy(pole).addScaledVector(d, -pole.dot(d)).normalize(); B.mid.copy(a).addScaledVector(d, k).addScaledVector(p, h); B.end.copy(a).addScaledVector(d, D); return B;
}

export class FarmerCharacter {
  async load(load, mats) {
    const [g, skin, cloth] = await Promise.all([load.model('farmer.glb'), load.texture('skin.jpg', { color: true, repeat: false }), load.texture('jute_n.jpg')]); skin.flipY = false;
    const std = (o, n = 1) => { const m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, ...o }); m.normalScale.set(n, n); return m; }; const M = mats.M;
    M.skin = std({ map: skin, roughness: 0.56 }); M.eyes = std({ roughness: 0.08 }); M.hairs = std({ roughness: 0.7 });
    M.kurta = std({ color: 0xCFC7B6, normalMap: cloth, side: T.DoubleSide }, 0.45); M.dhoti = std({ color: 0xD6CFC0, normalMap: cloth, side: T.DoubleSide }, 0.45); M.turban = std({ color: 0xB0591C, normalMap: cloth, side: T.DoubleSide }, 0.35);
    M.gamcha = std({ color: 0xffffff, normalMap: cloth, side: T.DoubleSide }, 0.4); M.gamcha.onBeforeCompile = (s) => { // deep green with woven gold lines
      s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        vec2 gu=vNormalMapUv; vec2 w=fwidth(gu)*1.2; vec2 l=abs(fract(gu*vec2(2.,2.))-.5); vec2 ln=smoothstep(vec2(.07)+w,vec2(.05),l); float ed=smoothstep(1.05,1.12,abs(gu.x)); diffuseColor.rgb*=mix(vec3(.018,.105,.052),vec3(.50,.31,.07),clamp(max(ln.x,ln.y)*.5+ed*.8,0.,1.));`);
    };
    this.group = new T.Group(); this.group.name = 'Farmer'; this.group.add(mats.apply(g.scene)); this.face = []; this.group.traverse((o) => { if (o.isSkinnedMesh) { o.frustumCulled = false; if (o.morphTargetInfluences) this.face.push(o.morphTargetInfluences); } });
    const r = this.rig = new Rig(this.group); const R = r.rest; this.side = {}; for (const s of SIDES) {
      const sg = s === 'L' ? 1 : -1; const u0 = R[`Fore_${s}`].clone().sub(R[`Arm_${s}`]); const f0 = R[`Hand_${s}`].clone().sub(R[`Fore_${s}`]); const t0 = R[`Shin_${s}`].clone().sub(R[`Thigh_${s}`]); const c0 = R[`Foot_${s}`].clone().sub(R[`Shin_${s}`]);
      const d0 = R[`F3a_${s}`].clone().sub(R[`Hand_${s}`]).normalize(); const ac = R[`F5a_${s}`].clone().sub(R[`F2a_${s}`]); const n0 = V().crossVectors(d0, ac).multiplyScalar(-sg).normalize(); if (n0.y > 0 && Math.abs(n0.y) > 0.5) n0.negate();
      const S = this.side[s] = { N: Object.fromEntries(['Clav', 'Arm', 'Fore', 'Twist', 'Hand', 'Thigh', 'Shin', 'Foot', 'Toe'].map((n) => [n, `${n}_${s}`])), sg, u0, f0, n0: V().crossVectors(u0, f0).normalize(), t0, c0, d0, p0: n0, l1: u0.length(), l2: f0.length(), k1: t0.length(), k2: c0.length(), axis: f0.clone().normalize(), f: [] };
      for (let i = 1; i <= 5; i++) { const d = R[`F${i}b_${s}`].clone().sub(R[`F${i}a_${s}`]).normalize(); S.f.push({ a: `F${i}a_${s}`, b: `F${i}b_${s}`, k: i === 1 ? 0.5 : 0.95 + 0.05 * i, ax: V().crossVectors(d, i === 1 ? n0.clone().multiplyScalar(0.8).add(V().crossVectors(d0, n0).multiplyScalar(sg * 0.5)) : n0).normalize() }); }
    }
    this.reachFar = (this.side.L.l1 + this.side.L.l2) * 0.93; this.pos = V(); this.yaw = 0; this.spin = 0; this.speed = 0; this.phase = 0; this.clock = 0; this.hipY = 0.93; this.sway = 0; this.hip0 = { x: 0, y: 0.935, z: 0 }; this.r = rng(9);
    this.want = { bend: 0, drop: 0, side: 0, twist: 0 }; this.need = { ...this.want }; this.body = { bend: 0, drop: 0, side: 0, twist: 0 }; this.sp = {}; for (const k of PARAMS) this.sp[k] = { x: 0, v: 0 }; this.gaze = { yaw: { x: 0, v: 0 }, pitch: { x: 0, v: 0 } }; this.lookAt = null; this.mood = 0.12; this.talk = 0; this.ex = { smile: 0.12, blink: 0, talk: 0, next: 2 };
    this.feet = { L: this.foot('L'), R: this.foot('R') }; this.hand = {}; for (const s of SIDES) this.hand[s] = { s, free: true, from: null, to: () => this.swingGoal(s), t: 1, dur: 1, outA: 0, outB: 0, lift: 0, curl: 0.35, curlTo: 0.35, taper: 0, thumb: 0, thumbTo: 0, miss: 0, wrist: V(), d: V(), n: V() };
    this.put(0, 0, 0); return this;
  }

  /* ---- where he is. These three hand back scratch vectors ---- */
  local(x, y, z) { const s = Math.sin(this.yaw); const c = Math.cos(this.yaw); return v3(this.pos.x + x * c + z * s, y, this.pos.z - x * s + z * c); }
  turned(x, y, z) { const s = Math.sin(this.yaw); const c = Math.cos(this.yaw); return v3(x * c + z * s, y, -x * s + z * c); }
  inside(v) { const s = Math.sin(this.yaw); const c = Math.cos(this.yaw); const x = v.x - this.pos.x; const z = v.z - this.pos.z; return v3(x * c - z * s, v.y, x * s + z * c); }
  back(v) { const s = Math.sin(this.yaw); const c = Math.cos(this.yaw); return v3(v.x * c - v.z * s, v.y, v.x * s + v.z * c); } // a direction, into his own frame
  home(s, k = 1) { return this.local((s === 'L' ? 1 : -1) * 0.105 * k, 0, -0.01); }
  foot(s) { return { s, p: V(), yaw: 0, lift: 0, pitch: 0, pitch0: 0, u: -1, from: V(), y0: 0, dur: 0.4 }; }
  put(x, z, yaw) { this.pos.set(x, 0, z); this.yaw = yaw; this.speed = 0; for (const s of SIDES) { const f = this.feet[s]; f.p.copy(this.home(s)); f.yaw = yaw + (s === 'L' ? 0.14 : -0.14); f.u = -1; f.lift = f.pitch = 0; } this.hipY = 0.93; }
  get settled() { const b = this.body; return this.speed === 0 && Math.abs(b.bend - this.want.bend) < 0.05 && Math.abs(b.drop - this.want.drop) < 0.03 && this.feet.L.u < 0 && this.feet.R.u < 0; }
  // the middle of his palm, where it really is after the body has been solved
  palm(s) { const c = this.side[s]; const p = v3().copy(c.d0).multiplyScalar(PALM.along).addScaledVector(c.p0, PALM.off).applyQuaternion(this.rig.q[this.side[s].N.Hand]).add(this.rig.p[this.side[s].N.Hand]); return this.local(p.x, p.y, p.z); }
  grasp(s, along, off) { const c = this.side[s]; const p = v3().copy(c.d0).multiplyScalar(along).addScaledVector(c.p0, off).applyQuaternion(this.rig.q[this.side[s].N.Hand]).add(this.rig.p[this.side[s].N.Hand]); return this.local(p.x, p.y, p.z); }

  /* ---- his hands. A goal gives the palm's place, where the fingers point and which way the palm faces, all in the world ---- */
  reach(s, goal, dur = 0.6, { curl = 0.2, lift = 0, out = 0, free = false, taper = 0, thumb = 0 } = {}) {
    const h = this.hand[s]; const old = this.blend(h); const p = this.inside(old.p).clone(); const d = this.back(old.d).clone(); const n = this.back(old.n).clone(); h.from = () => ({ p: this.local(p.x, p.y, p.z), d: this.turned(d.x, d.y, d.z), n: this.turned(n.x, n.y, n.z) });
    h.to = goal; h.t = 0; h.dur = dur; h.lift = lift; h.outA = h.outB; h.outB = out; h.curlTo = curl; h.free = free; h.taper = taper; h.thumbTo = thumb;
  }
  release(s, dur = 0.7) { if (this.hand[s].free) return; this.reach(s, () => this.swingGoal(s), dur, { curl: 0.35, free: true }); }
  blend(h) { // hands come at a thing from outside it, and leave the same way, so they never pass through what they hold
    const b = h.to(false); if (h.t >= 1 || !h.from) return b; const a = h.from(); const k = smoother(h.t); const w = 6 * k * (1 - k); const p = v3().lerpVectors(a.p, b.p, k).addScaledVector(a.n, -h.outA * w * (1 - k)).addScaledVector(b.n, -h.outB * w * k); p.y += Math.sin(Math.PI * k) * h.lift; return { p, d: v3().lerpVectors(a.d, b.d, k).normalize(), n: v3().lerpVectors(a.n, b.n, k).normalize() };
  }
  swingGoal(s) { // arms hanging, swinging against the legs as he walks
    const sg = s === 'L' ? 1 : -1; const k = clamp(this.speed / 0.9); const w = Math.sin(this.phase * TAU + (s === 'L' ? 0 : Math.PI) + 0.5) * k; const br = Math.sin(this.clock * 1.7) * 0.004; const b = this.body;
    return { p: this.local(sg * (0.245 + 0.01 * k), 0.775 + br + 0.035 * w * w + 0.02 * k - b.drop * 0.9, 0.05 + w * 0.17 + b.bend * 0.25), d: this.turned(-sg * 0.08, -1, 0.22 + w * 0.42), n: this.turned(-sg, 0, -0.25) };
  }

  /* ---- one frame ---- */
  update(dt) { this.clock += dt; this.posture(dt); this.steps(dt); this.solve(dt); this.express(dt); }

  /* What his back, knees, side and shoulders have to do for both hands to reach. Found by small steps from the last answer, so it never jumps. */
  shoulder(b, s, wrist) {
    const R = this.rig.rest; const q = rot(b.bend * 0.34, b.twist * 0.25, b.side * 0.3); const p = v3().copy(R.Spine).sub(R.Hips).applyQuaternion(q); q.multiply(rot(b.bend * 0.33, b.twist * 0.35, b.side * 0.4)); p.add(v3().copy(R.Chest).sub(R.Spine).applyQuaternion(q)); q.multiply(rot(b.bend * 0.33, b.twist * 0.4, b.side * 0.3)); p.add(v3().copy(R[this.side[s].N.Arm]).sub(R.Chest).applyQuaternion(q));
    const h = this.hip0; p.x += h.x - wrist.x; p.y += h.y - b.drop - wrist.y; p.z += h.z - b.drop * 0.22 - b.bend * 0.10 - wrist.z; return Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
  }
  cost(b, tg) {
    const w = this.want; let c = 0.10 * (b.bend - w.bend) ** 2 + 1.7 * (b.drop - w.drop) ** 2 + 0.30 * (b.side - w.side) ** 2 + 0.16 * (b.twist - w.twist) ** 2 + 0.6 * Math.max(0, b.bend - 0.85) ** 2;
    for (const s of SIDES) { const t = tg[s]; if (!t) continue; const D = this.shoulder(b, s, t); const over = Math.max(0, D - this.reachFar); const near = Math.max(0, 0.24 - D); c += (over * over * 90 + near * near * 25) * t.w; } return c;
  }
  posture(dt) {
    const tg = {}; let any = false; for (const s of SIDES) { const h = this.hand[s]; if (h.free) continue; any = true; const g = h.to(true); const w = this.inside(g.p).addScaledVector(this.back(g.d).normalize(), -PALM.along).addScaledVector(this.back(g.n).normalize(), -PALM.off); w.w = smooth(h.t * 2.2 + 0.1); tg[s] = w; }
    const n = this.need; if (!any) for (const k of PARAMS) n[k] = this.want[k]; else { const t = this.trial || (this.trial = { ...n }); let best = this.cost(n, tg); for (let i = 0; i < 24; i++) { const k = PARAMS[(i >> 1) & 3]; const step = STEPS[i >> 3] * (k === 'drop' ? 0.5 : 1) * (i & 1 ? -1 : 1); t.bend = n.bend; t.drop = n.drop; t.side = n.side; t.twist = n.twist; t[k] = clamp(t[k] + step, LIMIT[k][0], LIMIT[k][1]); const c = this.cost(t, tg); if (c < best - 1e-9) { best = c; n[k] = t[k]; } } }
    for (const k of PARAMS) this.body[k] = spring(this.sp[k], n[k], any ? 0.18 : 0.30, dt, k === 'drop' ? 1.1 : 2.7);
  }

  steps(dt) {
    const v = this.speed; const F = this.feet; const moving = v > 0.07; const step = 0.36 + 0.24 * v; const cad = Math.max(0.62, v / (2 * step)); const SW = 0.40; if (moving) this.phase = (this.phase + cad * dt) % 1;
    const off = (s) => { const h = this.home(s, 1 - 0.18 * clamp(v)); return Math.hypot(F[s].p.x - h.x, F[s].p.z - h.z); };
    for (const s of SIDES) {
      const f = F[s]; const ph = (this.phase - (s === 'L' ? 0 : 0.5) + 1) % 1; const yw = this.yaw + (s === 'L' ? 0.14 : -0.14) * (1 - 0.4 * clamp(v)); const o = OTHER[s];
      if (f.u < 0) { const e = off(s); const ty = Math.abs(wrap(f.yaw - yw)); const go = F[o].u < 0 && (moving ? ph < SW * 0.6 : (e > 0.05 || ty > 0.32) && e + ty * 0.25 >= off(o) - 1e-4); if (go) { f.u = 0; f.from.copy(f.p); f.y0 = f.yaw; f.dur = moving ? SW / cad : 0.40; f.pitch0 = f.pitch; } }
      if (f.u >= 0) {
        f.u = Math.min(1, f.u + dt / f.dur); const rem = (1 - f.u) * f.dur; const ahead = moving ? v * (rem + (1 - SW) / cad * 0.5) : 0; const to = this.home(s, 1 - 0.18 * clamp(v)).add(this.turned(0, 0, ahead)); const k = smooth(f.u);
        f.p.lerpVectors(f.from, to, k); f.yaw = f.y0 + wrap(yw - f.y0) * k; f.lift = Math.sin(Math.PI * f.u) * (0.035 + 0.05 * clamp(v)); f.pitch = lerp(f.pitch0, 0, span(f.u, 0, 0.45)) - clamp(v / 0.8) * 0.26 * Math.sin(Math.PI * span(f.u, 0.35, 1.15)); if (f.u >= 1) { f.u = -1; f.lift = 0; f.pitch0 = 0; }
      } else { f.pitch = ease(f.pitch, moving ? clamp((-this.inside(f.p).z - 0.13) * 2.6, 0, 0.62) : 0, 16, dt); f.lift = 0; } // the heel comes up behind him before the foot leaves the ground
    }
  }

  solve(dt) {
    const r = this.rig; const b = this.body; const v = clamp(this.speed / 0.9); const F = this.feet; const R = r.rest; this.group.position.copy(this.pos); this.group.rotation.y = this.yaw; const A = this.ank || (this.ank = { L: { p: V(), rq: new T.Quaternion(), yq: new T.Quaternion() }, R: { p: V(), rq: new T.Quaternion(), yq: new T.Quaternion() } });
    for (const s of SIDES) { // the ankle of each foot, allowing for heel-up about the ball and toe-up about the heel
      const f = F[s]; const a = A[s]; a.yq.copy(rot(0, wrap(f.yaw - this.yaw), 0)); a.rq.copy(a.yq).multiply(rot(f.pitch, 0, 0)); const base = this.inside(f.p); const piv = f.pitch > 0 ? v3(0, 0.012, R[this.side[s].N.Toe].z - R[this.side[s].N.Foot].z) : v3(0, 0.012, -0.045); a.p.set(0, R[this.side[s].N.Foot].y, 0).sub(piv).applyQuaternion(a.rq).add(piv.applyQuaternion(a.yq)); a.p.x += base.x; a.p.y += f.lift; a.p.z += base.z;
    }
    const cz = (A.L.p.z + A.R.p.z) / 2; const cx = (A.L.p.x + A.R.p.x) / 2; this.sway = ease(this.sway, ((F.L.u >= 0 ? 0 : 1) - (F.R.u >= 0 ? 0 : 1)) * 0.022 * (0.4 + v), 7, dt);
    const h0 = this.hip0; h0.x = clamp(cx, -0.12, 0.12) * 0.75 + this.sway; h0.z = clamp(cz, -0.25, 0.25) * (0.75 - 0.35 * v); const hip = v3(h0.x, 0, h0.z - b.drop * 0.22 - b.bend * 0.10);
    let top = 0.935; for (const s of SIDES) { const h = R[this.side[s].N.Thigh]; const L = (this.side[s].k1 + this.side[s].k2) * 0.992; const dx = hip.x + h.x - A[s].p.x; const dz = hip.z + h.z - R.Hips.z - A[s].p.z; top = Math.min(top, A[s].p.y + Math.sqrt(Math.max(0.05, L * L - dx * dx - dz * dz)) + (R.Hips.y - h.y)); } // as high as both legs allow: he rises over a straight leg and dips between steps
    h0.y = ease(h0.y, top, 14, dt); this.hipY = hip.y = Math.min(h0.y, top + 0.02) - b.drop; const sw = Math.sin(this.phase * TAU + 0.5) * v; const br = Math.sin(this.clock * 1.7);
    r.p.Hips.copy(hip); r.b.Hips.position.copy(hip); r.set('Hips', rot(b.bend * 0.34 + 0.03 * v, b.twist * 0.25 - sw * 0.09, b.side * 0.3 + this.sway * 1.2)); r.rel('Spine', rot(b.bend * 0.33, b.twist * 0.35 + sw * 0.08, b.side * 0.4 - this.sway)); r.rel('Chest', rot(b.bend * 0.33 + br * 0.008, b.twist * 0.4 + sw * 0.10, b.side * 0.3 - this.sway * 0.8));
    // his eyes lead and his neck follows, within what a neck can do
    let ty = b.twist * 0.6; let tp = 0.03 + b.bend * 0.55; if (this.lookAt) { const t = this.inside(typeof this.lookAt === 'function' ? this.lookAt() : this.lookAt); const h = r.p.Head; const dx = t.x - h.x; const dz = t.z - h.z; ty = clamp(wrap(Math.atan2(dx, dz)), -1.2, 1.2); tp = clamp(Math.atan2(h.y + 0.08 - t.y, Math.hypot(dx, dz)), -0.45, 0.95 + b.bend * 0.2); }
    const gy = spring(this.gaze.yaw, ty, 0.34, dt); const gp = spring(this.gaze.pitch, tp, 0.34, dt); const cq = r.q.Chest; const hd = rot(gp, gy, 0); r.set('Neck', q4().copy(cq).slerp(hd, 0.45)); r.set('Head', q4().copy(cq).slerp(hd, 0.94));
    for (const s of SIDES) { this.leg(s, A[s]); this.arm(s, dt); }
  }
  leg(s, a) {
    const r = this.rig; const c = this.side[s]; const h = v3().copy(r.at(this.side[s].N.Thigh)); const pole = v3(0, 0, 1).applyQuaternion(a.yq); pole.x += c.sg * (0.08 + this.body.drop * 0.65); const k = bend(h, a.p, c.k1, c.k2, pole); const u = v3().copy(k.mid).sub(h); const l = v3().copy(k.end).sub(k.mid); const sx = v3().crossVectors(pole, u).normalize().negate(); if (sx.x < 0) sx.negate();
    r.set(this.side[s].N.Thigh, turn(c.t0, X, u, sx)); r.set(this.side[s].N.Shin, turn(c.c0, X, l, sx)); r.set(this.side[s].N.Foot, a.rq); r.set(this.side[s].N.Toe, this.feet[s].pitch > 0 ? a.yq : a.rq);
  }
  arm(s, dt) {
    const r = this.rig; const c = this.side[s]; const h = this.hand[s]; h.t = Math.min(1, h.t + dt / h.dur); h.curl = ease(h.curl, h.curlTo, 11, dt); h.thumb = ease(h.thumb, h.thumbTo, 9, dt); const g = this.blend(h); const d = this.back(g.d).normalize(); const n = this.back(g.n); n.addScaledVector(d, -n.dot(d)).normalize(); const w = this.inside(g.p).addScaledVector(d, -PALM.along).addScaledVector(n, -PALM.off);
    const s0 = v3().copy(r.rest[this.side[s].N.Arm]).sub(r.rest.Chest).applyQuaternion(r.q.Chest).add(r.p.Chest); const up = clamp((w.y - s0.y) / 0.5 + 0.12, 0, 1); const fw = clamp((w.z - s0.z) / 0.6, -0.4, 1); r.rel(this.side[s].N.Clav, rot(0, -c.sg * fw * 0.20, c.sg * up * 0.32));
    const sh = v3().copy(r.at(this.side[s].N.Arm)); const k = bend(sh, w, c.l1, c.l2, v3(c.sg * 0.62, -1, -0.55)); h.miss = w.distanceTo(k.end); const u = v3().copy(k.mid).sub(sh); const f = v3().copy(k.end).sub(k.mid); const nn = v3().crossVectors(u, f); if (nn.lengthSq() < 1e-8) nn.copy(c.n0); nn.normalize();
    r.set(this.side[s].N.Arm, turn(c.u0, c.n0, u, nn)); const fq = turn(c.f0, c.n0, f, nn); r.set(this.side[s].N.Fore, fq); const hq = turn(c.d0, c.p0, d, n);
    const ax = c.axis; const dq = q4().copy(fq).invert().multiply(hq); const pr = dq.x * ax.x + dq.y * ax.y + dq.z * ax.z; const tw = q4().set(ax.x * pr, ax.y * pr, ax.z * pr, dq.w); if (tw.lengthSq() < 1e-6) tw.identity(); tw.normalize(); if (tw.w < 0) tw.set(-tw.x, -tw.y, -tw.z, -tw.w); // the wrist's twist is shared along the forearm, as in a real arm
    r.set(this.side[s].N.Twist, q4().copy(fq).multiply(q4().slerp(tw, 0.55))); r.set(this.side[s].N.Hand, hq); for (let i = 0; i < 5; i++) { const q = c.f[i]; const k = h.curl * q.k * (1 - h.taper * TAPER[i]); _q3.setFromAxisAngle(q.ax, k * 0.95); if (i === 0 && h.thumb) _q3.premultiply(q4().setFromAxisAngle(c.p0, -c.sg * h.thumb)); r.rel(q.a, _q3); r.rel(q.b, _q3.setFromAxisAngle(q.ax, k * 1.25)); }
  }
  express(dt) { // blinks now and then; smiles and talks when there is someone to talk to
    const e = this.ex; e.next -= dt; if (e.next < -0.16) e.next = 1.6 + this.r() * 3.6; e.blink = e.next < 0 ? Math.sin(Math.PI * clamp(-e.next / 0.16)) : 0; e.smile = ease(e.smile, this.mood, 2.6, dt); this.talk = Math.max(0, this.talk - dt); e.talk = ease(e.talk, this.talk > 0 ? 0.35 + 0.45 * Math.abs(Math.sin(this.clock * 11) * Math.sin(this.clock * 4.3 + 1)) : 0, 22, dt); for (const m of this.face) { m[0] = e.smile; m[1] = e.blink; m[2] = e.talk; }
  }

  /* ---- things he can be asked to do. Each is a step-by-step routine; `yield` waits for the next frame and gives back its length ---- */
  *wait(s) { while (s > 0) s -= yield; }
  *walk(points, { yaw = null, speed = 0.92, near = 0.02 } = {}) {
    let i = 0; while (i < points.length) {
      const dt = yield; const last = i === points.length - 1; const to = v3(points[i][0] - this.pos.x, 0, points[i][1] - this.pos.z); const d = to.length(); if (last ? d < near || (d < 0.12 && this.speed < 0.05) : d < 0.34) { i++; continue; }
      let left = d; for (let k = i; k < points.length - 1; k++) left += Math.hypot(points[k + 1][0] - points[k][0], points[k + 1][1] - points[k][1]); const dir = Math.atan2(to.x, to.z); const off = Math.abs(wrap(dir - this.yaw)); const vmax = Math.min(speed * clamp(1.3 - off * 0.95, 0.10, 1), Math.sqrt(2 * 0.75 * Math.max(0, left)) + 0.02);
      this.speed = this.speed < vmax ? Math.min(vmax, this.speed + 1.15 * dt) : Math.max(vmax, this.speed - 2.2 * dt); this.turnTo(d > 0.15 || !last ? dir : this.yaw, dt); const m = Math.min(d, this.speed * dt); to.normalize(); const mv = last && d < 0.5 ? to : v3(Math.sin(this.yaw), 0, Math.cos(this.yaw)).lerp(to, 0.5).normalize(); this.pos.addScaledVector(mv, m);
    }
    this.speed = 0; if (yaw !== null) yield* this.face_(yaw);
  }
  // a body has weight: a turn builds up, and slows before it ends
  turnTo(yaw, dt) { const d = wrap(yaw - this.yaw); const v = clamp(d * 3.4, -2.2, 2.2); const a = 7 * dt; this.spin += clamp(v - this.spin, -a, a); this.yaw += this.spin * dt; return Math.abs(d) < 0.015 && Math.abs(this.spin) < 0.12; }
  *face_(yaw) { while (!this.turnTo(yaw, yield)); this.spin = 0; }
  style(w = {}) { Object.assign(this.want, { bend: 0, twist: 0, side: 0, drop: 0 }, w); }
}
const _q3 = new T.Quaternion();
