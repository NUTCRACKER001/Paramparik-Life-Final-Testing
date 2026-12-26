/* The opening screen: a drop of oil rises out of a small pool, hangs, falls back and sends slow rings outward, for as long as the portal is really still loading.
   Loaded first, so it is there before the rest of the portal has arrived. Drawn with SVG and moved by CSS (loader.css); this file only puts it on the page and takes care that it never runs on for nothing. */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const OWN = { name: 'Paramparik Life', line: ['Pure', 'Natural', 'Trusted'] };
  const saved = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  // a shop with its own name and logo (Settings → Branding) opens with those, remembered from last time
  const brand = () => { try { const b = JSON.parse(saved('pl_brand')); if (b && b.name && b.name !== OWN.name) return { name: b.name, logo: b.logo || '', line: b.tagline ? [b.tagline] : [] }; if (b && b.logo) return { ...OWN, logo: b.logo }; } catch (e) { /* none yet */ } return { ...OWN, logo: '/assets/brand/logo-screen.webp' }; };

  const OIL = `<svg class="oilload__art" viewBox="0 20 320 226" aria-hidden="true" focusable="false">
<defs>
 <linearGradient id="olTop" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F9D36B"/><stop offset=".38" stop-color="#EFAE2C"/><stop offset="1" stop-color="#C97A10"/></linearGradient>
 <radialGradient id="olDeep" cx=".5" cy=".42" r=".55"><stop offset="0" stop-color="#A85C06" stop-opacity=".62"/><stop offset="1" stop-color="#A85C06" stop-opacity="0"/></radialGradient>
 <linearGradient id="olBody" gradientUnits="userSpaceOnUse" x1="0" y1="20" x2="0" y2="215"><stop offset="0" stop-color="#F2B233"/><stop offset="1" stop-color="#E39A1E"/></linearGradient>
 <linearGradient id="olSink" gradientUnits="userSpaceOnUse" x1="0" y1="184" x2="0" y2="203"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
 <radialGradient id="olGlow"><stop offset="0" stop-color="#F0A92B" stop-opacity=".5"/><stop offset="1" stop-color="#F0A92B" stop-opacity="0"/></radialGradient>
 <mask id="olMask" maskUnits="userSpaceOnUse" x="60" y="0" width="200" height="220"><rect x="60" y="0" width="200" height="184" fill="#fff"/><rect x="60" y="183.500" width="200" height="22" fill="url(#olSink)"/></mask>
 <clipPath id="olPool"><path d="M40 198c3-16 42-27 92-29 60-3 126 3 145 23 11 13-20 28-70 33-54 5-122 2-149-10-13-5-19-11-18-17Z"/></clipPath>
 <!-- the pool lying on the table: a rounded edge all round, light gathering in its near lip -->
 <filter id="olLie" filterUnits="userSpaceOnUse" x="20" y="150" width="280" height="90" color-interpolation-filters="sRGB">
  <feGaussianBlur in="SourceAlpha" stdDeviation="4.200" result="high"/>
  <feSpecularLighting in="high" surfaceScale="8" specularConstant=".95" specularExponent="30" lighting-color="#FFEDBB" result="s0"><feDistantLight azimuth="238" elevation="40"/></feSpecularLighting><feGaussianBlur in="s0" stdDeviation="1" result="s"/><feComposite in="s" in2="SourceAlpha" operator="in" result="shine"/>
  <feDiffuseLighting in="high" surfaceScale="10" diffuseConstant="1.300" lighting-color="#FFE9A8" result="d"><feDistantLight azimuth="82" elevation="48"/></feDiffuseLighting>
  <feComposite in="d" in2="SourceGraphic" operator="arithmetic" k1=".62" k2="0" k3=".50" k4="0" result="m"/><feComponentTransfer in="m" result="w"><feFuncR type="gamma" exponent=".62"/><feFuncB type="gamma" exponent="1.35"/></feComponentTransfer><feComposite in="w" in2="SourceAlpha" operator="in" result="body"/>
  <feOffset in="SourceAlpha" dy="-2.600" result="up"/><feComposite in="SourceAlpha" in2="up" operator="out" result="lipA"/><feGaussianBlur in="lipA" stdDeviation=".9" result="lipB"/><feColorMatrix in="lipB" values="0 0 0 0 1  0 0 0 0 .86  0 0 0 0 .45  0 0 0 .75 0" result="lipC"/><feComposite in="lipC" in2="SourceAlpha" operator="in" result="lip"/>
  <feMerge><feMergeNode in="body"/><feMergeNode in="shine"/><feMergeNode in="lip"/></feMerge>
 </filter>
 <!-- surface tension: neighbouring shapes flow into one skin; then light on that skin -->
 <filter id="olSkin" filterUnits="userSpaceOnUse" x="90" y="0" width="140" height="215" color-interpolation-filters="sRGB">
  <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="soft"/>
  <feColorMatrix in="soft" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9.500" result="skin"/>
  <feGaussianBlur in="skin" stdDeviation="5.500" result="high"/>
  <feDiffuseLighting in="high" surfaceScale="9" diffuseConstant="1.150" lighting-color="#FFD977" result="through0"><feDistantLight azimuth="68" elevation="38"/></feDiffuseLighting><feGaussianBlur in="through0" stdDeviation=".7" result="through"/>
  <feComposite in="through" in2="skin" operator="arithmetic" k1=".84" k2="0" k3=".40" k4="0" result="lit"/>
  <feComponentTransfer in="lit" result="warm"><feFuncR type="gamma" exponent=".74"/><feFuncB type="gamma" exponent="1.2"/></feComponentTransfer><feComposite in="warm" in2="skin" operator="in" result="body"/>
  <feGaussianBlur in="skin" stdDeviation="3" result="inner"/>
  <feComposite in="skin" in2="inner" operator="arithmetic" k1="0" k2="1" k3="-1.050" k4="0" result="rimA"/>
  <feColorMatrix in="rimA" values="0 0 0 0 .60  0 0 0 0 .30  0 0 0 0 .02  0 0 0 1.100 0" result="rim"/>
  <feSpecularLighting in="high" surfaceScale="7" specularConstant="1.500" specularExponent="62" lighting-color="#FFEFC4" result="spec0"><feDistantLight azimuth="222" elevation="52"/></feSpecularLighting>
  <feGaussianBlur in="spec0" stdDeviation=".8" result="spec"/><feComposite in="spec" in2="skin" operator="in" result="shine"/>
  <feMerge><feMergeNode in="body"/><feMergeNode in="rim"/><feMergeNode in="shine"/></feMerge>
 </filter>
 <filter id="olBlur" x="-40%" y="-80%" width="180%" height="260%"><feGaussianBlur stdDeviation="7"/></filter>
 <!-- a ring is drawn as height only; this puts light on it, one side bright, the other in shade -->
 <filter id="olSwell" filterUnits="userSpaceOnUse" x="30" y="160" width="260" height="75" color-interpolation-filters="sRGB">
  <feGaussianBlur in="SourceAlpha" stdDeviation="3 2" result="high"/>
  <feSpecularLighting in="high" surfaceScale="7" specularConstant="1.150" specularExponent="34" lighting-color="#FFF0C2" result="s"><feDistantLight azimuth="250" elevation="34"/></feSpecularLighting>
  <feDiffuseLighting in="high" surfaceScale="6.500" diffuseConstant="1" lighting-color="#fff" result="d"><feDistantLight azimuth="250" elevation="50"/></feDiffuseLighting>
  <feColorMatrix in="d" values="0 0 0 0 .62  0 0 0 0 .31  0 0 0 0 .02  -2.100 0 0 0 1.580" result="shade"/>
  <feMerge result="both"><feMergeNode in="shade"/><feMergeNode in="s"/></feMerge><feGaussianBlur in="both" stdDeviation=".7"/>
 </filter>
 <filter id="olHaze" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="2.200"/></filter>
</defs>
<ellipse class="ol-shadow" cx="164" cy="222" rx="122" ry="15" filter="url(#olBlur)"/>
<ellipse cx="168" cy="224" rx="112" ry="13" fill="url(#olGlow)"/>
<g filter="url(#olLie)"><path d="M40 198c3-16 42-27 92-29 60-3 126 3 145 23 11 13-20 28-70 33-54 5-122 2-149-10-13-5-19-11-18-17Z" fill="url(#olTop)"/></g>
<g clip-path="url(#olPool)">
 <ellipse cx="168" cy="203" rx="104" ry="20" fill="url(#olDeep)"/>
 <ellipse class="ol-under" cx="160" cy="203" rx="17" ry="6.500" fill="#8F4C05" opacity=".5" filter="url(#olHaze)"/>
 <g filter="url(#olHaze)"><path class="ol-sheen" d="M66 190c14-9 44-14 78-14 10 0 12 4 2 5-30 2-52 6-68 13-9 4-18 1-12-4Z" fill="#FFF6D8" opacity=".78"/><path class="ol-sheen ol-sheen--b" d="M206 214c20-3 40-8 48-15 4-4 9-2 6 2-6 9-28 17-52 19-8 1-10-5-2-6Z" fill="#FFE59B" opacity=".6"/></g>
 <g filter="url(#olSwell)">${[0, 1, 2].map((i) => `<ellipse class="ol-ring" style="--i:${i}" cx="160" cy="198" rx="108" ry="24"/>`).join('')}</g>
</g>
</g>
<g mask="url(#olMask)"><g filter="url(#olSkin)" fill="url(#olBody)">
 <ellipse class="ol-foot" cx="160" cy="199" rx="34" ry="8"/>
 <path class="ol-neck" d="M122 202c22-2 30-20 34-88 .6-6 7.400-6 8 0 4 68 12 86 34 88Z"/>
 <circle class="ol-tail" cx="160" cy="0" r="9.500"/>
 <circle class="ol-drop" cx="160" cy="0" r="19.500"/>
</g></g>
</svg>`;

  /* { small: true } is the same drawing for use inside a panel: no words, no full screen */
  const html = ({ small = false, signin = false, label = 'Loading' } = {}) => {
    if (small) return `<div class="oilload oilload--small" role="status" aria-label="${esc(label)}">${OIL}</div>`;
    const b = brand(); return `<div class="oilload${signin ? ' is-dark' : ''}" role="status" aria-label="Opening ${esc(b.name)}"><div class="oilload__in">${b.logo ? `<span class="oilload__logo"><img src="${esc(b.logo)}" alt="" width="138" height="60"></span>` : ''}${OIL}<p class="oilload__name">${esc(b.name)}</p>${b.line.length ? `<p class="oilload__line">${b.line.map((w) => `<span>${esc(w)}</span>`).join('<i></i>')}</p>` : ''}</div></div>`;
  };
  /* Loading that has failed must say so and stop. True if there was an opening screen to say it on. */
  let watch = 0; const up = () => document.querySelector('.oilload:not(.oilload--small):not(.is-stopped)');
  const fail = (why) => {
    const el = up(); if (!el) return false; clearTimeout(watch); el.classList.add('is-stopped'); el.setAttribute('role', 'alert'); el.removeAttribute('aria-label');
    const line = document.createElement('p'); line.className = 'oilload__why'; line.textContent = why || 'The portal is taking too long to open. Check your connection and try again.'; const again = document.createElement('button'); again.type = 'button'; again.className = 'oilload__again'; again.textContent = 'Try again'; again.addEventListener('click', () => location.reload());
    const old = el.querySelector('.oilload__line'); if (old) old.remove(); el.querySelector('.oilload__in').append(line, again); return true;
  };
  /* Fills the whole page. Whatever is drawn next in its place removes it at once; if nothing ever is, it stops by itself. */
  const show = (host, o) => { host.innerHTML = html(o); clearTimeout(watch); watch = setTimeout(fail, 25000); };
  // a part of the portal that can't be fetched: no point in waiting for the time to run out (the theme's oil is only decoration)
  addEventListener('error', (e) => { const f = e.target && e.target.tagName === 'SCRIPT' && e.target.src; if (f && !/\/oil\.js/.test(f)) window.Loader.broken = fail('Part of the portal couldn’t be loaded. Check your connection and try again.'); }, true);
  window.Loader = { html, show, fail, broken: false };

  // The sign-in page is always dark, so on the way to it this is dark too, and nothing flashes. Only whether you were signed in last time is remembered.
  const root = document.getElementById('root'); const door = saved('pl_in') !== '1' || /^#\/(login|setup|forgot|reset|must-change)\b/.test(location.hash);
  if (root && !root.children.length) show(root, { signin: door });
})();
