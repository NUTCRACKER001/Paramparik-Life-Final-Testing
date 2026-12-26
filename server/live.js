'use strict';
/* What the outside world says: weather, traffic and road distances. Only real answers from the service chosen in the server's settings; nothing is ever made up.
 *
 *   - Without a service there is no reading, and nothing that depends on one switches itself on.
 *   - When a service fails, the last real answer stays, with its own time. It is "stale" once older than FRESH (see pricing.js for what that means).
 *   - Answers are shared: weather per ~5 km, traffic per ~1 km, a road distance per pair of places for 30 days. The database decides who asks, so many
 *     customers at once still make one question.
 */
const D = require('./pg'); const G = require('./geo'); const config = require('./config');
const MIN = 60000; const FRESH = 45 * MIN; const EVERY = { weather: 12 * MIN, traffic: 8 * MIN }; const RETRY = 2 * MIN; const GRID = { weather: 0.05, traffic: 0.01 }; const ROUTE_DAYS = 30; const TIMEOUT = 4000;
const WEATHER = ['Dry', 'Light rain', 'Moderate rain', 'Heavy rain', 'Thunderstorm', 'Severe weather']; const TRAFFIC = ['Moving freely', 'A little slow', 'Slow', 'Very slow', 'At a standstill'];
const today = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

/* ---------- turning an answer into a level ---------- */
// Rain in mm per hour. Severe: hail, a violent storm, rain over 50 mm/h, or gusts of 75 km/h and more.
function weatherLevel({ rain = 0, storm = false, hail = false, violent = false, gust = 0 }) { if (hail || violent || rain >= 50 || gust >= 75) return 5; if (storm) return 4; return rain >= 7.6 ? 3 : rain >= 2.5 ? 2 : rain >= 0.1 ? 1 : 0; }
const trafficLevel = (slow, closed) => (closed || slow >= 0.7 ? 4 : slow >= 0.5 ? 3 : slow >= 0.3 ? 2 : slow >= 0.15 ? 1 : 0);
const n = (v) => { if (v == null || v === '' || !Number.isFinite(Number(v))) throw new Error('the answer was incomplete'); return Number(v); };

/* ---------- the services ---------- */
async function get(url, name) { let r; try { r = await fetch(url, { headers: { 'User-Agent': 'shop-delivery-portal/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT) }); } catch (e) { throw new Error(e.name === 'TimeoutError' ? `${name} took too long to answer` : `${name} can’t be reached`); } if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? `${name} refused the key` : r.status === 429 ? `${name} says too many questions were asked` : `${name} answered with error ${r.status}`); try { return await r.json(); } catch (e) { throw new Error(`${name} gave an answer that can’t be read`); } }
const ASK = {
  weather: {
    'open-meteo': async (p, c) => { // rain over the last 15 minutes, turned into an hourly rate
      const u = new URL(c.url || (c.key ? 'https://customer-api.open-meteo.com/v1/forecast' : 'https://api.open-meteo.com/v1/forecast')); u.search = new URLSearchParams({ latitude: p.lat, longitude: p.lng, current: 'temperature_2m,precipitation,weather_code,wind_speed_10m,wind_gusts_10m', timeformat: 'unixtime', timezone: 'GMT', ...(c.key ? { apikey: c.key } : {}) });
      const x = (await get(u, 'Open-Meteo')).current || {}; const code = n(x.weather_code); const rain = n(x.precipitation) * (3600 / (Number(x.interval) || 3600)); const gust = Number(x.wind_gusts_10m) || 0; return { at: n(x.time) * 1000, level: weatherLevel({ rain, storm: code === 95, hail: code === 96 || code === 99, gust }), data: { rain: Math.round(rain * 10) / 10, temp: n(x.temperature_2m), wind: Number(x.wind_speed_10m) || 0, gust } }; },
    openweather: async (p, c) => { const u = new URL(c.url || 'https://api.openweathermap.org/data/2.5/weather'); u.search = new URLSearchParams({ lat: p.lat, lon: p.lng, units: 'metric', appid: c.key }); const x = await get(u, 'OpenWeather'); const w = (x.weather || [])[0] || {}; const id = n(w.id); const kind = Math.floor(id / 100); let rain = Number((x.rain || {})['1h']) || 0;
      if (!rain && (kind === 5 || kind === 3)) rain = kind === 3 || id === 500 || id === 520 ? 0.5 : id === 501 || id === 521 ? 3 : 8; /* it says rain without an amount: use the words it chose */ const gust = Math.round((Number((x.wind || {}).gust) || 0) * 3.6); return { at: n(x.dt) * 1000, level: weatherLevel({ rain, storm: kind === 2, violent: id === 781 || id === 771, gust }), data: { rain: Math.round(rain * 10) / 10, temp: n((x.main || {}).temp), wind: Math.round((Number((x.wind || {}).speed) || 0) * 3.6), gust } }; }
  },
  traffic: {
    tomtom: async (p, c) => { const u = new URL(c.url || 'https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/12/json'); u.search = new URLSearchParams({ point: `${p.lat},${p.lng}`, unit: 'KMPH', key: c.key }); const x = (await get(u, 'TomTom')).flowSegmentData || {}; const free = n(x.freeFlowSpeed); const cur = n(x.currentSpeed); if (Number(x.confidence) < 0.5) throw new Error('TomTom isn’t sure about this road now'); const slow = free > 0 ? Math.max(0, 1 - cur / free) : 0; return { at: Date.now(), level: trafficLevel(slow, x.roadClosure === true), data: { speed: cur, usual: free, slower: Math.round(slow * 100), closed: x.roadClosure === true } }; }
  },
  routing: {
    osrm: async (a, b, c) => { const x = await get(`${c.url || 'https://router.project-osrm.org'}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=false`, 'The road service'); const r = (x.routes || [])[0]; if (x.code !== 'Ok' || !r) throw new Error('No road was found to this place'); return { km: n(r.distance) / 1000, minutes: n(r.duration) / 60 }; },
    tomtom: async (a, b, c) => { const u = new URL(`${c.url || 'https://api.tomtom.com'}/routing/1/calculateRoute/${a.lat},${a.lng}:${b.lat},${b.lng}/json`); u.search = new URLSearchParams({ key: c.key, traffic: 'false' }); const s = (((await get(u, 'TomTom')).routes || [])[0] || {}).summary; if (!s) throw new Error('No road was found to this place'); return { km: n(s.lengthInMeters) / 1000, minutes: n(s.travelTimeInSeconds) / 60 }; }
  }
};
// What is set up on the server: { on, name, problem }. Never the key.
function service(kind) { const c = config.live()[kind]; const f = ASK[kind][c.provider]; if (!c.provider) return { on: false, name: '', problem: 'No service is connected.' }; if (!f) return { on: false, name: c.provider, problem: `“${c.provider}” isn’t a service this portal knows.` }; if (c.needsKey && !c.key) return { on: false, name: c.provider, problem: 'Its key is missing.' }; return { on: true, name: c.provider, problem: '', ask: (...a) => f(...a, c), limit: c.limit }; }
// Counts today's questions and stops at the daily limit, so a mistake or an attack can't run up a bill.
async function spend(kind, limit) { const r = await D.one('INSERT INTO portal.delivery_feeds(kind, day, calls) VALUES(?,?,1) ON CONFLICT (kind) DO UPDATE SET calls=CASE WHEN portal.delivery_feeds.day=EXCLUDED.day THEN portal.delivery_feeds.calls+1 ELSE 1 END, day=EXCLUDED.day RETURNING calls', [kind, today()]); if (r.calls > limit) throw new Error(`Today’s limit of ${limit} questions is used up`); }
const worked = (kind) => D.run("UPDATE portal.delivery_feeds SET ok_at=?, error='' WHERE kind=?", [Date.now(), kind]); const failed = (kind, e) => D.run('UPDATE portal.delivery_feeds SET failed_at=?, error=? WHERE kind=?', [Date.now(), config.redact(e.message).slice(0, 160), kind]);

/* ---------- weather and traffic ---------- */
const cell = (kind, p) => { const g = GRID[kind]; const r = (v) => (Math.round(v / g) * g).toFixed(2); return { cell: `${r(p.lat)},${r(p.lng)}`, lat: Number(r(p.lat)), lng: Number(r(p.lng)) }; };
/* Asks again for the places whose answer is due. Whoever gets the row asks; everyone else goes on with the last answer. */
async function refresh(kind, points, { force = false } = {}) {
  const s = service(kind); if (!s.on || D.inTx()) return; const cells = [...new Map(points.filter(G.validPoint).map((p) => cell(kind, p)).map((c) => [c.cell, c])).values()].slice(0, 40); const now = Date.now(); const gap = force ? MIN / 2 : EVERY[kind];
  const due = []; for (const c of cells) if (await D.one('INSERT INTO portal.delivery_observations(kind, cell, lat, lng, tried_at) VALUES(?,?,?,?,?) ON CONFLICT (kind, cell) DO UPDATE SET tried_at=EXCLUDED.tried_at WHERE portal.delivery_observations.tried_at < ? OR (portal.delivery_observations.ok=0 AND portal.delivery_observations.tried_at < ?) RETURNING cell', [kind, c.cell, c.lat, c.lng, now, now - gap, now - Math.min(gap, RETRY)])) due.push(c);
  await Promise.all(due.map(async (c) => { try { await spend(kind, s.limit); const x = await s.ask(c); if (x.at > Date.now() + 10 * MIN || x.at < Date.now() - 3 * 60 * MIN) throw new Error('the answer had an old date'); await D.run('UPDATE portal.delivery_observations SET ok=1, at=?, level=?, data=?, source=? WHERE kind=? AND cell=?', [Math.min(x.at, Date.now()), x.level, JSON.stringify(x.data), s.name, kind, c.cell]); await worked(kind); } catch (e) { console.error(`[${kind}]`, config.redact(e.message)); await D.run('UPDATE portal.delivery_observations SET ok=0 WHERE kind=? AND cell=?', [kind, c.cell]); await failed(kind, e); } }));
}
const readings = async () => new Map((await D.all('SELECT kind, cell, at, level, data, source, ok, tried_at FROM portal.delivery_observations WHERE at IS NOT NULL')).map((o) => [`${o.kind} ${o.cell}`, o]));
const readingAt = (map, kind, p) => (G.validPoint(p) ? map.get(`${kind} ${cell(kind, p).cell}`) || null : null);
const words = (kind, level) => (kind === 'weather' ? WEATHER : TRAFFIC)[level] || '';

/* ---------- road distance ---------- */
const route = (a, b) => `${a.lat.toFixed(4)},${a.lng.toFixed(4)}>${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
const known = async (a, b) => { const r = await D.one('SELECT km, minutes, source FROM portal.route_cache WHERE route=? AND at>?', [route(a, b), Date.now() - ROUTE_DAYS * 86400000]); return r || null; };
async function distance(a, b) { // { km, minutes } by road, or null when it can't be known now
  if (!G.validPoint(a) || !G.validPoint(b)) return null; const had = await known(a, b); if (had) return had; const s = service('routing'); if (!s.on || D.inTx()) return null;
  try { await spend('routing', s.limit); const x = await s.ask(a, b); if (!(x.km >= 0 && x.km < 2000) || x.km < G.km(a, b) * 0.5 - 0.3) throw new Error('the road distance can’t be right'); const km = Math.round(x.km * 100) / 100; await D.run('INSERT INTO portal.route_cache(route, km, minutes, source, at) VALUES(?,?,?,?,?) ON CONFLICT (route) DO UPDATE SET km=EXCLUDED.km, minutes=EXCLUDED.minutes, source=EXCLUDED.source, at=EXCLUDED.at', [route(a, b), km, Math.round(x.minutes), s.name, Date.now()]); await worked('routing'); return { km, minutes: Math.round(x.minutes), source: s.name }; } catch (e) { console.error('[routing]', config.redact(e.message)); await failed('routing', e); return null; }
}
// For the control page: connected or not, when it last worked, and what went wrong. No key, no address.
async function feeds() { const rows = new Map((await D.all('SELECT * FROM portal.delivery_feeds')).map((r) => [r.kind, r])); return Object.fromEntries(['weather', 'traffic', 'routing'].map((k) => { const s = service(k); const r = rows.get(k) || {}; const bad = r.failed_at && (!r.ok_at || r.failed_at > r.ok_at); return [k, { state: !s.on ? 'off' : bad ? 'failing' : r.ok_at ? 'ok' : 'waiting', name: s.name, problem: s.on ? (bad ? r.error : '') : s.problem, ok_at: r.ok_at || null, failed_at: r.failed_at || null, calls: r.day === today() ? r.calls : 0, limit: s.limit || 0 }]; })); }
module.exports = { FRESH, WEATHER, TRAFFIC, weatherLevel, trafficLevel, service, refresh, readings, readingAt, words, cell, distance, known, feeds };
