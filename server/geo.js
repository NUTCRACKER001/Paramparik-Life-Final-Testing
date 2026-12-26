'use strict';
/* Shapes on a map, as lists of [lng, lat]. Pure functions, so every rule here can be tested on its own. Distances are small (a city), so flat geometry is exact enough. */
const EPS = 1e-12; const MAX_POINTS = 400;
const km = (a, b) => { const r = Math.PI / 180; const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2; return 12742 * Math.asin(Math.min(1, Math.sqrt(h))); };
const validPoint = (p) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0);
const box = (ps) => ({ min_lat: Math.min(...ps.map((p) => p[1])), max_lat: Math.max(...ps.map((p) => p[1])), min_lng: Math.min(...ps.map((p) => p[0])), max_lng: Math.max(...ps.map((p) => p[0])) });
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); const between = (a, b, p) => Math.min(a[0], b[0]) - EPS <= p[0] && p[0] <= Math.max(a[0], b[0]) + EPS && Math.min(a[1], b[1]) - EPS <= p[1] && p[1] <= Math.max(a[1], b[1]) + EPS;
const onEdge = (a, b, p) => Math.abs(cross(a, b, p)) < EPS && between(a, b, p);
function inside(ps, lat, lng) { // on the line counts as inside, so two zones that share a border leave no gap
  const p = [lng, lat]; let hit = false; for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) { if (onEdge(ps[i], ps[j], p)) return true; if (ps[i][1] > lat !== ps[j][1] > lat && lng < ((ps[j][0] - ps[i][0]) * (lat - ps[i][1])) / (ps[j][1] - ps[i][1]) + ps[i][0]) hit = !hit; } return hit;
}
const crosses = (a, b, c, d) => { const s = (x) => (Math.abs(x) < EPS ? 0 : Math.sign(x)); return s(cross(a, b, c)) * s(cross(a, b, d)) < 0 && s(cross(c, d, a)) * s(cross(c, d, b)) < 0; }; // a real crossing; touching doesn't count
const areaKm2 = (ps) => { let s = 0; for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) s += ps[j][0] * ps[i][1] - ps[i][0] * ps[j][1]; return Math.abs(s / 2) * 111.32 * 110.57 * Math.cos((ps.reduce((t, p) => t + p[1], 0) / ps.length) * (Math.PI / 180)); };
function clean(points) { // returns the shape, or throws a sentence a person can act on
  if (!Array.isArray(points)) throw new Error('This shape has no points.'); let ps = points.map((p) => [Math.round(Number(p[0]) * 1e6) / 1e6, Math.round(Number(p[1]) * 1e6) / 1e6]); if (ps.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90)) throw new Error('A point of this shape isn’t a real position.');
  ps = ps.filter((p, i) => i === 0 || p[0] !== ps[i - 1][0] || p[1] !== ps[i - 1][1]); if (ps.length > 1 && ps[0][0] === ps[ps.length - 1][0] && ps[0][1] === ps[ps.length - 1][1]) ps.pop(); if (ps.length < 3) throw new Error('A shape needs at least three points.'); if (ps.length > MAX_POINTS) throw new Error(`A shape can have at most ${MAX_POINTS} points.`);
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) if (crosses(ps[i], ps[(i + 1) % ps.length], ps[j], ps[(j + 1) % ps.length])) throw new Error('The line of this shape crosses itself. Move a point so that it doesn’t.'); const a = areaKm2(ps); if (a < 0.0005) throw new Error('This shape is too small.'); if (a > 40000) throw new Error('This shape is far too large for a delivery area.'); return ps;
}
function overlap(a, b) { // do two shapes share any ground? Only touching along a border isn't an overlap
  const x = box(a); const y = box(b); if (x.max_lat <= y.min_lat || y.max_lat <= x.min_lat || x.max_lng <= y.min_lng || y.max_lng <= x.min_lng) return false; for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) if (crosses(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
  const strict = (ps, p) => inside(ps, p[1], p[0]) && !ps.some((q, i) => onEdge(q, ps[(i + 1) % ps.length], p)); const probe = (ps) => { const out = [...ps]; for (let i = 0; i < ps.length; i++) { const n = ps[(i + 1) % ps.length]; out.push([(ps[i][0] + n[0]) / 2, (ps[i][1] + n[1]) / 2]); } const m = middle(ps); if (m) out.push(m); return out; }; return probe(a).some((p) => strict(b, p)) || probe(b).some((p) => strict(a, p));
}
function middle(ps) { // some point certainly inside
  for (let i = 0; i < ps.length; i++) { const a = ps[(i + ps.length - 1) % ps.length]; const b = ps[i]; const c = ps[(i + 1) % ps.length]; const m = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]; if (Math.abs(cross(a, b, c)) > EPS && inside(ps, m[1], m[0])) return m; } return null;
}
const circle = (lat, lng, r, n = 48) => Array.from({ length: n }, (_, i) => { const t = (i / n) * 2 * Math.PI; return [lng + (r / (111.32 * Math.cos((lat * Math.PI) / 180))) * Math.cos(t), lat + (r / 110.57) * Math.sin(t)]; });
module.exports = { km, validPoint, box, inside, clean, overlap, middle, circle, areaKm2, MAX_POINTS };
