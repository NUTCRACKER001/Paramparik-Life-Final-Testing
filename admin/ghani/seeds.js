/* SeedSystem: groundnut kernels. One instanced mesh per heap, and one pool of falling kernels with real gravity. */
import { T, V, rng, clamp, lerp, ease, smooth, TAU } from './kit.js';

export const RIM = 1.222; export const BOWL_R = 0.56; // the mouth of the press
// the inside of the bowl: how wide it is at a given height
const WALL = [[0.725, 0.16], [0.78, 0.29], [0.90, 0.40], [1.06, 0.50], [1.185, 0.57]];
export function bowlRadius(y) { if (y <= WALL[0][0]) return WALL[0][1]; for (let i = 1; i < WALL.length; i++) if (y <= WALL[i][0]) { const [a, b] = [WALL[i - 1], WALL[i]]; return lerp(a[1], b[1], (y - a[0]) / (b[0] - a[0])); } return WALL[4][1]; }

function kernel(detail) { // a peeled groundnut: a slightly pinched oval
  const g = T.mergeVertices(new T.IcosahedronGeometry(1, detail).deleteAttribute('uv').deleteAttribute('normal')); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); const k = 1 - 0.13 * Math.exp(-x * x * 9) - (x > 0.6 ? 0.1 : 0); p.setXYZ(i, x * 0.0118, p.getY(i) * 0.0076 * k, p.getZ(i) * 0.0076 * k); } g.computeVertexNormals(); return g;
}
const SKIN = [0xB8694A, 0xC67F58, 0xA6563C, 0xD9A070];

export class SeedSystem {
  constructor(ctx) {
    this.ctx = ctx; this.geo = kernel(1); this.far = kernel(0); this.mat = new T.MeshStandardMaterial({ roughness: 0.55 }); this.group = new T.Group(); this.group.name = 'Seeds'; this.o = new T.Object3D(); this.c = new T.Color(); this.r = rng(5);
    this.N = 260; this.fly = new T.InstancedMesh(this.geo, this.mat, this.N); this.fly.castShadow = true; this.fly.frustumCulled = false; this.drops = Array.from({ length: this.N }, () => ({ on: false, p: V(), v: V(), a: 0, w: 0, ax: V(this.r() - 0.5, this.r() - 0.5, this.r() - 0.5).normalize(), rest: 0 })); this.cursor = 0;
    for (let i = 0; i < this.N; i++) { this.fly.setColorAt(i, this.tint()); this.hide(this.fly, i); } this.group.add(this.fly); this.press(ctx);
  }
  tint() { const r = this.r; return this.c.set(SKIN[(r() * 4) | 0]).multiplyScalar(0.8 + r() * 0.4); }
  hide(m, i) { this.o.position.set(0, -9, 0); this.o.scale.setScalar(0); this.o.updateMatrix(); m.setMatrixAt(i, this.o.matrix); }

  /* A mound of kernels lying on something: `r` across, `h` high in the middle. Returned group can be scaled down as it empties. */
  heap(r, h, count) {
    const g = new T.Group(); const base = new T.Mesh(new T.CircleGeometry(r, 28, 0, TAU).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ color: 0x7A3F28, roughness: 0.9 })); const p = base.geometry.attributes.position; for (let i = 0; i < p.count; i++) { const d = Math.hypot(p.getX(i), p.getZ(i)) / r; p.setY(i, h * (1 - d * d) - 0.006); } base.geometry.computeVertexNormals(); base.receiveShadow = true;
    const n = Math.round(count * clamp(this.ctx.tier.grass, 0.5, 1)); const m = new T.InstancedMesh(this.far, this.mat, n); const o = this.o; for (let i = 0; i < n; i++) { const d = Math.sqrt((i + 0.5) / n) * 0.985; const a = i * 2.39996 + this.r() * 0.3; o.position.set(Math.cos(a) * d * r, h * (1 - d * d) + this.r() * 0.006, Math.sin(a) * d * r); o.rotation.set((this.r() - 0.5) * 0.9, this.r() * TAU, (this.r() - 0.5) * 0.9); o.scale.setScalar(0.9 + this.r() * 0.3); o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, this.tint()); }
    m.receiveShadow = true; g.add(base, m); return g;
  }

  /* What lies in the press: whole kernels on top, turning to oily paste as the pestle works. */
  press() {
    const n = this.n = Math.round(620 * clamp(this.ctx.tier.grass, 0.5, 1)); this.charge = 0.55; this.paste = 0.4; this.shown = 0.55; this.bed = new T.InstancedMesh(this.geo, this.mat, n); this.bed.receiveShadow = true; this.bed.frustumCulled = false; this.k = [];
    for (let i = 0; i < n; i++) { this.k.push({ d: Math.sqrt((i + 0.5) / n), a: i * 2.39996, s: 0.9 + this.r() * 0.35, j: this.r(), rx: (this.r() - 0.5) * 1.2, ry: this.r() * TAU, up: 0 }); this.bed.setColorAt(i, this.tint()); }
    const g = new T.RingGeometry(0.02, 1, 56, 8).rotateX(-Math.PI / 2); this.cakeMat = new T.MeshStandardMaterial({ color: 0x9A6334, roughness: 0.42 });
    const p = g.attributes.position; this.cakeR = []; for (let i = 0; i < p.count; i++) { const x = p.getX(i); const z = p.getZ(i); const d = Math.hypot(x, z); this.cakeR.push(d); p.setY(i, 0.016 * Math.sin(x * 9 + z * 4) * Math.sin(z * 11 - x * 3) * (1 - d * 0.5) + 0.05 * d * d); } g.computeVertexNormals(); this.cake = new T.Mesh(g, this.cakeMat); this.cake.receiveShadow = true; this.group.add(this.bed, this.cake); this.layBed(0, 0);
  }
  get level() { return lerp(0.80, 1.075, this.shown); }
  layBed(dt, pestle) {
    const y = this.level; const R = bowlRadius(y) * 0.985; const whole = clamp(1 - this.paste * 0.75); const o = this.o; const churn = dt > 0;
    for (let i = 0; i < this.n; i++) {
      const k = this.k[i]; const d = k.d * R; if (churn) { let da = Math.atan2(Math.sin(k.a - pestle), Math.cos(k.a - pestle)); const near = Math.exp(-(da * da) * 5) * Math.exp(-Math.pow((d - 0.17) / 0.15, 2)); k.up = ease(k.up, near, 6, dt); k.a += dt * near * 0.9; k.ry += dt * near * 3; }
      const s = k.j < whole + 0.12 ? k.s : 0; o.position.set(Math.cos(k.a) * d, y + 0.05 * k.d * k.d + 0.010 + k.up * 0.028 + k.j * 0.006, -Math.sin(k.a) * d); o.rotation.set(k.rx + k.up, k.ry, k.rx * 0.6); o.scale.setScalar(Math.max(0.0001, s)); o.updateMatrix(); this.bed.setMatrixAt(i, o.matrix);
    }
    this.bed.instanceMatrix.needsUpdate = true; this.cake.position.y = y; this.cake.scale.set(R, 1, R); this.cakeMat.roughness = lerp(0.8, 0.30, this.paste); this.cakeMat.color.setRGB(lerp(0.42, 0.36, this.paste), lerp(0.20, 0.19, this.paste), lerp(0.10, 0.055, this.paste));
  }

  // throws `n` kernels from a point, with a push; they fall into the press or back to the ground
  toss(from, push, n, spread = 0.03) { for (let i = 0; i < n; i++) { const d = this.drops[this.cursor]; this.cursor = (this.cursor + 1) % this.N; d.on = true; d.rest = 0; d.life = 0; d.p.set(from.x + (this.r() - 0.5) * spread, from.y + (this.r() - 0.5) * spread, from.z + (this.r() - 0.5) * spread); d.v.set(push.x + (this.r() - 0.5) * 0.25, push.y + (this.r() - 0.5) * 0.25, push.z + (this.r() - 0.5) * 0.25); d.w = 6 + this.r() * 10; } }

  update(dt, { pestle = 0, spin = 0 } = {}) {
    // pressing turns kernels into paste and the bed sinks; fresh kernels raise it again
    const work = Math.abs(spin) * dt; this.paste = clamp(this.paste + work * 0.045); this.charge = Math.max(0.30, this.charge - work * 0.018); this.shown = ease(this.shown, this.charge, 2.2, dt); this.layBed(dt * clamp(Math.abs(spin) * 4), pestle);
    const o = this.o; const y0 = this.level + 0.02; let moved = false;
    for (let i = 0; i < this.N; i++) {
      const d = this.drops[i]; if (!d.on) continue; moved = true;
      if (d.rest > 0) { d.rest -= dt; if (d.rest <= 0) { d.on = false; this.hide(this.fly, i); continue; } } else {
        if (d.life > 0) { d.life -= dt; if (d.life <= 0) { d.on = false; d.life = 0; this.hide(this.fly, i); continue; } } d.v.y -= 9.8 * dt; d.p.addScaledVector(d.v, dt); d.a += d.w * dt; const r = Math.hypot(d.p.x, d.p.z); const inside = d.p.y < RIM && r < 0.74;
        if (inside) { const R = bowlRadius(d.p.y) - 0.015; if (r > R) { const nx = d.p.x / r; const nz = d.p.z / r; d.p.x = nx * R; d.p.z = nz * R; const vn = d.v.x * nx + d.v.z * nz; if (vn > 0) { d.v.x -= 1.25 * vn * nx; d.v.z -= 1.25 * vn * nz; } d.v.x -= nx * 0.8 * dt; d.v.z -= nz * 0.8 * dt; } }
        const floor = inside ? y0 + 0.05 * (r * r) / 0.25 : 0.006; if (d.p.y < floor) { d.p.y = floor; if (d.v.y < -0.7) { d.v.y *= -0.22; d.v.x *= 0.5; d.v.z *= 0.5; d.w *= 0.5; } else { d.rest = inside ? 0.8 + this.r() * 0.8 : 5; if (inside) { this.charge = Math.min(0.92, this.charge + 0.0021); this.paste = Math.max(0.05, this.paste - 0.0040); } } }
      }
      o.position.copy(d.p); o.quaternion.setFromAxisAngle(d.ax, d.a); o.scale.setScalar(d.rest > 0 && d.rest < 0.3 ? Math.max(0.0001, smooth(d.rest / 0.3)) : 1.05); o.updateMatrix(); this.fly.setMatrixAt(i, o.matrix);
    }
    if (moved) this.fly.instanceMatrix.needsUpdate = true;
  }
}
