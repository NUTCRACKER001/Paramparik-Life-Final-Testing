/* Paramparik Life — the small live map on the tracking page.

     const map = PL.LiveMap(root)          root: an empty element with a size
     map.set({ rider, home, stale })       points are { lat, lng }; the scooter glides from its last real position to the new one
     map.stop()

   It shows only the points it is given. The dotted line joins the two points directly; it is not a road route and is not called one.
   One finger scrolls the page as usual: the map moves with the mouse, with two fingers, or with its buttons. */
(function (PL) {
  const { esc, reduceMotion } = PL.u;
  const T = 256, MIN = 3, MAX = 18, CLOSE = 16;
  const px = (p, z) => { const n = T * 2 ** z, s = Math.sin((Math.max(-85, Math.min(85, p.lat)) * Math.PI) / 180); return { x: ((p.lng + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n }; };
  const back = (q, z) => { const n = T * 2 ** z; return { lng: (q.x / n) * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * q.y) / n))) * 180) / Math.PI }; };
  const HOME = '<svg viewBox="0 0 24 24"><path d="M4 11.500 12 4.800l8 6.700M6.500 10v9h11v-9M10.200 19v-4.600h3.600V19"/></svg>';

  PL.LiveMap = function (root) {
    const cfg = (window.PL_CONFIG || {}).map || {};
    root.classList.add('lmap'); root.classList.toggle('is-plain', !cfg.tiles);
    root.innerHTML = `<div class="lmap__in"><div class="lmap__tiles"></div><svg class="lmap__line" aria-hidden="true"><line/></svg>
      <div class="lmap__pin lmap__pin--home" hidden><span>${HOME}</span></div><div class="lmap__pin lmap__pin--ride" hidden><i></i><span><img src="assets/track/rider.webp" alt=""></span></div></div>
      <div class="lmap__btns"><button type="button" data-m="in" aria-label="Zoom in"><svg viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg></button><button type="button" data-m="out" aria-label="Zoom out"><svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg></button></div>
      <button type="button" class="lmap__re" data-m="re"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6.500"/><path d="M12 2.500v4M12 17.500v4M2.500 12h4M17.500 12h4"/></svg>Recenter</button>
      ${cfg.credit ? `<a class="lmap__by" href="${esc(cfg.creditUrl || '#')}" target="_blank" rel="noopener">${esc(cfg.credit)}</a>` : ''}`;
    const q = (s) => root.querySelector(s); const layer = q('.lmap__tiles'), line = q('.lmap__line line'), rideEl = q('.lmap__pin--ride'), homeEl = q('.lmap__pin--home');
    let w = 0, h = 0, z = 14, mid = null, ride = null, home = null, moved = false, glide = 0, tiles = new Map(), good = 0, bad = 0, over = false;

    const spot = (p) => { const c = px(mid, z), a = px(p, z); return { x: a.x - c.x + w / 2, y: a.y - c.y + h / 2 }; };
    const put = (el, p) => { el.hidden = !p; if (!p) return null; const s = spot(p); el.style.transform = `translate3d(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px,0)`; return s; };
    function pins() {
      if (!mid) return; const a = put(rideEl, ride), b = put(homeEl, home); line.style.display = a && b ? '' : 'none';
      if (a && b) [['x1', a.x], ['y1', a.y], ['x2', b.x], ['y2', b.y]].forEach(([k, v]) => line.setAttribute(k, v.toFixed(1)));
    }
    function draw() {
      if (!mid || !w || over) return; pins(); if (!cfg.tiles || root.classList.contains('is-plain')) return;
      const c = px(mid, z), left = c.x - w / 2, top = c.y - h / 2, n = 2 ** z, want = new Set();
      for (let x = Math.floor(left / T); x * T < left + w; x++) for (let y = Math.max(0, Math.floor(top / T)); y * T < top + h && y < n; y++) {
        const k = `${z}/${x}/${y}`; want.add(k); let i = tiles.get(k);
        if (!i) {
          i = new Image(T, T); i.alt = ''; i.draggable = false; i.decoding = 'async';
          i.onload = () => { good++; i.classList.add('is-in'); root.classList.add('has-tiles'); if (!i.keep) clean(); };
          i.onerror = () => { bad++; if (!good && bad > 2) { root.classList.add('is-plain'); root.dispatchEvent(new CustomEvent('lmap:plain')); } }; // the map service doesn't answer
          i.src = cfg.tiles.replace('{z}', z).replace('{x}', ((x % n) + n) % n).replace('{y}', y); tiles.set(k, i); layer.append(i); i.at = [z, x, y];
        }
        i.style.transform = `translate3d(${Math.round(x * T - left)}px,${Math.round(y * T - top)}px,0)`;
      }
      tiles.forEach((i, k) => { i.keep = want.has(k); if (!i.keep && i.at[0] === z) { i.remove(); tiles.delete(k); } else if (!i.keep) { const s = 2 ** (z - i.at[0]); i.style.transform = `translate3d(${(i.at[1] * T * s - left).toFixed(1)}px,${(i.at[2] * T * s - top).toFixed(1)}px,0) scale(${s})`; } }); // the old zoom stays underneath until the new one is there
      clean();
    }
    function clean() { const now = [...tiles.values()].filter((i) => i.keep); if (now.length && now.every((i) => i.classList.contains('is-in'))) tiles.forEach((i, k) => { if (!i.keep) { i.remove(); tiles.delete(k); } }); }
    function fit() {
      const ps = [ride, home].filter(Boolean); if (!ps.length || !w) return; moved = false; root.classList.remove('is-moved');
      const padX = Math.min(64, w * 0.18), padY = Math.min(62, h * 0.22);
      for (z = CLOSE; z > MIN; z--) { const a = ps.map((p) => px(p, z)); if (Math.max(...a.map((p) => p.x)) - Math.min(...a.map((p) => p.x)) <= w - 2 * padX && Math.max(...a.map((p) => p.y)) - Math.min(...a.map((p) => p.y)) <= h - 2 * padY) break; }
      const a = ps.map((p) => px(p, z)); mid = back({ x: (Math.max(...a.map((p) => p.x)) + Math.min(...a.map((p) => p.x))) / 2, y: (Math.max(...a.map((p) => p.y)) + Math.min(...a.map((p) => p.y))) / 2 }, z); draw();
    }
    // a new view is reached by moving there from the old one, never by a cut
    function smooth(change) {
      const z0 = z, m0 = mid; change(); const el = q('.lmap__in'); if (!m0 || !el.animate || reduceMotion() || (z0 === z && m0.lat === mid.lat && m0.lng === mid.lng)) return;
      const s = 2 ** (z0 - z), a = px(mid, z0), b = px(m0, z0); if (s > 4 || s < 0.25) return;
      el.animate([{ transform: `translate3d(${(a.x - b.x).toFixed(1)}px,${(a.y - b.y).toFixed(1)}px,0) scale(${s})` }, { transform: 'none' }], { duration: 620, easing: 'cubic-bezier(.3,.1,.2,1)' });
    }
    const user = () => { moved = true; root.classList.add('is-moved'); };
    const pan = (dx, dy) => { const c = px(mid, z); mid = back({ x: c.x - dx, y: c.y - dy }, z); draw(); };
    const zoom = (d) => { const to = Math.max(MIN, Math.min(MAX, z + d)); if (to === z || !mid) return; user(); smooth(() => { z = to; draw(); }); };
    root.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (!b) return; if (b.dataset.m === 're') smooth(fit); else zoom(b.dataset.m === 'in' ? 1 : -1); });

    // mouse: drag. Touch: two fingers; one finger is left to the page.
    const inn = q('.lmap__in'); let from = null, pinch = null;
    inn.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' || e.button || !mid) return; from = [e.clientX, e.clientY]; inn.setPointerCapture(e.pointerId); root.classList.add('is-held'); });
    inn.addEventListener('pointermove', (e) => { if (!from) return; user(); pan(e.clientX - from[0], e.clientY - from[1]); from = [e.clientX, e.clientY]; });
    ['pointerup', 'pointercancel'].forEach((t) => inn.addEventListener(t, () => { from = null; root.classList.remove('is-held'); }));
    const two = (e) => { const [a, b] = e.touches; return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }; };
    inn.addEventListener('touchstart', (e) => { pinch = e.touches.length === 2 && mid ? two(e) : null; }, { passive: true });
    inn.addEventListener('touchmove', (e) => {
      if (!pinch || e.touches.length !== 2) return; if (e.cancelable) e.preventDefault(); const n = two(e); user(); pan(n.x - pinch.x, n.y - pinch.y); pinch.x = n.x; pinch.y = n.y;
      const s = n.d / pinch.d; if (s > 1.45 || s < 0.69) { zoom(s > 1 ? 1 : -1); pinch.d = n.d; }
    }, { passive: false });
    inn.addEventListener('touchend', () => { pinch = null; }, { passive: true });

    const size = () => { const r = root.getBoundingClientRect(); if (!r.width || (r.width === w && r.height === h)) return; w = r.width; h = r.height; if (!mid || !moved) fit(); else draw(); };
    const ro = window.ResizeObserver ? new ResizeObserver(size) : null; if (ro) ro.observe(root);

    return {
      set({ rider, home: to, stale }) {
        const old = ride; home = to || null; root.classList.toggle('is-stale', Boolean(stale)); cancelAnimationFrame(glide);
        if (!w) size();
        const far = !old || Math.abs(old.lat - rider.lat) > 0.05 || Math.abs(old.lng - rider.lng) > 0.05;
        if (old && Math.abs(rider.lng - old.lng) > 0.00003) rideEl.classList.toggle('is-left', rider.lng < old.lng);
        if (far || reduceMotion() || document.hidden) { ride = rider; if (moved) draw(); else fit(); return; }
        if (old.lat === rider.lat && old.lng === rider.lng) { if (!moved && mid) draw(); return; }
        const t0 = performance.now();
        const go = (now) => {
          if (over) return; const k = Math.min(1, Math.max(0, (now - t0) / 1900)), e = k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2;
          ride = { lat: old.lat + (rider.lat - old.lat) * e, lng: old.lng + (rider.lng - old.lng) * e }; pins();
          if (k < 1) glide = requestAnimationFrame(go); else { ride = rider; const s = spot(ride), b = home && spot(home), out = (p) => p && (p.x < 34 || p.y < 40 || p.x > w - 34 || p.y > h - 34); if (!moved && (out(s) || out(b) || (b && Math.hypot(s.x - b.x, s.y - b.y) < 70 && z < CLOSE))) smooth(fit); }
        };
        glide = requestAnimationFrame(go);
      },
      stop() { over = true; cancelAnimationFrame(glide); if (ro) ro.disconnect(); root.innerHTML = ''; }
    };
  };
})(window.PL);
