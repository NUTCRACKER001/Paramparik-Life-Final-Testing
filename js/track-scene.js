/* Paramparik Life — the leaf's little scenes on the order tracking page.

     PL.trackScene.html(name)     one picture: placed, confirmed, preparing, packed, dispatched, out, arrived, delivered,
                                  problem, cancelled, shelf (ready for pickup), collected
     PL.trackScene.preload(name)  fetches its pictures ahead

   These only draw; js/track.js decides which one is true. The leaf is the shop's own character (PL.motion.LeafMascot) with a few
   things in his hands. Moves are transforms and opacity (css/track.css). Art: scripts/render_track.py. */
(function (PL) {
  const { img, at, LeafMascot } = PL.motion;
  const ASPECT = 4 / 3; // the scene is 4:3; the art was made on squares
  const GROUND = 88;    // where feet and wheels stand, in % from the top
  const sq = (l, t, w) => at(l, t, w, w * ASPECT);
  const within = (l, t, w, [a, b, c, d]) => [l + a * w / 100, t + b * w * ASPECT / 100, c * w / 100, d * w * ASPECT / 100]; // a part of a square picture, on the scene
  const stand = (w) => GROUND - 0.933 * w * ASPECT; // top of the leaf's square when he stands on the ground
  const leaf = (o) => LeafMascot({ moods: ['calm', 'blink', ...(o.moods || [])], mood: o.mood || 'calm', cls: 'tsc__leaf ' + (o.cls || ''), place: sq(o.l, o.t == null ? stand(o.w) : o.t, o.w), carry: o.carry || '' });

  const THUMB = img('track/arm-thumb', 'leafy__arm leafy__arm--r leafy__thumb', 65.94, 53.02, 13.64, 22.95);
  const parcel = (cls, l, w, bottom = GROUND + 2) => { const h = w * 207 / 253 * ASPECT; return img('track/parcel', `tsc__parcel ${cls}`, l, bottom - h, w, h); };
  const home = (cls, l, w, bottom = GROUND) => { const h = w * 396 / 397 * ASPECT; return img('track/home', `tsc__home ${cls}`, l, bottom - h, w, h); };
  const shop = (l, t, w) => img('motion/net-shop', 'tsc__shop', l, t, w, w * 184 / 283 * ASPECT);
  const shade = (l, w) => `<i class="tsc__shade" style="${at(l, GROUND - 3.5, w, 8)}"></i>`;
  const road = '<div class="tsc__road"><i></i></div>';
  const scooter = (l, w) => {
    const t = GROUND - 0.849 * w * ASPECT; const p = (b) => within(l, t, w, b); // the wheels touch the ground at 84.9% of the square
    const wheel = (x, y) => img('track/wheel', 'tsc__wheel', ...p([x - 10.03, y - 10.03, 20.06, 20.06]));
    return wheel(24.64, 75.19) + wheel(76.56, 72.61 + 1.6) + `<div class="tsc__ride">${img('track/scooter', '', ...p([5.92, 29.08, 83.03, 45.92]))}`; // left open: the rider sits on it
  };
  const bush = (cls, l, w) => `<i class="tsc__puff ${cls}" style="${at(l, GROUND + 1.6 - w * 0.7, w, w * 0.7)}"></i>`;

  const box = (l, w) => { const t = GROUND - 0.8597 * w * ASPECT; return [img('order/box', '', ...within(l, t, w, [22.08, 38.89, 56.67, 47.08])), img('order/box-front', '', ...within(l, t, w, [22.08, 45.14, 56.67, 40.83]))]; };
  const bottle = (n, l) => img('track/bottle', `tsc__bottle tsc__bottle--${n}`, l, 27, 8.2, 8.2 * 211 / 92 * ASPECT);

  const SCENES = {
    placed: () => shop(62, 13, 33) + shade(24, 40) + leaf({ l: 18, w: 52, cls: 'is-waving' }),
    confirmed: () => shade(28, 40) + leaf({ l: 22, w: 52, moods: ['glad'], cls: 'is-thumb', carry: THUMB }) + img('order/tick', 'tsc__tick', 70, 12, 17, 17 * 175 / 210 * ASPECT),
    preparing: () => { const [back, front] = box(41, 60); return shade(12, 78) + back + bottle('a', 66.5) + bottle('b', 71.5) + front + leaf({ l: 2, w: 50, mood: 'look', moods: ['look', 'glad'], cls: 'is-packing' }); },
    packed: () => shade(22, 52) + leaf({ l: 22, w: 52, moods: ['glad'], cls: 'is-holding', carry: img('track/parcel', 'leafy__box', 29, 61, 44, 36) }),
    dispatched: () => home('tsc__home--far', 75, 21, GROUND - 5) + road + bush('tsc__puff--a', 8, 14) + bush('tsc__puff--b', 60, 10) + shade(26, 38) + leaf({ l: 18, w: 48, moods: ['glad'], cls: 'is-walking is-off', carry: img('track/parcel', 'leafy__box leafy__box--side', 58, 58, 46, 37.6) }),
    out: () => road + bush('tsc__puff--a', 4, 13) + bush('tsc__puff--b', 78, 10) + shade(16, 68) + scooter(12, 76) + leaf({ l: 21.5, t: 7, w: 42, moods: ['glad'], cls: 'is-riding' }) + '</div>',
    arrived: () => home('', 61, 38) + shade(4, 62) + scooter(-1, 52) + '</div>' + leaf({ l: 35.5, w: 34, moods: ['glad'], mood: 'glad', cls: 'is-waving' }),
    delivered: () => home('', 1, 46, GROUND - 2) + shade(34, 58) + leaf({ l: 33, w: 44, moods: ['glad'], mood: 'glad', cls: 'is-cheering' }) + parcel('tsc__parcel--home', 70, 25),
    collected: () => shop(3, 26, 44) + shade(34, 58) + leaf({ l: 33, w: 44, moods: ['glad'], mood: 'glad', cls: 'is-cheering' }) + parcel('tsc__parcel--home', 70, 25),
    shelf: () => shop(57, 10, 40) + shade(18, 62) + leaf({ l: 12, w: 50, moods: ['glad'], cls: 'is-waving' }) + parcel('', 58, 27),
    problem: () => home('', 58, 40) + shade(8, 60) + parcel('', 9, 24) + leaf({ l: 26, w: 44, moods: ['oh', 'look'], mood: 'oh', cls: 'is-puzzled' }),
    cancelled: () => shade(20, 60) + leaf({ l: 16, w: 50, moods: ['look'], mood: 'look', cls: 'is-puzzled' }) + parcel('tsc__parcel--off', 60, 27)
  };
  const FILES = { placed: ['motion/net-shop'], confirmed: ['track/arm-thumb', 'order/tick'], preparing: ['order/box', 'order/box-front', 'track/bottle'], packed: ['track/parcel'], dispatched: ['track/parcel', 'track/home'], out: ['track/scooter', 'track/wheel'], arrived: ['track/scooter', 'track/wheel', 'track/home'], delivered: ['track/home', 'track/parcel'] };

  PL.trackScene = {
    names: Object.keys(SCENES),
    html: (name) => `<div class="tsc tsc--${name}" aria-hidden="true"><i class="tsc__sun"></i>${SCENES[name]()}</div>`,
    preload: (name) => (FILES[name] || []).forEach((f) => { new Image().src = `assets/${f}.webp`; })
  };
})(window.PL);
