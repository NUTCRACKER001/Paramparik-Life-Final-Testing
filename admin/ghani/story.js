/* One story for the whole yard. The bullock turns the press, the press makes the oil, the oil fills the pot, the pot fills the drum, the drum fills the
   bottle, and the farmer does the work in between. There is one state at a time and one thing moving him; nothing runs on a loop of its own, so nothing can
   drift out of step and there is no point where it restarts. */
import { T, V, v3, q4, clamp, lerp, smooth, smoother, ease, TAU, wrap } from './kit.js';
import { BullockCharacter, POLE_LEAD } from './bullock.js';
import { ParamparikBottle } from './bottle.js';
import { CollectionVessel, OilExtraction, Stream } from './oil.js';
import { SeedSystem } from './seeds.js';
import { curlFor, PALM, PINCH } from './farmer.js';

/* Every state begins and ends standing upright and still, with his hands empty or on the basket he is carrying. That is what makes any order safe. */
export const NEXT = {
  IDLE: ['PREPARING_SEEDS', 'COLLECTING_OIL', 'HANDLING_BOTTLE', 'LOGIN_REMINDER'], PREPARING_SEEDS: ['LOADING_PRESS'], LOADING_PRESS: ['PRESSING'], COLLECTING_OIL: ['PRESSING'], PRESSING: ['EXTRACTING_OIL'], EXTRACTING_OIL: ['RETURNING_TO_IDLE'],
  HANDLING_BOTTLE: ['RETURNING_TO_IDLE'], LOGIN_REMINDER: ['RETURNING_TO_IDLE'], RETURNING_TO_IDLE: ['IDLE']
};
export const REMINDER = 'Login kar lo yaar! 😊';

const PACE = 0.72 / 2.35; const STEP = TAU / 15; const BRAKE = 0.075;   // the bullock's walk, as an angle a second; and how gently it stops
const CLEAR = [0.30, 2.75];                                             // where the pole may stand while someone works at the front: right, back or left
const BENCH = 0.52; const TAP = V(-1.75, 0.833, 3.45); const HANDLE = V(-1.835, 0.908, 3.45); const DRUM = V(-2.05, 0.95, 3.45); const CAPS = V(-1.23, 0.562, 3.39); const WORK = V(-1.68, BENCH, 3.575);
const ROW = [-1.52, -1.40, -1.28].map((x) => V(x, BENCH, 3.585)); const CRATE = V(-0.84, 0.545, 3.44); const RIM = 0.925; const SEAT = 0.42;
const AT = { station: [-1.64, 3.02, 0], crate: [-1.10, 2.90, 0], row: [-1.36, 3.02, 0], sacks: [-3.54, -1.74, 1.50], stool: [-2.42, 2.78, -0.98], pour: [-0.82, 0.71, 2.285], pot: [-0.425, 1.005, 1.87], drum: [-2.05, 2.96, 0], watch: [-1.75, 2.72, 2.35] };
const BASKET_AT = { sacks: V(-3.02, SEAT, -1.72), bench: V(-2.84, SEAT, 3.05) }; const SACK = V(-3.24, 0.545, -2.26);
const LEFT_PATH = [[-2.60, 2.50], [-3.32, 1.85], [-3.62, 0.70], [-3.66, -0.60]];

/* Something with a place in the world. It moves only when told to, and once hands are on it (`held`) it and they are one: see `settle`. */
class Prop {
  constructor(obj, at, man) { this.obj = obj; this.man = man; this.p = at.clone(); this.pitch = 0; this.yaw = 0; this.to = () => ({ p: at }); this.from = null; this.t = 1; this.dur = 1; this.lift = 0; this.held = []; this.ahead = { p: at.clone(), pitch: 0, yaw: 0 }; this.miss = 0; this.vis = V().copy(at); }
  stay(at) { const p = at.clone(); this.p.copy(p); this.to = () => ({ p }); this.from = null; this.t = 1; this.held.length = 0; }
  move(to, dur = 0.6, lift = 0) { // always starts from exactly where it is
    const f = this.man; const at = f.inside(this.p).clone(); const y = wrap(this.yaw - f.yaw); const { pitch } = this; this.from = () => ({ p: f.local(at.x, at.y, at.z), pitch, yaw: f.yaw + y }); this.to = to; this.t = 0; this.dur = dur; this.lift = lift;
  }
  pose(t, out) { const b = this.to(); if (t >= 1 || !this.from) { out.p.copy(b.p); out.pitch = b.pitch || 0; out.yaw = b.yaw || 0; return out; } const a = this.from(); const k = smoother(t); out.p.lerpVectors(a.p, b.p, k); out.p.y += Math.sin(Math.PI * k) * this.lift; out.pitch = lerp(a.pitch || 0, b.pitch || 0, k); out.yaw = (a.yaw || 0) + wrap((b.yaw || 0) - (a.yaw || 0)) * k; return out; }
  update(dt) { this.t = Math.min(1, this.t + dt / this.dur); this.pose(this.t, this); this.pose(Math.min(1, this.t + 0.13 / this.dur), this.ahead); this.show(); }
  show() { this.obj.position.copy(this.p); this.vis.copy(this.p); this.obj.rotation.set(this.pitch, this.yaw, 0, 'YXZ'); }
  settle() { // after his body has been solved: whatever is left between palm and object is closed by the object, so contact is exact
    if (!this.held.length) return; const o = v3(); for (const s of this.held) { const h = this.man.hand[s]; o.add(this.man.palm(s)).sub(h.to(false).p); } o.divideScalar(this.held.length); this.miss = o.length(); if (this.miss > 0.0004) { this.obj.position.add(o); this.vis.add(o); }
  }
}

export class Story {
  constructor(ctx) { this.ctx = ctx; this.group = new T.Group(); this.group.name = 'Story'; }
  async load(load, mats, { ghani, bullock, farmer }) {
    const [props] = await Promise.all([load.model('props.glb'), ParamparikBottle.load(load)]); mats.apply(props.scene); this.ghani = ghani; this.bullock = bullock; this.farmer = farmer; const g = this.group; this.seeds = new SeedSystem(this.ctx); this.oil = new OilExtraction(); g.add(this.seeds.group, this.oil.group);
    this.vessel = new CollectionVessel(props.scene.getObjectByName('Vessel')); this.pot = new Prop(this.vessel.group, this.vessel.home, farmer); const basket = props.scene.getObjectByName('Basket'); this.basket = new Prop(basket, BASKET_AT.sacks, farmer); this.load_ = this.seeds.heap(0.205, 0.055, 380); basket.add(this.load_); this.basketFill = 0; g.add(this.vessel.group, basket);
    for (const [x, z, r, y] of [[-3.24, -2.30, 0.225, 0.485], [-2.72, -2.62, 0.205, 0.425], [-3.66, -2.86, 0.235, 0.585]]) { const h = this.seeds.heap(r, 0.05, 420); h.position.set(x, y, z); g.add(h); }
    this.tapFlow = new Stream(this.oil.mat, { radius: 0.0066 }); this.tipFlow = new Stream(this.oil.mat, { radius: 0.0125 }); g.add(this.tapFlow.mesh, this.tipFlow.mesh);
    // four bottles, always the same four: under the tap, in the row on the bench, or in the crate
    this.bottles = [0, 1, 2, 3].map((i) => { const b = new ParamparikBottle(0, false); g.add(b.group); const p = new Prop(b.group, ROW[0], farmer); p.b = b; p.where = 'crate'; p.turn = [0.2, -0.15, 0.1, 0][i]; return p; }); this.row = [null, null, null];
    this.cap = new T.Mesh(ParamparikBottle.kit.cap, ParamparikBottle.kit.capMat); this.cap.visible = false; this.cap.castShadow = true; g.add(this.cap); for (const [x, z, t] of [[0, 0, 0], [0.026, 0.012, 0.9], [-0.022, 0.018, -0.7]]) { const c = new T.Mesh(this.cap.geometry, this.cap.material); c.position.set(CAPS.x + x, CAPS.y - 0.036 + Math.abs(t) * 0.012, CAPS.z + z); c.rotation.set(t, 0, t * 0.7); c.castShadow = true; g.add(c); }
    this.fist = this.seeds.heap(0.034, 0.014, 26); this.fist.visible = false; g.add(this.fist);
    this.state = 'IDLE'; this.log = []; this.faults = []; this.angle = 0; this.spin = 0; this.go = true; this.stopAt = null; this.stopped = false; this.tap = 0; this.tip = 0; this.t = 0; this.call = null; this.visiting = false; this.say = null; this.gazeOver = null; this.potUnder = true; this.fistOf = null; this.capOf = null; this.basketAt = 'sacks'; return this;
  }
  get active() { return this.bottles.find((b) => b.where === 'tap') || null; }
  get bottle() { return (this.active || this.bottles[0]).b; }

  /* ---- the bullock ---- */
  halt() { // the first place it can stop without hurrying, that also leaves the front of the press free
    if (!this.go) return; let a = BullockCharacter.standAt(this.angle + this.spin * this.spin / (2 * BRAKE) + 0.03); for (let i = 0; i < 16; i++, a += STEP) { const p = ((a + POLE_LEAD) % TAU + TAU) % TAU; if (p > CLEAR[0] && p < CLEAR[1]) break; } this.stopAt = a; this.go = false;
  }
  start() { this.go = true; this.stopped = false; }
  drive(dt) {
    if (this.go) { this.spin = Math.min(PACE, this.spin + 0.13 * dt); this.angle += this.spin * dt; if (this.stopAt !== null && this.angle > this.stopAt + STEP) this.stopAt = null; } else if (!this.stopped) {
      const left = this.stopAt - this.angle; this.spin = Math.min(this.spin + 0.13 * dt, PACE, Math.sqrt(2 * BRAKE * Math.max(0, left)) + 0.004); this.angle += Math.min(left, this.spin * dt); if (left < 0.0008) { this.angle = this.stopAt; this.spin = 0; this.stopped = true; }
    }
    const rest = this.stopAt === null ? 0 : 1 - clamp(Math.abs(this.angle - this.stopAt) / (0.30 * STEP)); this.bullock.place(this.angle, rest); this.bullock.live(dt, this.t); this.ghani.turn(this.angle + POLE_LEAD);
  }

  /* ---- one frame ---- */
  update(dt) {
    this.t += dt; const f = this.farmer; const t = this.t; this.drive(dt); if (this.script) this.script.next(dt); if (this.gazeOver) { f.lookAt = this.gazeOver.at; this.gazeOver.left -= dt; if (this.gazeOver.left <= 0) this.gazeOver = null; } else f.lookAt = this.eyes || null;
    // the things, then him, then the last millimetres between them
    this.basket.update(dt); this.pot.update(dt); for (const b of this.bottles) b.update(dt); f.update(dt); this.basket.settle(); this.pot.settle(); for (const b of this.bottles) b.settle();
    this.load_.visible = this.basketFill > 0.03; const bf = Math.sqrt(clamp(this.basketFill)); this.load_.position.y = 0.045 + 0.095 * bf; this.load_.scale.set(0.76 + 0.24 * bf, 0.5 + 0.5 * bf, 0.76 + 0.24 * bf);
    this.fist.visible = !!this.fistOf; if (this.fistOf) this.fist.position.copy(f.grasp(this.fistOf, 0.105, 0.045)); this.cap.visible = !!this.capOf; if (this.capOf) this.cap.position.copy(f.grasp(this.capOf, PINCH.along, PINCH.off)).y -= 0.014;
    this.seeds.update(dt, { pestle: this.angle + POLE_LEAD, spin: this.spin }); this.oil.update(dt, t, { spin: this.spin, seeds: this.seeds, vessel: this.vessel, under: this.potUnder }); this.vessel.show(dt, t);
    const a = this.active; if (a) this.tapFlow.set(TAP, v3(TAP.x, BENCH + Math.max(0.004, a.b.y), TAP.z)); this.tapFlow.update(dt, t, this.tap); if (a && this.tapFlow.landed && a.b.fill < 1) a.b.pour(dt, 8.2); for (const b of this.bottles) { b.b.ring = ease(b.b.ring, b === a && this.tapFlow.landed ? 1 : 0, 3, dt); b.b.live(dt, t); }
    if (this.tip > 0) { const lip = v3(0, 0.224, 0.132).applyQuaternion(this.pot.obj.quaternion).add(this.pot.obj.position); this.tipFlow.set(lip, v3(lip.x, DRUM.y - 0.10, Math.min(lip.z + 0.02, DRUM.z + 0.05))); } this.tipFlow.update(dt, t, this.tip);
  }

  /* ---- taking hold and letting go ---- */
  /* A palm on the side of something round. `a` is how far round it he holds, `r` and `h` where, `dip` how far his fingers point down, `up` how much the palm is underneath. */
  hold(s, prop, spec, dur = 0.6) {
    const f = this.farmer; const sg = s === 'L' ? 1 : -1; const h = f.hand[s]; const c = h.g = { r: spec.r, h: spec.h, a: spec.a || 0, dip: spec.dip || 0, up: spec.up || 0 }; h.spec = { ...c };
    f.reach(s, (lead) => {
      const o = lead ? prop.ahead : prop; const ca = Math.cos(c.a); const sa = Math.sin(c.a); const q = q4().setFromAxisAngle(f.turned(1, 0, 0), o.pitch); const out = f.turned(sg * ca, 0, sa); const cd = Math.cos(c.dip); const cu = Math.cos(c.up);
      return { p: v3().copy(out).multiplyScalar(c.r).applyQuaternion(q).add(o.p).add(v3(0, c.h, 0).applyQuaternion(q)), d: f.turned(-sg * sa * cd, -Math.sin(c.dip), ca * cd).applyQuaternion(q), n: v3().copy(out).multiplyScalar(-cu).add(v3(0, Math.sin(c.up), 0)).applyQuaternion(q) };
    }, dur, { curl: spec.open === undefined ? 0 : spec.open, out: spec.out === undefined ? 0.075 : spec.out, lift: spec.lift || 0, taper: spec.taper || 0, thumb: spec.thumb || 0 });
  }
  *regrip(s, to, dur) { const c = this.farmer.hand[s].g; const a = { ...c }; let k = 0; while (k < 1) { k = Math.min(1, k + (yield) / dur); const e = smoother(k); for (const n in to) c[n] = lerp(a[n], to[n], e); } } // slides his hand along what he holds
  *until(ok, most, what) { let s = 0; while (!ok()) { s += yield; if (s > most) { this.faults.push(`${what} at ${this.t.toFixed(1)} s`); return; } } }
  *touch(hands, what) { const h = this.farmer.hand; yield* this.until(() => hands.every((s) => h[s].t >= 1 && h[s].miss < 0.012), 3, `couldn’t reach the ${what}`); } // waits for contact, not for a clock
  *grab(prop, hands, spec, dur, what) { for (const s of hands) this.hold(s, prop, spec, dur); yield* this.touch(hands, what); for (const s of hands) this.farmer.hand[s].curlTo = spec.curl === undefined ? curlFor(spec.r) : spec.curl; yield* this.farmer.wait(0.16); for (const s of hands) if (!prop.held.includes(s)) prop.held.push(s); }
  *settled(prop, what) { yield* this.until(() => prop.t >= 1, 6, `never finished moving the ${what}`); yield* this.farmer.wait(0.10); }
  *letGo(prop, hands, { dur = 0.7, stay = null } = {}) { const f = this.farmer; if (stay) prop.stay(stay); else for (const s of hands) prop.held.splice(prop.held.indexOf(s), 1); for (const s of hands) f.hand[s].curlTo = 0; yield* f.wait(0.13); for (const s of hands) f.release(s, dur); }
  carry(y, z, pitch = 0) { const f = this.farmer; return () => ({ p: f.local(0, y, z), pitch, yaw: f.yaw }); }
  point(s, at, { d = [0, -0.3, 1], n = [0, -1, 0], dur = 0.55, curl = 0.2, lift = 0, out = 0 } = {}) { const f = this.farmer; f.reach(s, () => ({ p: typeof at === 'function' ? at() : v3().copy(at), d: f.turned(...d), n: f.turned(...n) }), dur, { curl, lift, out }); }
  pinch(s, at, o = {}) { const f = this.farmer; const d = o.d || [0, -0.8, 0.6]; const n = o.n || [0, -0.6, -0.8]; const u = V(...d).normalize(); const w = V(...n); w.addScaledVector(u, -w.dot(u)).normalize(); const dd = [u.x, u.y, u.z]; const nn = [w.x, w.y, w.z]; this.point(s, () => v3().copy(typeof at === 'function' ? at() : at).addScaledVector(f.turned(...dd), PALM.along - PINCH.along).addScaledVector(f.turned(...nn), PALM.off - PINCH.off), { ...o, d: dd, n: nn }); } // fingertips to a small thing
  to(name, via = [], o = {}) { const [x, z, yaw] = AT[name]; return this.farmer.walk([...via, [x, z]], { yaw, ...o }); }
  *goto(name, o) { // the safe way round, from wherever he is
    const f = this.farmer; const zone = (x, z) => (z < 0.3 && x < -2.5 ? 'sacks' : Math.hypot(x, z) < 2.2 ? 'ring' : 'front'); const a = zone(f.pos.x, f.pos.z); const b = zone(AT[name][0], AT[name][1]); if (Math.hypot(f.pos.x - AT[name][0], f.pos.z - AT[name][1]) < 0.03) return void (yield* f.face_(AT[name][2]));
    let via = []; if (a === 'front' && b === 'sacks') via = LEFT_PATH; else if (a === 'sacks' && b === 'front') via = [...LEFT_PATH].reverse(); else if (a === 'front' && b === 'ring') via = [[-1.25, 2.35]]; else if (a === 'ring' && b === 'front') via = [[-1.35, 2.30]]; yield* this.to(name, via, o);
  }

  /* ---- the states ---- */
  enter(next) { if (next === this.state) return; if (!NEXT[this.state].includes(next)) this.faults.push(`${this.state} → ${next}`); this.log.push([+this.t.toFixed(2), next]); if (this.log.length > 400) this.log.shift(); this.state = next; }
  *does(state, job) { this.enter(state); yield* job; yield* this.ready(); }
  *ready() { const f = this.farmer; this.eyes = null; f.style(); if (this.basketAt !== null) { f.release('L'); f.release('R'); } yield* this.until(() => f.settled, 4, `didn’t come to rest after ${this.state}`); }
  *home() { yield* this.does('RETURNING_TO_IDLE', this.unwind()); this.enter('IDLE'); yield* this.farmer.wait(0.3); }
  *unwind() { const f = this.farmer; f.release('L'); f.release('R'); yield* f.wait(0.15); }

  /* What to do next follows from how things stand, never from a list. */
  *day() {
    while (true) {
      if (this.call) { yield* this.does('LOGIN_REMINDER', this.visit_()); yield* this.home(); continue; }
      if (this.vessel.fill > 0.52 && this.go) this.halt(); // give it time to come to a stop while he finishes something small
      if (!this.go && this.vessel.fill > 0.42 && (this.stopped || this.stopAt - this.angle < 0.7)) { yield* this.does('COLLECTING_OIL', this.emptyPot()); yield* this.does('PRESSING', this.sendOff()); yield* this.does('EXTRACTING_OIL', this.watchOil()); yield* this.home(); continue; }
      if (this.seeds.charge < 0.50 && this.go) { yield* this.does('PREPARING_SEEDS', this.fetchSeeds()); yield* this.does('LOADING_PRESS', this.feedPress()); yield* this.does('PRESSING', this.sendOff()); yield* this.does('EXTRACTING_OIL', this.watchOil()); yield* this.home(); continue; }
      const a = this.active; const free = this.row.indexOf(null); const job = !a ? (this.bottles.some((b) => b.where === 'crate') ? this.newBottle() : this.packBottle()) : a.b.fill < 1 ? this.fillBottle() : free >= 0 ? this.finishBottle(free) : this.packBottle(); yield* this.does('HANDLING_BOTTLE', job); yield* this.home();
    }
  }

  /* PREPARING_SEEDS: groundnuts from the sack into the basket, which waits on a stool */
  *lift(where) { const f = this.farmer; this.eyes = () => this.basket.p; yield* this.grab(this.basket, ['L', 'R'], { r: 0.226, h: 0.135, up: 0.30, curl: 0.02 }, 0.75, `basket on the ${where} stool`); this.basket.move(this.carry(0.92, 0.42), 0.95, 0.03); yield* this.settled(this.basket, 'basket'); this.eyes = null; this.basketAt = null; }
  *setDown(where) { const p = BASKET_AT[where]; this.eyes = () => this.basket.p; this.basket.move(() => ({ p, yaw: this.farmer.yaw }), 0.95, 0.03); yield* this.settled(this.basket, 'basket'); yield* this.letGo(this.basket, ['L', 'R'], { stay: p }); this.basketAt = where; yield* this.farmer.wait(0.3); this.eyes = null; }
  *fetchSeeds() {
    const f = this.farmer; if (this.basketAt === 'bench') { yield* this.goto('stool'); yield* this.lift('bench'); yield* this.goto('sacks', { speed: 0.88 }); yield* this.setDown('sacks'); } else yield* this.goto('sacks');
    const over = () => v3(this.basket.p.x - 0.02, this.basket.p.y + 0.30, this.basket.p.z);
    for (let i = 0; i < 3; i++) {
      this.eyes = SACK; this.point('L', SACK, { d: [0.15, -0.85, 0.55], n: [0, -0.55, -0.85], curl: 0.1, dur: 0.62, lift: 0.10 }); yield* this.touch(['L'], 'sack'); f.hand.L.curlTo = 0.9; yield* f.wait(0.2); this.fistOf = 'L'; this.eyes = () => this.basket.p; this.point('L', over, { d: [-0.35, -0.35, 0.85], n: [0, -1, 0], curl: 0.9, dur: 0.62, lift: 0.10 }); yield* this.touch(['L'], 'top of the basket');
      f.hand.L.curlTo = 0.05; this.fistOf = null; for (let k = 0; k < 4; k++) { this.spill(f.grasp('L', 0.10, 0.05), 5); yield* f.wait(0.05); } this.basketFill = Math.min(1, this.basketFill + 0.34); if (i === 1) this.halt(); yield* f.wait(0.10);
    } f.release('L'); yield* f.wait(0.25); yield* this.lift('sacks');
  }
  spill(p, n) { const s = this.seeds; s.toss(p, v3(0, -0.4, 0), n, 0.05); for (let i = 1; i <= n; i++) s.drops[(s.cursor - i + s.N) % s.N].life = 0.26; }

  /* LOADING_PRESS: the basket on his hip, handfuls first, then the rest from the basket itself */
  *waitClear() { this.eyes = () => v3().copy(this.bullock.group.position).setY(1.2); yield* this.until(() => this.stopped, 40, 'the bullock never stopped'); this.eyes = null; }
  *feedPress({ handfuls = 3, brisk = false } = {}) {
    const f = this.farmer; const R = this.basket; if (this.farmer.pos.z < 0.3 && this.farmer.pos.x < -2.5) { yield* f.walk([[-3.66, -0.60], [-3.62, 0.70], [-3.10, 1.72], [-2.78, 1.84]], { yaw: 1.95, speed: 0.85 }); } if (brisk) yield* f.walk([[-2.55, 1.66], AT.pour.slice(0, 2)], { yaw: AT.pour[2], speed: 0.95 }); yield* this.waitClear(); if (!brisk) yield* this.to('pour', [], { speed: 0.85 });
    const hip = () => ({ p: f.local(0.30, 0.985, 0.25), yaw: f.yaw }); const under = () => ({ p: v3().copy(R.p).add(f.turned(0.01, -0.004, 0.02)), d: f.turned(-0.25, -0.05, 1), n: v3(0, 1, 0) }); const under2 = (lead) => { const g = under(); if (lead) g.p.copy(R.ahead.p).add(f.turned(0.01, -0.004, 0.02)); return g; };
    this.eyes = () => R.p; R.held = ['R']; f.reach('L', under2, 0.5, { curl: 0, out: 0.05 }); R.move(hip, 0.7); yield* this.touch(['L'], 'underside of the basket'); R.held = ['L']; f.hand.R.curlTo = 0; const mouth = V(-0.02, 0, 0); const drop = () => f.local(-0.06, 1.41, 0.60);
    for (let i = 0; i < handfuls; i++) {
      this.eyes = () => R.p; this.point('R', () => v3().copy(R.p).add(f.turned(-0.02, 0.185, 0.0)), { d: [0.45, -0.75, 0.45], n: [0.2, -0.6, -0.75], curl: 0.1, dur: brisk ? 0.42 : 0.52, lift: 0.05 }); yield* this.touch(['R'], 'seeds in the basket'); f.hand.R.curlTo = 0.9; yield* f.wait(0.15); this.fistOf = 'R'; this.basketFill = Math.max(0.12, this.basketFill - 0.13); this.eyes = V(-0.12, 1.05, 0.12);
      this.point('R', drop, { d: [0.2, -0.25, 1], n: [0.1, -1, 0.1], curl: 0.9, dur: brisk ? 0.48 : 0.6, lift: 0.08 }); yield* this.touch(['R'], 'mouth of the press'); this.fistOf = null; f.hand.R.curlTo = 0; for (let k = 0; k < 7; k++) { this.seeds.toss(f.grasp('R', 0.11, 0.05), f.turned(0, -0.25, 0.40), 4, 0.05); yield* f.wait(0.045); }
    }
    this.eyes = V(-0.10, 1.05, 0.10); this.hold('R', R, { r: 0.232, h: 0.140, up: 0.15, curl: 0.02 }, 0.55); yield* this.touch(['R'], 'side of the basket'); R.held = ['L', 'R']; R.move(() => ({ p: f.local(0, 1.245, 0.40), yaw: f.yaw }), 0.75, 0.05); yield* f.wait(0.45); R.held = ['R']; this.hold('L', R, { r: 0.232, h: 0.140, up: 0.15, curl: 0.02 }, 0.5); yield* this.touch(['L'], 'other side of the basket'); R.held = ['L', 'R']; yield* this.settled(R, 'basket');
    const tilt = { v: 0 }; R.move(() => ({ p: f.local(0, 1.245 + 0.15 * Math.sin(tilt.v), 0.55 - 0.15 * Math.cos(tilt.v)), pitch: tilt.v, yaw: f.yaw }), 0.01); while (tilt.v < 0.78) { tilt.v = Math.min(0.78, tilt.v + (yield) * (brisk ? 1.7 : 1.1)); if (tilt.v > 0.45 && Math.random() < 0.4) this.pourSeeds(3); } while (this.basketFill > 0.01) { const dt = yield; this.basketFill = Math.max(0, this.basketFill - dt * (brisk ? 0.95 : 0.45)); if (Math.random() < dt * 42) this.pourSeeds(4); }
    yield* f.wait(0.2); while (tilt.v > 0) { tilt.v = Math.max(0, tilt.v - (yield) * (brisk ? 2.2 : 1.4)); } R.move(this.carry(1.06, 0.42), 0.55); yield* this.settled(R, 'basket');
    if (!brisk) { // pushes the kernels in under the pestle
      R.held = ['R']; f.reach('L', under2, 0.5, { curl: 0, out: 0.05 }); yield* this.touch(['L'], 'underside of the basket'); R.held = ['L']; R.move(hip, 0.6); this.eyes = V(-0.08, 1.0, 0.08); this.point('R', () => f.local(-0.20, 1.215, 0.50), { d: [0.2, -0.45, 1], n: [0, -1, 0.1], curl: 0.05, dur: 0.6 }); yield* this.touch(['R'], 'seeds in the press'); this.point('R', () => f.local(0.0, 1.205, 0.58), { d: [0.45, -0.40, 1], n: [0.2, -1, 0.2], curl: 0.1, dur: 0.6 }); yield* this.touch(['R'], 'seeds in the press'); yield* this.settled(R, 'basket'); this.hold('R', R, { r: 0.226, h: 0.135, up: 0.25, curl: 0.02 }, 0.6); yield* this.touch(['R'], 'side of the basket'); R.held = ['L', 'R']; R.move(this.carry(0.96, 0.40), 0.6); yield* f.wait(0.35); R.held = ['R']; this.hold('L', R, { r: 0.226, h: 0.135, up: 0.30, curl: 0.02 }, 0.5); yield* this.touch(['L'], 'other side of the basket'); R.held = ['L', 'R']; R.move(this.carry(0.92, 0.42), 0.4); yield* this.settled(R, 'basket');
    } else { R.move(this.carry(0.92, 0.42), 0.4); yield* this.regrip2({ r: 0.226, h: 0.135, up: 0.30 }, 0.4); yield* this.settled(R, 'basket'); }
  }
  pourSeeds(n) { const o = this.basket.obj; const lip = v3((Math.random() - 0.5) * 0.18, 0.20, 0.235).applyQuaternion(o.quaternion).add(o.position); this.seeds.toss(lip, this.farmer.turned(0, -0.3, 0.35), n, 0.04); }

  /* PRESSING: he steps clear, sends the bullock on its way, and puts the basket down if he has it */
  *sendOff({ brisk = false } = {}) {
    const f = this.farmer; const R = this.basket; const has = this.basketAt === null; const cow = () => v3().copy(this.bullock.group.position).setY(1.3);
    if (brisk) { this.eyes = cow; this.start(); yield* f.wait(0.35); this.eyes = null; } else {
      yield* f.walk([[-1.35, 1.95], [-1.95, 2.55]], { yaw: 2.45, speed: 0.88 }); this.eyes = cow; if (has) R.held = ['L']; this.point('R', () => f.local(-0.30, 1.50 + 0.025 * Math.sin(this.t * 8), 0.32), { d: [0, 1, 0.35], n: [0, -0.2, 1], curl: 0.05, dur: 0.6, out: 0.04 }); yield* f.wait(0.75); this.start(); yield* f.wait(0.5); this.eyes = null; if (has) { this.hold('R', R, { r: 0.226, h: 0.135, up: 0.30, curl: 0.02 }, 0.65); yield* this.touch(['R'], 'basket'); R.held = ['L', 'R']; } else f.release('R');
    } if (has) { yield* this.goto('stool', { speed: brisk ? 1.12 : 0.9 }); yield* this.setDown('bench'); }
  }
  /* EXTRACTING_OIL: he waits to see it run */
  *watchOil() { const f = this.farmer; yield* this.goto('watch'); this.eyes = () => v3().copy(this.oil.top); f.want.bend = 0.14; yield* this.until(() => this.oil.stream.landed, 14, 'no oil came'); yield* f.wait(1.8); }

  /* COLLECTING_OIL: checks the pot, lifts it in both hands, empties it into the settling drum, puts it back */
  *emptyPot() {
    const f = this.farmer; const P = this.pot; if (!this.stopped) { yield* f.walk([[-1.35, 2.86]], { yaw: 2.3 }); yield* this.waitClear(); } yield* this.goto('pot'); this.eyes = () => P.p; f.style({ bend: 0.55, drop: 0.10 }); yield* f.wait(0.9); // a look inside first
    const low = { r: 0.146, h: 0.150, up: 0.10, a: 0.10, curl: 0.03, out: 0.06 }; yield* this.grab(P, ['L', 'R'], low, 0.85, 'pot'); this.potUnder = false; f.style(); P.move(this.carry(0.90, 0.35), 1.55); yield* this.regrip2({ r: 0.149, h: 0.105, up: 0.42, a: 0.05 }, 1.2); yield* this.settled(P, 'pot'); this.eyes = null; yield* this.goto('drum', { speed: 0.72 });
    this.eyes = DRUM; const pv = { y: 1.075, z: 0.27, v: 0 }; P.move(() => ({ p: f.local(0, pv.y + 0.03 * Math.sin(pv.v), pv.z), yaw: f.yaw, pitch: pv.v }), 0.95); yield* this.regrip2({ r: 0.149, h: 0.118, up: 0.18, a: -0.15 }, 0.5); yield* this.settled(P, 'pot'); while (pv.v < 1.22) { pv.v = Math.min(1.22, pv.v + (yield) * 1.05); if (pv.v > 1.08) this.tip = 1; }
    const full = this.vessel.fill; let k = 0; while (k < 1) { k = Math.min(1, k + (yield) / 3.4); pv.v = lerp(1.22, 1.92, smooth(k)); this.vessel.fill = full * (1 - k); this.tip = k < 0.88 ? 1 - 0.5 * k : 0; } this.tip = 0; yield* f.wait(0.5); while (pv.v > 0) pv.v = Math.max(0, pv.v - (yield) * 1.7); P.move(this.carry(0.90, 0.35), 0.8); yield* this.settled(P, 'pot'); this.eyes = null;
    yield* this.goto('pot', { speed: 0.85 }); const h = this.vessel.home; this.eyes = h; P.move(() => ({ p: h, yaw: f.yaw }), 1.65); yield* this.regrip2({ r: 0.146, h: 0.150, up: 0.10, a: 0.10 }, 1.3); yield* this.settled(P, 'pot'); this.potUnder = true; yield* this.letGo(P, ['L', 'R'], { stay: h, dur: 0.85 }); yield* f.wait(0.2);
  }
  *regrip2(to, dur) { const a = this.regrip('L', to, dur); const b = this.regrip('R', to, dur); a.next(); b.next(); for (;;) { const dt = yield; const x = a.next(dt); const y = b.next(dt); if (x.done && y.done) return; } }

  /* HANDLING_BOTTLE: four small jobs, each ending with empty hands */
  *fillBottle() {
    const f = this.farmer; const a = this.active; yield* this.goto('station'); this.eyes = HANDLE; const on = { d: [0.10, -0.80, 0.60], n: [0, -0.6, -0.8], curl: 0.22 }; this.pinch('R', HANDLE, { ...on, dur: 0.65, lift: 0.04 }); this.point('L', V(-1.13, BENCH + 0.004, 3.33), { d: [0.25, -0.12, 1], n: [0, -1, 0], curl: 0, dur: 0.8 }); yield* this.touch(['R'], 'tap'); f.hand.R.curlTo = PINCH.curl; yield* f.wait(0.15);
    this.pinch('R', v3(HANDLE.x + 0.010, HANDLE.y, HANDLE.z + 0.012).clone(), { ...on, d: [0.55, -0.75, 0.45], curl: PINCH.curl, dur: 0.35 }); this.tap = 1; yield* f.wait(0.4); this.eyes = () => v3(TAP.x, BENCH + a.b.y, TAP.z); while (a.b.fill < 0.985) yield; this.pinch('R', HANDLE, { ...on, curl: PINCH.curl, dur: 0.3 }); yield* f.wait(0.18); this.tap = 0; yield* this.until(() => !this.tapFlow.on, 3, 'the tap kept running'); a.b.set(1); f.hand.R.curlTo = 0.1; yield* f.wait(0.12);
  }
  *finishBottle(slot) { // out from under the tap, cap on, up to the light, then into the row
    const f = this.farmer; const P = this.active; const b = P.b; yield* this.goto('station'); this.eyes = () => v3().copy(P.p).setY(P.p.y + 0.2); const side = { r: 0.0385, h: 0.208, up: 0, open: 0.08, taper: 0.42, thumb: 0.75 }; yield* this.grab(P, ['R'], side, 0.7, 'bottle'); P.move(() => ({ p: WORK }), 0.6, 0.012); yield* this.settled(P, 'bottle');
    this.eyes = CAPS; const tipd = { d: [-0.25, -0.85, 0.45], n: [-0.25, -0.45, -0.85] }; this.pinch('L', CAPS, { ...tipd, curl: 0.25, dur: 0.7, lift: 0.10 }); yield* this.touch(['L'], 'caps'); f.hand.L.curlTo = PINCH.curl; yield* f.wait(0.18); this.capOf = 'L'; const neck = V(WORK.x, BENCH + 0.285, WORK.z); this.eyes = neck; const above = V(neck.x, neck.y + 0.07, neck.z); this.pinch('L', above, { ...tipd, curl: PINCH.curl, dur: 0.75, lift: 0.10 }); yield* this.touch(['L'], 'top of the bottle'); this.pinch('L', neck, { ...tipd, curl: PINCH.curl, dur: 0.3 }); yield* this.touch(['L'], 'neck of the bottle'); this.capOf = null; b.cap.visible = true;
    for (let i = 0; i < 2; i++) { this.pinch('L', neck, { d: [-0.62, -0.72, 0.30], n: [0, -0.4, -0.9], curl: PINCH.curl, dur: 0.26 }); yield* f.wait(0.28); this.pinch('L', neck, { ...tipd, curl: PINCH.curl, dur: 0.24 }); yield* f.wait(0.26); } f.hand.L.curlTo = 0.1; yield* f.wait(0.1); this.pinch('L', above, { ...tipd, curl: 0.1, dur: 0.3 }); yield* f.wait(0.3); f.release('L', 0.85); P.where = 'hand';
    this.eyes = () => v3().copy(P.p).setY(P.p.y + 0.14); P.move(() => ({ p: f.local(-0.05, 1.12, 0.46), yaw: f.yaw }), 1.0); yield* this.settled(P, 'bottle'); yield* f.wait(0.9); const at = ROW[slot]; this.eyes = at; P.move(() => ({ p: v3(at.x, at.y + 0.33, at.z - 0.02), yaw: P.turn }), 0.7); yield* this.settled(P, 'bottle'); P.move(() => ({ p: at, yaw: P.turn }), 0.6); yield* this.settled(P, 'bottle'); P.where = 'row'; this.row[slot] = P; yield* this.regripUp(P, at);
  }
  *regripUp(P, at) { const f = this.farmer; const { yaw } = P; yield* this.letGo(P, ['R'], { stay: at, dur: 0.8 }); P.to = () => ({ p: at, yaw }); f.hand.R.lift = 0.12; yield* f.wait(0.3); }
  *packBottle() { // the one that has stood longest goes into the crate
    const f = this.farmer; const i = this.row.reduce((m, b, k) => (b && (m < 0 || (b.since || 0) < (this.row[m].since || 0)) ? k : m), -1); const P = this.row[i]; yield* this.goto('row'); this.eyes = () => v3().copy(P.p).setY(P.p.y + 0.2); yield* this.grab(P, ['R'], { r: 0.0385, h: 0.208, taper: 0.42, thumb: 0.75, open: 0.08, lift: 0.10 }, 0.75, 'bottle'); this.row[i] = null; P.where = 'hand'; P.move(() => ({ p: f.local(-0.06, 1.0, 0.42), yaw: f.yaw }), 0.85, 0.03); yield* this.settled(P, 'bottle'); this.eyes = CRATE; yield* this.goto('crate');
    P.move(() => ({ p: v3(CRATE.x, RIM + 0.10, CRATE.z), yaw: 0 }), 0.9); yield* this.regrip('R', { h: 0.240, r: 0.030, dip: 0.95 }, 0.9); yield* this.settled(P, 'bottle'); this.eyes = CRATE; P.move(() => ({ p: CRATE }), 0.9); yield* this.regrip('R', { dip: 1.25 }, 0.7); yield* this.settled(P, 'bottle'); P.held.length = 0; P.stay(CRATE); f.hand.R.curlTo = 0; yield* f.wait(0.15); this.point('R', v3(CRATE.x - 0.06, RIM + 0.16, CRATE.z).clone(), { d: [0, -0.9, 0.45], n: [1, 0, 0], curl: 0.1, dur: 0.5 }); yield* f.wait(0.45); P.where = 'crate'; f.release('R', 0.75);
  }
  *newBottle() { // an empty one, out of the same crate
    const f = this.farmer; const P = this.bottles.find((b) => b.where === 'crate'); P.b.set(0); P.b.cap.visible = false; P.since = this.t; P.stay(CRATE); yield* this.goto('crate'); this.eyes = CRATE; this.point('R', v3(CRATE.x - 0.05, RIM + 0.16, CRATE.z).clone(), { d: [0, -0.9, 0.45], n: [1, 0, 0], curl: 0.1, dur: 0.7, lift: 0.05 }); yield* this.touch(['R'], 'crate'); yield* this.grab(P, ['R'], { r: 0.030, h: 0.240, dip: 1.25, taper: 0.42, thumb: 0.75, open: 0.08, out: 0.02 }, 0.5, 'empty bottle'); P.where = 'hand'; P.move(() => ({ p: v3(CRATE.x, RIM + 0.10, CRATE.z) }), 0.8); yield* this.settled(P, 'bottle');
    P.move(() => ({ p: f.local(-0.10, 0.98, 0.38), yaw: f.yaw }), 0.85); yield* this.regrip('R', { r: 0.0385, h: 0.208, dip: 0 }, 0.8); yield* this.settled(P, 'bottle'); this.eyes = null; yield* this.goto('station'); this.eyes = TAP; P.move(() => ({ p: v3(TAP.x, BENCH + 0.012, TAP.z + 0.13) }), 0.8); yield* this.settled(P, 'bottle'); P.move(() => ({ p: v3(TAP.x, BENCH, TAP.z) }), 0.5); yield* this.settled(P, 'bottle'); P.where = 'tap'; yield* this.letGo(P, ['R'], { stay: v3(TAP.x, BENCH, TAP.z), dur: 0.7 });
  }

  /* LOGIN_REMINDER: a visit to whoever is taking their time at the sign-in card */
  *visit_() {
    const c = this.call; this.call = null; this.visiting = true; const f = this.farmer; f.release('L'); f.release('R'); this.eyes = c.card; yield* f.wait(0.85); this.eyes = c.eye; f.mood = 0.6; yield* f.wait(0.75); this.eyes = null; const home = [f.pos.x, f.pos.z, f.yaw];
    const rt = f.pos.z < 0.3 ? [...LEFT_PATH].reverse() : []; yield* f.walk([...rt, [-0.9, 2.97], [c.x - 0.7, lerp(2.97, c.z, 0.7)], [c.x, c.z]], { yaw: Math.atan2(c.eye.x - c.x, c.eye.z - c.z) + 0.16, speed: 0.95 });
    if (!c.cancelled) {
      this.eyes = c.eye; f.mood = 1; this.say = c.text; f.talk = 1.5; f.style({ side: -0.05, twist: 0.12 }); const w = () => Math.sin(this.t * 4.4); this.point('L', () => f.local(0.46, 1.17 + 0.014 * w(), 0.32), { d: [1, 0.12 + 0.04 * w(), 0.35], n: [-0.1, 1, 0.45], curl: 0.05, dur: 0.7 }); for (let s = 1.6; s > 0 && !c.cancelled;) s -= yield; if (!c.cancelled) { this.eyes = c.card; for (let s = 1.0; s > 0 && !c.cancelled;) s -= yield; this.eyes = c.eye; } for (let s = 2.2; s > 0 && !c.cancelled;) s -= yield;
      f.release('L', 0.8); f.style(); yield* f.wait(0.5); this.say = null; yield* f.wait(0.3);
    } this.eyes = null; f.mood = 0.12; this.visiting = false; yield* f.walk([[c.x - 0.7, lerp(2.97, c.z, 0.7)], [-0.9, 2.97], home[1] > 0.3 && Math.hypot(home[0], home[1]) > 2.6 ? [home[0], Math.min(home[1], 3.02)] : AT.station.slice(0, 2)], { yaw: 0 });
  }
  visit(c) { if (this.visiting || this.call) return false; this.call = c; return true; }

  /* ---- the opening ---- */
  *opening() { // he is already on his way with a full basket when the picture opens
    this.state = 'PREPARING_SEEDS'; this.enter('LOADING_PRESS'); yield* this.feedPress({ handfuls: 1, brisk: true }); yield* this.ready(); yield* this.does('PRESSING', this.sendOff({ brisk: true })); this.enter('EXTRACTING_OIL'); yield* this.home(); yield* this.day();
  }
  place(i, where, at, fill) { const P = this.bottles[i]; P.where = where; P.b.set(fill); P.b.cap.visible = where === 'row'; P.stay(at); P.since = i - 10; if (where === 'row') { const yaw = P.turn; P.to = () => ({ p: at, yaw }); } return P; }
  begin(opening) {
    const f = this.farmer; this.row = [this.place(0, 'row', ROW[0], 1), this.place(1, 'row', ROW[1], 1), null]; this.place(2, 'tap', V(TAP.x, BENCH, TAP.z), opening ? 0 : 0.22); this.place(3, 'crate', CRATE, 0); if (opening) {
      this.basketFill = 0.95; this.vessel.fill = 0.16; this.seeds.charge = this.seeds.shown = 0.42; f.put(-3.20, 1.02, 0.95); this.basketAt = null; const c = this.carry(0.92, 0.42); this.basket.p.copy(c().p); this.basket.to = c; for (const s of ['L', 'R']) { this.hold(s, this.basket, { r: 0.226, h: 0.135, up: 0.30, curl: 0.02 }, 0.01); f.hand[s].t = 1; } this.basket.held = ['L', 'R']; this.angle = BullockCharacter.standAt(1.55) - 1.10; this.spin = PACE; this.halt(); this.script = this.opening();
    } else { this.vessel.fill = 0.24; this.seeds.charge = this.seeds.shown = 0.72; this.angle = 3.6; this.spin = PACE; this.oil.rate = 1; f.put(AT.station[0], AT.station[1], 0); this.script = this.day(); } this.script.next(0);
  }
}
