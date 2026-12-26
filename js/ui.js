/* Reusable view components: each returns an HTML string. No state lives here. */
(function (PL) {
  const { esc, money, icon, plural } = PL.u;
  const { catalog: C, store: S } = PL;
  const ui = (PL.ui = {});

  ui.selected = {}; // pid -> vid chosen on cards
  ui.selVariant = (p) => C.variant(p, ui.selected[p.id]) || C.defaultVariant(p);

  ui.placeholder = (label = 'Photo coming soon') =>
    `<div class="ph">${icon('leaf')}<small>${esc(label)}</small></div>`;

  ui.img = (p, alt, eager) => p.image
    ? `<img src="${esc(p.image)}" alt="${esc(alt || p.displayName)}" loading="${eager ? 'eager' : 'lazy'}" decoding="async" data-fallback>`
    : ui.placeholder();

  ui.price = (v) => {
    const off = C.discountPct(v);
    return `<div class="price"><span class="price__now">${money(v.price)}</span>` +
      (off ? `<span class="price__mrp">${money(v.mrp)}</span><span class="price__off">${off}% off</span>` : '') + `</div>`;
  };
  ui.badgeOff = (v) => {
    if (!C.inStock(v)) return `<span class="badge-off badge-off--out">Out of stock</span>`;
    const off = C.discountPct(v);
    return off ? `<span class="badge-off">${off}% OFF</span>` : '';
  };
  ui.stockHint = (v) => {
    const sq = C.stockQty(v);
    if (!C.inStock(v)) return `<span class="stock-hint is-out">Currently unavailable</span>`;
    if (sq > 0 && sq <= 5) return `<span class="stock-hint is-low">Only ${sq} left</span>`;
    return '';
  };

  ui.qty = (pid, vid, qty, cls = '', maxQ = S.maxQ) =>
    `<div class="qty ${cls}" role="group" aria-label="Quantity">
      <button type="button" data-action="dec" data-pid="${esc(pid)}" data-vid="${esc(vid)}" aria-label="Decrease quantity">${icon(qty === 1 ? 'trash' : 'minus')}</button>
      <output aria-live="polite">${qty}</output>
      <button type="button" data-action="inc" data-pid="${esc(pid)}" data-vid="${esc(vid)}" aria-label="Increase quantity" ${qty >= maxQ ? 'disabled' : ''}>${icon('plus')}</button>
    </div>`;

  ui.sizes = (p, selId) => p.variants.length > 1
    ? `<div class="sizes" role="radiogroup" aria-label="Pack size">${p.variants.map((v) => {
        const out = !C.inStock(v);
        return `<button type="button" class="size ${v.id === selId ? 'is-on' : ''} ${out ? 'is-out' : ''}" role="radio" aria-checked="${v.id === selId}" data-action="pick-size" data-pid="${esc(p.id)}" data-vid="${esc(v.id)}">${esc(v.label)}</button>`;
      }).join('')}</div>`
    : `<div class="sizes"><span class="size is-on" style="pointer-events:none">${esc(p.variants[0].label)}</span></div>`;

  /* ---------- quantity (pack size) choice ---------- */
  // the size the customer has actually picked; a product with one size counts as picked
  ui.chosen = (p) => (p.variants.length === 1 ? p.variants[0] : C.variant(p, ui.selected[p.id]) || null);
  ui.intro = (p) => {
    if (p.intro) return p.intro;
    const first = String(p.description || '').split(/(?<=[.!?])\s/)[0].trim();   // fall back to the description's first sentence
    return first.length > 110 ? first.slice(0, 107).replace(/\s+\S*$/, '') + '…' : first;
  };
  ui.mrpBits = (v) => { const off = C.discountPct(v); return off ? `<span class="price__mrp">${money(v.mrp)}</span><span class="price__off">${off}% off</span>` : ''; };
  // v = the chosen size, or null when nothing is picked yet (then show the best saving across sizes)
  ui.badge = (p, v) => {
    if (v) return ui.badgeOff(v);
    const live = p.variants.filter(C.inStock);
    if (!live.length) return `<span class="badge-off badge-off--out">Out of stock</span>`;
    const offs = live.map(C.discountPct); const best = Math.max(0, ...offs);
    return best ? `<span class="badge-off">${new Set(offs).size === 1 ? '' : 'Up to '}${best}% OFF</span>` : '';
  };
  ui.cardPrice = (p) => {
    const v = ui.chosen(p);
    if (!v) return `<div class="price price--from"><span class="price__from">From</span><span class="price__now">${money(C.minPrice(p))}</span><span class="price__n">${p.variants.length} sizes</span></div>`;
    return `<div class="price"><span class="price__now">${money(v.price)}</span>${ui.mrpBits(v)}</div>`;
  };

  // options list, shared by the card dropdown and the product page
  ui.qopts = (p, selId, act) => p.variants.map((v) => {
    const on = v.id === selId; const off = C.discountPct(v); const out = !C.inStock(v);
    return `<button type="button" class="qopt ${on ? 'is-on' : ''}" role="option" aria-selected="${on}" ${out ? 'aria-disabled="true"' : ''} data-action="${act}" data-pid="${esc(p.id)}" data-vid="${esc(v.id)}">
      <span class="qopt__l">${esc(v.label)}</span>
      <span class="qopt__p">${out ? '<em>Out of stock</em>' : `${off ? `<s>${money(v.mrp)}</s>` : ''}<b>${money(v.price)}</b>`}</span>
      <span class="qopt__ck">${icon('check')}</span></button>`;
  }).join('');

  ui.cardPick = (p) => {
    if (p.variants.length === 1) return `<div class="qpick qpick--one"><span class="qpick__k">Quantity</span><span class="qpick__v">${esc(p.variants[0].label)}</span></div>`;
    const v = ui.chosen(p); const id = 'qm-' + p.id;
    return `<div class="qwrap">
      <button type="button" class="qpick ${v ? 'is-set' : ''}" data-action="qpick" data-pid="${esc(p.id)}" aria-haspopup="listbox" aria-expanded="false" aria-controls="${esc(id)}">
        <span class="qpick__k">${v ? 'Quantity' : 'Select quantity'}</span><span class="qpick__v">${v ? esc(v.label) : ''}</span>${icon('chev-d', 'qpick__chev')}</button>
      <div class="qmenu" id="${esc(id)}" role="listbox" aria-label="Select quantity for ${esc(p.displayName)}">
        <div class="qmenu__h">Select quantity</div>${ui.qopts(p, v && v.id, 'pick-size')}</div>
    </div>`;
  };

  ui.cardAction = (p) => {
    const v = ui.chosen(p);
    if (!v) return `<button type="button" class="btn" data-action="add-need-size" data-pid="${esc(p.id)}">${icon('bag')} Add to cart</button>`;
    if (!C.inStock(v)) return `<button type="button" class="btn btn--out" disabled aria-disabled="true">Out of stock</button>`;
    const q = S.qty(p.id, v.id); const maxQ = C.maxQty(v);
    return q ? ui.qty(p.id, v.id, q, '', maxQ)
      : `<button type="button" class="btn" data-action="add" data-pid="${esc(p.id)}" data-vid="${esc(v.id)}">${icon('bag')} Add to cart</button>`;
  };

  ui.card = (p, i = 0) => {
    if (!p.variants.length) return '';
    const v = ui.chosen(p); const on = S.isWish(p.id); const intro = ui.intro(p);
    const allOut = !p.variants.some(C.inStock);
    return `<article class="card ${allOut || (v && !C.inStock(v)) ? 'is-out' : ''}" data-card="${esc(p.id)}" style="--i:${Math.min(i, 12)}">
      <div class="card__media" data-action="open-product" data-pid="${esc(p.id)}" role="button" tabindex="0" aria-label="View ${esc(p.displayName)}">
        <span data-slot="badge">${ui.badge(p, v)}</span>
        <button type="button" class="wish ${on ? 'is-on' : ''}" data-action="wish" data-pid="${esc(p.id)}" aria-label="${on ? 'Remove from' : 'Add to'} wishlist" aria-pressed="${on}">${icon('heart')}</button>
        ${ui.img(p)}
      </div>
      <div class="card__body">
        <h3 class="card__name" data-action="open-product" data-pid="${esc(p.id)}">${esc(p.displayName)}</h3>
        <p class="card__intro">${esc(intro)}</p>
        <div data-slot="stock">${v ? ui.stockHint(v) : ''}</div>
        <div data-slot="price" aria-live="polite">${ui.cardPrice(p)}</div>
        <div class="card__act"><div data-slot="pick">${ui.cardPick(p)}</div><div data-slot="act">${ui.cardAction(p)}</div></div>
      </div>
    </article>`;
  };

  ui.skeleton = (n = 8) => Array.from({ length: n }, () =>
    `<div class="card card--skel" aria-hidden="true"><div class="card__media skel"></div><div class="card__body">
      <div class="skel" style="height:10px;width:40%"></div><div class="skel" style="height:14px;width:85%"></div>
      <div class="skel" style="height:26px;width:70%"></div><div class="skel" style="height:20px;width:45%;margin-top:6px"></div>
      <div class="skel" style="height:42px;border-radius:999px;margin-top:8px"></div></div></div>`).join('');

  ui.empty = ({ title, text, cta, action, ic = 'bag' }) =>
    `<div class="empty"><div class="empty__ic">${icon(ic)}</div><h3>${esc(title)}</h3><p>${esc(text)}</p>
      ${cta ? `<button class="btn btn--primary" data-action="${esc(action)}">${esc(cta)}</button>` : ''}</div>`;

  ui.catIcon = (id, cls = '') => `<svg class="${cls}" aria-hidden="true"><use href="#c-${esc(id)}"/></svg>`;
  ui.catTile = (c, active) => {
    const img = c.image || PL.config.categoryImages[c.id];
    const ic = c.icon || PL.config.categoryIcons[c.id] || 'bottle';
    return `<button type="button" class="cat ${active ? 'is-active' : ''}" role="tab" aria-selected="${active}" data-action="cat" data-cat="${esc(c.id)}">
      <span class="cat__img">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ui.catIcon(ic)}</span>
      <b>${esc(c.name)}</b></button>`;
  };

  ui.line = (l, compact = false) => {
    const { product: p, variant: v } = l;
    const off = C.discountPct(v);
    const maxQ = C.maxQty(v);
    return `<div class="line" data-line="${esc(l.key)}">
      <div class="line__img" data-action="open-product" data-pid="${esc(p.id)}" data-vid="${esc(v.id)}">${ui.img(p)}</div>
      <div class="line__t">
        <div class="line__name" data-action="open-product" data-pid="${esc(p.id)}" data-vid="${esc(v.id)}">${esc(p.displayName)}</div>
        <div class="line__var">${esc(v.label)} · ${money(v.price)}${off ? ` <s style="opacity:.8">${money(v.mrp)}</s>` : ''}</div>
        <div class="line__row">
          ${compact ? `<span class="muted">Qty ${l.qty}</span>` : ui.qty(p.id, v.id, l.qty, 'qty--light qty--sm', maxQ)}
          <div class="line__sub">${money(l.line)}${l.qty > 1 ? `<small>${l.qty} × ${money(l.unit)}</small>` : ''}</div>
        </div>
        ${compact ? '' : `<button type="button" class="line__rm" data-action="remove" data-pid="${esc(p.id)}" data-vid="${esc(v.id)}">${icon('trash')} Remove</button>`}
      </div></div>`;
  };

  ui.freeBar = (t) => {
    if (!t.count || t.freeAbove == null) return '';
    const pct = Math.min(100, Math.round((t.subtotal / t.freeAbove) * 100));
    const done = t.freeLeft === 0;
    return `<div class="freebar ${done ? 'is-done' : ''}" role="status"><div class="freebar__t">${icon(done ? 'check' : 'bolt')}<span>${done ? '<b>Free delivery unlocked!</b>' : `Add <b>${money(t.freeLeft)}</b> more for <b>free delivery</b>`}</span></div>
      <div class="freebar__bar" aria-hidden="true"><i style="width:${pct}%"></i></div>${done ? '' : `<small>Free delivery on orders of ${money(t.freeAbove)} and above</small>`}</div>`;
  };

  ui.summary = (t, { showSave = true } = {}) =>
    `<div class="sum">
      <div class="sum__r"><span>Subtotal (${plural(t.count, 'item')})</span><b>${money(t.subtotal)}</b></div>
      ${showSave && t.savings > 0 ? `<div class="sum__r save"><span>You save on MRP</span><span>− ${money(t.savings)}</span></div>` : ''}
      <div class="sum__r"><span>Delivery</span><span class="${t.deliveryKnown ? '' : 'muted'}">${esc(t.deliveryLabel)}</span></div>
      <div class="sum__r total"><span>${t.deliveryKnown ? 'Total' : 'Total (excl. delivery)'}</span><span>${money(t.total)}</span></div>
    </div>`;
})(window.PL);
