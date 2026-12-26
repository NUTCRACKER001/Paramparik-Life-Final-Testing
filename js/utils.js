/* Small helpers shared by every module. */
window.PL = window.PL || {};
(function (PL) {
  const u = (PL.u = {});
  u.$ = (s, r = document) => r.querySelector(s);
  u.$$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  u.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  u.money = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  u.icon = (id, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  u.debounce = (fn, ms = 120) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  u.reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // localStorage can throw (private mode, blocked storage) — never let that break the shop.
  u.ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };
  u.highlight = (text, q) => {
    const safe = u.esc(text);
    const toks = (q || '').toLowerCase().split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!toks.length) return safe;
    return safe.replace(new RegExp('(' + toks.map(u.esc).join('|') + ')', 'ig'), '<mark>$1</mark>');
  };
  u.plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
})(window.PL);
