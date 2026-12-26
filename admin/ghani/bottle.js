/* ParamparikBottle: the real one-litre bottle. Its outline was measured from the product photo, and its label was unrolled from the same photo. */
import { T, V, clamp, lerp, TAU, smooth } from './kit.js';
import { oilMaterial, oilSurface } from './oil.js';

const PX = 0.30 / 729; export const HEIGHT = 0.30; // the photo's 729 rows are 30 cm
const OUT = [[759, 88], [756, 97], [750, 100], [744, 99], [738, 97.5], [732, 99], [726, 102], [714, 105.5], [690, 106], [600, 106], [546, 106], [534, 105.5], [527, 104.5], [522, 102.5], [517, 104.5], [512, 105.2], [430, 105.3], [352, 105.2], [347, 103.5], [342, 100.5], [337, 103.5], [330, 105.5], [318, 105.5], [306, 105], [294, 104], [282, 102], [270, 99.5], [258, 97], [246, 94.5], [234, 91.5], [222, 88], [210, 84.5], [198, 80.5], [186, 75.5], [174, 70.5], [162, 66], [150, 60.5], [138, 54.5], [126, 47], [116, 40.5], [108, 36.5], [100, 36.5]].map(([y, r]) => [(759 - y) * PX, r * PX]);
const NECK = 0.272; const FULL = 0.2595; // full to just under the neck, as in the photo
const radius = (h) => { for (let i = 1; i < OUT.length; i++) if (h <= OUT[i][0]) { const [a, b] = [OUT[i - 1], OUT[i]]; return lerp(a[1], b[1], clamp((h - a[0]) / (b[0] - a[0]))); } return OUT[OUT.length - 1][1]; };
const box = (v, a, b, s) => smooth((v - a) / s) * smooth((b - v) / s);
// six pressed-in panels on the shoulder and six on the lower body
const panel = (th, h) => { const u = Math.abs(((th / TAU * 6 + 100.5) % 1) - 0.5) * 2; const k = 1 - smooth((u - 0.58) / 0.16); return k * (box(h, 0.028, 0.0905, 0.008) * 0.0021 + box(h, 0.180, 0.238, 0.010) * 0.0018); };

function shell(inset, seg, rows, top) {
  const p = []; const ix = []; for (let i = 0; i <= rows; i++) { const h = Math.pow(i / rows, 1) * top; for (let j = 0; j <= seg; j++) { const a = j / seg * TAU; const r = Math.max(0.002, radius(h) - panel(a, h) - inset); p.push(Math.sin(a) * r, h + (i === 0 ? inset : 0), Math.cos(a) * r); if (i < rows && j < seg) { const k = i * (seg + 1) + j; ix.push(k, k + 1, k + seg + 1, k + 1, k + seg + 2, k + seg + 1); } } }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); return g;
}

export class ParamparikBottle {
  static async load(load) {
    const label = await load.texture('label.jpg', { color: true, aniso: 8 }); const plastic = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, transparent: true, depthWrite: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor });
    plastic.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'float nv=abs(dot(normalize(normal),normalize(vViewPosition))); float a=mix(.72,.10,smoothstep(0.,.62,nv)); gl_FragColor=vec4(totalDiffuse*a*.28+totalSpecular*1.1,a*.8);'); };
    const seg = 60; const lg = new T.CylinderGeometry(105.6 * PX + 0.0003, 105.6 * PX + 0.0003, 160 * PX, 72, 1, true, Math.PI); const cap = [[0, 0], [0.0172, 0], [0.0175, 0.001], [0.0175, 0.0225], [0.0164, 0.0262], [0.0135, 0.0275], [0, 0.0278]]; const cg = new T.LatheGeometry(cap.map(([r, y]) => new T.Vector2(r, y)), 84); const cp = cg.attributes.position; for (let i = 0; i < cp.count; i++) { const x = cp.getX(i); const z = cp.getZ(i); const y = cp.getY(i); if (y > 0.002 && y < 0.021 && Math.hypot(x, z) > 0.015) { const k = 1 - 0.022 * (Math.sin(Math.atan2(x, z) * 42) > 0 ? 1 : 0); cp.setX(i, x * k); cp.setZ(i, z * k); } } cg.computeVertexNormals();
    this.kit = { shell: shell(0, 48, 92, NECK), oil: shell(0.0013, 32, 72, NECK), label: lg, cap: cg, plastic, labelMat: new T.MeshStandardMaterial({ map: label, roughness: 0.38 }), capMat: new T.MeshStandardMaterial({ color: 0xE9E9E4, roughness: 0.42 }) }; return this.kit;
  }
  constructor(fill = 0, capped = false) {
    const k = ParamparikBottle.kit; const g = this.group = new T.Group(); g.name = 'ParamparikBottle'; this.oilMat = oilMaterial({ level: true, glow: 1.0 }); this.oil = new T.Mesh(k.oil, this.oilMat); this.top = oilSurface(); this.label = new T.Mesh(k.label, k.labelMat); this.label.position.y = (759 - 432) * PX; this.shell = new T.Mesh(k.shell, k.plastic); this.shell.renderOrder = 4; this.cap = new T.Mesh(k.cap, k.capMat); this.cap.position.y = NECK - 0.0015;
    for (const m of [this.oil, this.label, this.cap]) { m.castShadow = true; m.receiveShadow = true; } g.add(this.oil, this.top, this.label, this.shell, this.cap); this.ring = 0; this.set(fill); this.cap.visible = capped;
  }
  get y() { return lerp(0.002, FULL, this.fill); }
  // fill follows volume, so the wide body rises slowly and the narrow shoulder quickly
  set(fill) { this.fill = clamp(fill); const y = this.y; const r = Math.max(0.004, radius(y) - 0.0022); this.oilMat.userData.level.value = y; this.oil.visible = this.top.visible = this.fill > 0.004; this.top.position.y = y; this.top.scale.set(r, 1, r); this.top.userData.u.uR.value = r; }
  pour(dt, seconds) { const a = Math.pow(radius(this.y) / 0.0436, 2); this.set(this.fill + dt / seconds / Math.max(0.22, a) * 0.86); }
  live(dt, t) { this.top.userData.u.uT.value = t; this.top.userData.u.uAmp.value = this.ring; }
}
