/* OilExtraction and CollectionVessel. Oil is one liquid wherever it appears: the same colour, the same thick, slow way of falling. */
import { T, V, clamp, lerp, ease, smooth, TAU } from './kit.js';

/* Golden oil: light goes into it and comes back out, so thin edges glow and the deep middle is amber. `level` hides whatever is above it. */
export function oilMaterial({ glow = 1, level = false } = {}) {
  const m = new T.MeshStandardMaterial({ color: 0xE09C0A, roughness: 0.07, side: T.DoubleSide }); m.userData.level = { value: 99 }; m.customProgramCacheKey = () => `oil-${level}-${glow}`; // without its own key, a bottle would borrow the stream's shader and never show a level
  m.onBeforeCompile = (s) => {
    s.uniforms.uLevel = m.userData.level; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH=position.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH; uniform float uLevel;').replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${level ? 'if(vH>uLevel) discard;' : ''}`)
      .replace('#include <opaque_fragment>', `float nv=abs(dot(normalize(normal),normalize(vViewPosition))); vec3 thin=vec3(.95,.60,.020), deep=vec3(.78,.40,.003); outgoingLight=mix(outgoingLight,mix(thin,deep,nv)*${(0.92 * glow).toFixed(3)},.60)+totalSpecular*.5;\n#include <opaque_fragment>`);
  }; return m;
}

/* A thread of oil falling from one point to another. It lengthens when it starts and its tail falls away when it stops. */
export class Stream {
  constructor(mat, { radius = 0.006, push = 0.1 } = {}) {
    this.top = V(); this.bot = V(); this.radius = radius; this.push = V(0, 0, push); this.head = 0; this.tail = 0; this.on = false; this.flow = 0; const N = this.N = 44; const S = this.S = 9; const g = new T.BufferGeometry(); this.pos = new T.BufferAttribute(new Float32Array((N + 1) * S * 3), 3).setUsage(T.DynamicDrawUsage); this.nor = new T.BufferAttribute(new Float32Array((N + 1) * S * 3), 3).setUsage(T.DynamicDrawUsage);
    const ix = []; for (let i = 0; i < N; i++) for (let j = 0; j < S; j++) { const a = i * S + j; const b = i * S + (j + 1) % S; ix.push(a, a + S, b, b, a + S, b + S); } g.setAttribute('position', this.pos); g.setAttribute('normal', this.nor); g.setIndex(ix); this.mesh = new T.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.visible = false;
  }
  set(top, bot) { this.top.copy(top); this.bot.copy(bot); }
  get landed() { return this.head >= 1 && this.tail < 1 && this.flow > 0.05; }
  update(dt, t, want) { // want: 0 to 1, how much is flowing
    if (want > 0.02 && !this.on) { this.on = true; this.head = 0; this.tail = 0; } const h = Math.max(0.01, this.top.y - this.bot.y); const T1 = Math.sqrt(2 * h / 9.8) * 1.25;
    if (want > 0.02) this.flow = ease(this.flow, want, 3.5, dt); else if (this.on) { this.flow = Math.max(this.flow * Math.exp(-1.2 * dt), 0.18); this.tail += dt / T1 * 0.85; if (this.tail >= 1) { this.on = false; this.flow = 0; } }
    this.mesh.visible = this.on; if (!this.on) return; this.head = Math.min(1, this.head + dt / T1); const { N, S, pos, nor } = this; const v0 = 0.16; const f = Math.sqrt(clamp(this.flow));
    for (let i = 0; i <= N; i++) {
      const s = lerp(this.tail, this.head, i / N); const k = s * s * 0.86 + s * 0.14; const x = lerp(this.top.x, this.bot.x, s) + Math.sin(t * 3.1 + s * 5) * 0.0010 * s; const z = lerp(this.top.z, this.bot.z, s) + Math.cos(t * 2.6 + s * 4) * 0.0010 * s; const y = this.top.y - h * k;
      const fall = Math.sqrt(v0 / (v0 + 2.6 * s * T1 * 1.6)); const tip = this.head < 1 ? 1 + 0.8 * Math.exp(-Math.pow((1 - i / N) * 9, 2)) : 1 + 1.3 * Math.exp(-(1 - s) * 34); const end = this.head < 1 ? Math.sqrt(clamp((1 - i / N) * 9)) : 1; const st = this.tail > 0 ? Math.sqrt(clamp(i / N * 7)) : 1; const r = this.radius * f * Math.max(0.42, fall) * tip * end * st * (1 + 0.07 * Math.sin(s * 26 - t * 13));
      for (let j = 0; j < S; j++) { const a = j / S * TAU; const c = Math.cos(a); const q = Math.sin(a); const n = (i * S + j) * 3; pos.array[n] = x + c * r; pos.array[n + 1] = y; pos.array[n + 2] = z + q * r; nor.array[n] = c; nor.array[n + 1] = 0; nor.array[n + 2] = q; }
    }
    pos.needsUpdate = nor.needsUpdate = true;
  }
}

/* The flat top of a pool of oil, with rings spreading from where the thread lands. */
export function oilSurface() {
  const g = new T.RingGeometry(0.0001, 1, 48, 14).rotateX(-Math.PI / 2); const m = new T.MeshStandardMaterial({ color: 0xE09E10, roughness: 0.05 }); const u = m.userData.u = { uT: { value: 0 }, uAmp: { value: 0 }, uAt: { value: new T.Vector2() }, uR: { value: 0.1 } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP=position.xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vP; uniform float uT,uAmp,uR; uniform vec2 uAt;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 q=vP*uR-uAt; float d=length(q)+1e-5; float w=cos(d*330.-uT*15.)*exp(-d*24.)*uAmp + .10*sin(vP.x*5.+uT*1.3)*sin(vP.y*4.-uT); vec2 gr=q/d*w*.42; normal=normalize(normal+(viewMatrix*vec4(gr.x,0.,gr.y,0.)).xyz);`)
      .replace('#include <opaque_fragment>', 'float e=smoothstep(.80,1.,length(vP)); outgoingLight=mix(outgoingLight,vec3(.90,.52,.010),.62)*mix(1.,1.25,e)+totalSpecular*.4;\n#include <opaque_fragment>');
  }; const o = new T.Mesh(g, m); o.userData.u = u; return o;
}

const INSIDE = [[0.012, 0.084], [0.05, 0.117], [0.10, 0.140], [0.134, 0.142], [0.178, 0.123], [0.20, 0.103]];
const inner = (y) => { for (let i = 1; i < INSIDE.length; i++) if (y <= INSIDE[i][0]) { const [a, b] = [INSIDE[i - 1], INSIDE[i]]; return lerp(a[1], b[1], clamp((y - a[0]) / (b[0] - a[0]))); } return 0.103; };

/* CollectionVessel: the brass pot. `fill` is 0 to 1 and only changes when oil really goes in or out. */
export class CollectionVessel {
  constructor(model) { this.group = model; this.fill = 0; this.top = oilSurface(); this.group.add(this.top); this.ring = 0; this.home = V(0, 0, 0.875); this.group.position.copy(this.home); this.show(0, 0); }
  get y() { return lerp(0.014, 0.168, Math.pow(this.fill, 0.86)); }
  show(dt, t) { const r = inner(this.y); this.top.position.y = this.y; this.top.scale.set(r, 1, r); this.top.visible = this.fill > 0.004; const u = this.top.userData.u; u.uT.value = t; u.uR.value = r; u.uAmp.value = this.ring; this.top.quaternion.copy(this.group.quaternion).invert(); this.top.quaternion.slerp(new T.Quaternion(), 0.4); }
}

/* OilExtraction: oil appears because the press is turning on seeds. It lags the bullock a little, as pressed oil does. */
export class OilExtraction {
  constructor() {
    this.mat = oilMaterial(); this.group = new T.Group(); this.group.name = 'Oil'; this.rate = 0; this.stream = new Stream(this.mat, { radius: 0.0088 }); this.group.add(this.stream.mesh); const n = 30; const p = []; const ix = [];
    for (let i = 0; i <= n; i++) { const s = i / n; const z = lerp(0.40, 0.812, s); const y = 0.352 - (z - 0.30) * 0.098 + 0.004 - 0.010 * smooth((s - 0.9) * 10); const w = 0.021 + 0.003 * Math.sin(s * 19); for (const k of [-1, -0.5, 0, 0.5, 1]) p.push(k * w, y - 0.020 + (1 - k * k) * 0.0035 + Math.abs(k) * 0.002, z); if (i < n) for (let j = 0; j < 4; j++) { const a = i * 5 + j; ix.push(a, a + 5, a + 1, a + 1, a + 5, a + 6); } }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); this.film = new T.Mesh(g, this.mat); this.group.add(this.film); this.wet = 1; this.top = V(0, 0.293, 0.834);
  }
  update(dt, t, { spin, seeds, vessel, under }) {
    this.rate = ease(this.rate, clamp(Math.abs(spin) / 0.30) * smooth(seeds.charge * 2.2), 0.75, dt); const flow = under ? this.rate : 0; const y = vessel.group.position.y + vessel.y; this.stream.set(this.top, V(this.top.x, y, this.top.z + 0.030)); this.stream.update(dt, t, flow > 0.12 ? flow : 0);
    this.film.scale.x = lerp(0.35, 1, clamp(this.rate * 1.3)); if (this.stream.landed && under) vessel.fill = Math.min(1, vessel.fill + dt * this.stream.flow / 80); vessel.ring = ease(vessel.ring, this.stream.landed && under ? 1 : 0, 2.5, dt); vessel.top.userData.u.uAt.value.set(0, this.top.z + 0.030 - vessel.group.position.z);
  }
}
