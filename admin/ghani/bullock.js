/* BullockCharacter: a rigged animal whose walk was planted on this exact circle beforehand, so a hoof that is down stays where it is.
   The pose is read from how far it has walked, never from a clock: if the bullock slows, its legs slow with it, and the pole can't get ahead. */
import { T, clamp, smooth, TAU, ease, rng } from './kit.js';
import { PATH } from './ghani.js';

const SCALE = 0.90; const STRIDES = 15; const LEAD = Math.atan(0.567 / PATH); // the neck is this far ahead of the body's own place on the circle
export const POLE_LEAD = LEAD;
const STEP = TAU / STRIDES;

export class BullockCharacter {
  async load(load, mats) {
    const [g, fur, furN, eye] = await Promise.all([load.model('bullock.glb'), load.texture('bull_fur.jpg', { color: true }), load.texture('bull_fur_n.jpg'), load.texture('bull_eye.jpg', { color: true })]);
    eye.flipY = fur.flipY = furN.flipY = false;
    const std = (o) => new T.MeshStandardMaterial({ vertexColors: true, ...o }); const M = mats.M;
    M.coat = std({ map: fur, normalMap: furN, roughness: 0.72, color: 0xE2D8C6 }); M.coat.normalScale.set(0.5, 0.5);
    M.hair = std({ normalMap: furN, roughness: 0.6, side: T.DoubleSide }); M.hoof = std({ roughness: 0.55 }); M.eye = std({ map: eye, roughness: 0.12 });
    M.horn = std({ roughness: 0.42 }); M.redcord = std({ color: 0xA8261C, roughness: 0.9, normalMap: M.rope.normalMap }); M.bluebead = std({ color: 0x1F5E8C, roughness: 0.25 });
    this.group = mats.apply(g.scene); this.group.scale.setScalar(SCALE);
    this.group.traverse((o) => { if (o.isSkinnedMesh) { o.frustumCulled = false; if (o.material === M.eye) o.castShadow = false; } });
    this.mixer = new T.AnimationMixer(this.group); const clip = (n) => { const c = g.animations.find((a) => a.name === n); if (!c) throw new Error(`bullock.glb has no “${n}” animation`); const a = this.mixer.clipAction(c); a.play(); a.paused = true; return a; };
    this.walk = clip('Circle'); this.stand = clip('Stand'); this.len = this.walk.getClip().duration;
    this.b = {}; g.scene.traverse((o) => { if (o.isBone) this.b[o.name] = o; });
    for (const n of ['Chest', 'Neck1', 'Neck3', 'Head', 'Jaw', 'Ear_L', 'Ear_R', 'Tail1', 'Tail3']) if (!this.b[n]) throw new Error(`bullock.glb has no “${n}” bone`);
    this.pure = {}; for (const n in this.b) this.pure[n] = this.b[n].quaternion.clone();
    this.angle = 0; this.rest = 0; this.r = rng(77); this.next = { L: 2, R: 3.4, tail: 1.5 }; this.flick = { L: 9, R: 9, tail: 9 }; this.look = 0; this.lookTo = 0; this.q = new T.Quaternion(); this.e = new T.Euler();
    this.place(0, 0); return this;
  }
  // the nearest angle at or after `a` where three hooves are already down, so it can stand without shuffling
  static standAt(a) { return (Math.ceil(a / STEP - 0.5) + 0.5) * STEP; }

  place(angle, rest) {
    this.angle = angle; this.rest = rest; const g = this.group; g.position.set(Math.cos(angle) * PATH, 0, -Math.sin(angle) * PATH); g.rotation.y = angle + Math.PI;
    const p = angle / STEP; this.walk.time = (p - Math.floor(p)) * this.len; const w = smooth(rest); this.walk.weight = 1 - w; this.stand.weight = w;
    // the mixer only writes a bone when its clip value changes, so yesterday's ear-flick has to be taken off first or it would add up
    for (const n in this.pure) this.b[n].quaternion.copy(this.pure[n]); this.mixer.update(0); for (const n in this.pure) this.pure[n].copy(this.b[n].quaternion);
  }
  add(n, x, y, z) { const b = this.b[n]; if (b) b.quaternion.multiply(this.q.setFromEuler(this.e.set(x, y, z))); }

  // the small things that make it alive: breath, ears, tail, chewing, a look round, and weight eased from leg to leg when standing
  live(dt, t) {
    const w = smooth(this.rest); const f = this.flick;
    for (const k of ['L', 'R', 'tail']) { f[k] += dt; this.next[k] -= dt; if (this.next[k] <= 0) { f[k] = 0; this.next[k] = (k === 'tail' ? 3.2 : 2.4) + this.r() * 5; } }
    const ear = (x) => (x < 0.55 ? Math.sin(x / 0.55 * Math.PI * 3) * (1 - x / 0.55) : 0);
    this.add('Ear_L', 0.10 * Math.sin(t * 0.9), 0, ear(f.L) * 0.55); this.add('Ear_R', 0.10 * Math.sin(t * 0.8 + 1), 0, -ear(f.R) * 0.55);
    const s = f.tail < 1.9 ? Math.sin(f.tail / 1.9 * Math.PI) : 0; const sw = Math.sin(t * 1.25) * 0.09 + s * Math.sin(f.tail * 5.2) * 0.42;
    this.add('Tail1', 0, 0, sw * 0.5); this.add('Tail2', 0, 0, sw * 0.6); this.add('Tail3', -s * 0.12, 0, sw * 0.8); this.add('Tail4', -s * 0.2, 0, sw); this.add('Tail5', -s * 0.2, 0, sw);
    const br = Math.sin(t * 1.9); const c = this.b.Chest.scale; c.set(1 + br * 0.006, 1, 1 + br * 0.004); // breath, about once every three seconds
    if (Math.abs(this.lookTo - this.look) < 0.01 && this.r() < dt * 0.22) this.lookTo = (this.r() - 0.4) * 0.5 * (0.35 + 0.65 * w);
    this.look = ease(this.look, this.lookTo, 1.1, dt); const nod = Math.sin(t * 0.7) * 0.025 * w;
    this.add('Neck3', nod + 0.05 * w, 0, 0); this.add('Neck3', 0, this.look * 0.45, 0); this.add('Head', nod, this.look * 0.55, 0);
    this.add('Jaw', Math.max(0, Math.sin(t * 4.1)) * 0.09 * clamp(Math.sin(t * 0.21) * 3 + 1.4), 0, 0);
    this.add('Spine', 0, 0, Math.sin(t * 0.43) * 0.012 * w);
  }
}
