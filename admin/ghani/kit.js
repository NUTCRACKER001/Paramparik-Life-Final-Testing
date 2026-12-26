/* Small helpers shared by every part of the scene. */
import * as T from './vendor/three.js';
export { T };
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };                 // ease in and out
export const smoother = (t) => { t = clamp(t); return t * t * t * (t * (6 * t - 15) + 10); }; // the same, with no jolt at either end
export const span = (t, a, b) => clamp((t - a) / (b - a));                                    // how far t is between a and b
export const TAU = Math.PI * 2;
export const wrap = (a) => a - TAU * Math.floor((a + Math.PI) / TAU);                         // an angle between −π and π
// moves a value towards a target at a speed that doesn't depend on the frame rate
export const ease = (cur, to, rate, dt) => cur + (to - cur) * (1 - Math.exp(-rate * dt));
export const easeAngle = (cur, to, rate, dt) => cur + wrap(to - cur) * (1 - Math.exp(-rate * dt));
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);

/* One clock and one breeze for every plant, so the wind passes over the whole place together. */
export const wind = { time: { value: 0 }, strength: { value: 1 } };
export const NOISE = /* glsl */`
  float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
  float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
  float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=.5; } return s; }`;
export const WIND = /* glsl */`
  uniform float uTime; uniform float uWind;
  vec2 breeze(vec2 p){ float g=sin(p.x*.35+p.y*.22-uTime*.9)*.5+.5; float f=sin(p.x*1.7+uTime*2.1)+sin(p.y*2.3-uTime*1.7); return vec2(.65,.28)*(g*g*.9+.12+f*.10)*uWind; }`;

/* Everything that must be freed when the page goes away is registered here once. */
export class Bin {
  constructor() { this.items = new Set(); }
  add(...x) { x.forEach((i) => i && this.items.add(i)); return x[0]; }
  scene(root) {
    root.traverse((o) => {
      if (o.geometry) this.add(o.geometry); if (o.skeleton) this.add(o.skeleton);
      if (o.material) for (const k of Array.isArray(o.material) ? o.material : [o.material]) { this.add(k); for (const v of Object.values(k)) if (v && v.isTexture) this.add(v); }
    });
  }
  empty() { for (const i of this.items) if (i.dispose) i.dispose(); this.items.clear(); }
}

/* Texture coordinates travel as whole numbers to keep the files small (tools/login-scene/pack.mjs); this puts them back. */
export function unpack(g) { g.scene.traverse((o) => { const k = o.geometry && o.geometry.userData.uvScale; const u = k && o.geometry.attributes.uv; if (u && !(u.array instanceof Float32Array)) { const a = new Float32Array(u.count * 2); for (let i = 0; i < u.count; i++) { a[i * 2] = u.getX(i) / k; a[i * 2 + 1] = u.getY(i) / k; } o.geometry.setAttribute('uv', new T.BufferAttribute(a, 2)); } }); return g; }

/* Loads files relative to this folder and reports progress. A missing file rejects, and the caller falls back to the still picture. */
export function loader(onProgress = () => {}) {
  const m = new T.LoadingManager(); m.onProgress = (u, n, all) => onProgress(n / all);
  const at = (f) => new URL(`./assets/${f}`, import.meta.url).href; const no = (f) => (e) => { throw new Error(`scene file ${f} didn’t load`, { cause: e }); };
  const tex = new T.TextureLoader(m); const glb = new T.GLTFLoader(m); const hdr = new T.HDRLoader(m);
  return {
    texture: (f, { color = false, repeat = true, aniso = 4 } = {}) => tex.loadAsync(at(f)).then((t) => { if (color) t.colorSpace = T.SRGBColorSpace; if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = aniso; return t; }, no(f)),
    model: (f) => glb.loadAsync(at(f)).then(unpack, no(f)),
    sky: (f) => hdr.loadAsync(at(f)).catch(no(f))
  };
}

/* Scratch vectors and rotations for the work done on every frame, so nothing is left for the browser to clean up. They are handed out in turn and reused
   a few frames later: fine within a frame, never to be kept. Anything that must last is made with V() or .clone(). */
const VS = Array.from({ length: 4096 }, () => new T.Vector3()); const QS = Array.from({ length: 2048 }, () => new T.Quaternion()); let vi = 0; let qi = 0;
export const v3 = (x = 0, y = 0, z = 0) => VS[vi = (vi + 1) & 4095].set(x, y, z);
export const q4 = () => QS[qi = (qi + 1) & 2047].set(0, 0, 0, 1);
// a spring that settles without overshooting: moves s.x towards `to` in about `time` seconds
export function spring(s, to, time, dt, most = Infinity) { const w = 2 / Math.max(0.001, time); const x = w * dt; const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x); const c = s.x - to; const t = (s.v + w * c) * dt; s.v = (s.v - w * t) * e; const x1 = to + (c + t) * e; if (Math.abs(x1 - s.x) > most * dt) { s.v = Math.sign(x1 - s.x) * most; s.x += s.v * dt; } else s.x = x1; return s.x; }
