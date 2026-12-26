/* Paramparik Life — storefront controller.
   Sections: boot · catalogue listing · search · cart UI · product modal · checkout · WhatsApp orders · routing. */
(function (PL) {
  const { $, $$, esc, money, icon, debounce, plural, reduceMotion } = PL.u;
  const { catalog: C, store: S, ui, config: cfg } = PL;
  const el = {
    hdr: $('#hdr'), grid: $('#grid'), cats: $('#cats'), tabs: $('#collectionTabs'), sort: $('#sortSelect'),
    filters: $('#activeFilters'), scrim: $('#scrim'), drawer: $('#drawer'), modal: $('#modal'), modalCard: $('#modalCard'), product: $('#product'), productScrim: $('#productScrim'),
    menu: $('#menu'), toasts: $('#toasts'), search: $('#search'), sInput: $('#searchInput'), sPanel: $('#searchPanel'),
    sClear: $('#searchClear'), cartCount: $('#cartCount'), wishCount: $('#wishCount'), cartbar: $('#cartbar'),
    home: $('#view-home'), checkout: $('#view-checkout'), pay: $('#view-pay'), track: $('#view-track'), notice: $('#view-notice'), lost: $('#view-lost'), foot: $('#footer'),
    syncNote: $('#syncNote')
  };
  const F = { cat: 'all', col: 'all', q: '', sort: 'featured' };
  let PD = null, view = 'home', drawerKind = null, lastFocus = null, submittingOrder = false;
  let tx = null, payingBusy = false; // the payment being checked on #/transaction
  let promoTimer = null, promoId = '', promoShown = false, promoBusy = false, promoChecked = false;

  /* ======================================================================
     Collections (tabs). Only claims that are configured / tagged in the data.
     ====================================================================== */
  const COLS = [
    { id: 'all', label: 'All Products' },
    { id: 'bestsellers', label: 'Bestsellers', tags: ['bestseller', 'bestsellers'] },
    { id: 'popular', label: 'Popular Products', tags: ['popular'] },
    { id: 'newArrivals', label: 'New Arrivals', tags: ['new', 'new arrival', 'new arrivals'] },
    { id: 'recommended', label: 'Recommended', tags: ['recommended'] },
    { id: 'savings', label: 'Top Savings' }
  ];
  const inCol = (p, id) => {
    if (id === 'all') return true;
    if (id === 'savings') return C.maxDiscount(p) > 0;
    const col = COLS.find((c) => c.id === id);
    return (cfg.collections[id] || []).includes(p.id) || (p.tags || []).some((t) => col.tags.includes(String(t).toLowerCase()));
  };
  const visibleCols = () => COLS.filter((c) => C.products.some((p) => inCol(p, c.id)));

  /* ======================================================================
     Boot / static sections
     ====================================================================== */
  function renderHero() {
    const stage = $('#heroStage');
    const imgs = (cfg.heroProducts || []).map((id, i) => ({ p: C.product(id), i })).filter((x) => x.p && x.p.image);
    const chosen = imgs.length ? imgs : C.products.filter((p) => p.image).slice(0, 3).map((p, i) => ({ p, i }));
    stage.innerHTML = chosen.length
      ? chosen.map(({ p, i }) => `<button type="button" class="hb hb--${i}" data-action="open-product" data-pid="${esc(p.id)}" aria-label="View ${esc(p.displayName)}"><img src="${esc(p.image)}" alt="${esc(p.displayName)}" fetchpriority="high"></button>`).join('')
      : `<div style="display:grid;place-items:center;height:100%"><img src="assets/brand/logo.png" alt="Paramparik Life" style="width:60%"></div>`;
    $('#heroMeta').innerHTML = `<li><b>${C.products.length}</b> products</li><li><b>${C.categories.length}</b> categories</li><li>Order on <b>WhatsApp</b></li>`;
  }

  function renderCats() {
    if (F.cat !== 'all' && !C.categories.some((c) => c.id === F.cat)) F.cat = 'all';
    const all = { id: 'all', name: 'All Products' };
    if (el.cats) el.cats.innerHTML = [all, ...C.categories].map((c) => {
      if (c.id === 'all') {
        return `<button type="button" class="cat ${F.cat === 'all' ? 'is-active' : ''}" role="tab" aria-selected="${F.cat === 'all'}" data-action="cat" data-cat="all">
          <span class="cat__img">${ui.catIcon('all')}</span><b>All Products</b></button>`;
      }
      return ui.catTile(c, F.cat === c.id);
    }).join('');
    $('#footCats').innerHTML = C.categories.map((c) => `<li><a href="#products" data-action="cat" data-cat="${esc(c.id)}">${esc(c.name)}</a></li>`).join('');
  }

  function renderContact() {
    const k = cfg.contact;
    const items = [];
    if (k.phone) items.push(`<li>${icon('phone')}<a href="tel:${esc(k.phone.replace(/\s/g, ''))}">${esc(k.phone)}</a></li>`);
    if (k.email) items.push(`<li>${icon('mail')}<a href="mailto:${esc(k.email)}">${esc(k.email)}</a></li>`);
    if (k.address) items.push(`<li>${icon('pin')}<span>${esc(k.address)}</span></li>`);
    if (k.hours) items.push(`<li>${icon('clock')}<span>${esc(k.hours)}</span></li>`);
    $('#contactList').innerHTML = items.join('');
    $('#footContact').innerHTML = items.join('');
    const soc = [['instagram', 'insta'], ['facebook', 'fb'], ['youtube', 'yt']].filter(([n]) => cfg.social[n]);
    $('#socialLinks').innerHTML = soc.map(([n, ic]) => `<a href="${esc(cfg.social[n])}" target="_blank" rel="noopener" aria-label="${n}">${icon(ic)}</a>`).join('');
    $('#year').textContent = new Date().getFullYear();
  }

  function renderSyncNote() {
    if (!el.syncNote) return;
    if (S.state.syncStatus === 'offline') {
      el.syncNote.hidden = false;
      el.syncNote.innerHTML = `${icon('info')}<span>Showing saved catalogue — live inventory sync is currently unavailable.</span>`;
    } else {
      el.syncNote.hidden = true;
      el.syncNote.innerHTML = '';
    }
  }

  /* ======================================================================
     Listing: filter · sort · render
     ====================================================================== */
  function listProducts() {
    let list = C.products.slice();
    if (F.cat !== 'all') list = list.filter((p) => p.categoryId === F.cat);
    if (F.col !== 'all') list = list.filter((p) => inCol(p, F.col));
    if (F.q) { const hits = searchProducts(F.q).map((h) => h.p); list = hits.filter((p) => list.includes(p)); }
    const by = {
      'price-asc': (a, b) => C.minPrice(a) - C.minPrice(b),
      'price-desc': (a, b) => C.minPrice(b) - C.minPrice(a),
      discount: (a, b) => C.maxDiscount(b) - C.maxDiscount(a),
      name: (a, b) => a.displayName.localeCompare(b.displayName)
    }[F.sort];
    if (by) list.sort(by);
    else if (F.col === 'savings') list.sort((a, b) => C.maxDiscount(b) - C.maxDiscount(a));
    return list;
  }

  function renderTabs() {
    const cols = visibleCols();
    if (!cols.some((c) => c.id === F.col)) F.col = 'all';
    el.tabs.innerHTML = cols.map((c) => `<button type="button" class="tab ${c.id === F.col ? 'is-active' : ''}" role="tab" aria-selected="${c.id === F.col}" data-action="col" data-col="${c.id}">${esc(c.label)}</button>`).join('');
  }

  function renderFilters(n) {
    const cat = C.categories.find((c) => c.id === F.cat);
    const pills = [];
    if (cat) pills.push(`<span class="fpill">${esc(cat.name)}<button type="button" data-action="clear-cat" aria-label="Clear category filter">${icon('close')}</button></span>`);
    if (F.q) pills.push(`<span class="fpill">Search: “${esc(F.q)}”<button type="button" data-action="clear-q" aria-label="Clear search">${icon('close')}</button></span>`);
    el.filters.innerHTML = `<span class="count">${plural(n, 'product')}</span>${pills.join('')}`;
  }

  function renderGrid({ animate = true } = {}) {
    const list = listProducts();
    renderFilters(list.length);
    el.grid.innerHTML = list.length
      ? list.map((p, i) => ui.card(p, animate ? i : 0)).join('')
      : ui.empty({
          ic: 'search',
          title: F.q ? `No results for “${F.q}”` : 'Nothing here yet',
          text: F.q ? 'Check the spelling or try a simpler word such as “oil”, “ghee”, “flour” or a Hindi name.' : 'There are no products in this selection right now.',
          cta: 'Show all products',
          action: 'reset-filters'
        });
  }

  function setCategory(id, { scroll = true } = {}) {
    F.cat = id; F.q = ''; el.sInput.value = ''; el.sClear.hidden = true;
    (el.cats ? $$('.cat', el.cats) : []).forEach((t) => {
      const on = t.dataset.cat === id; t.classList.toggle('is-active', on); t.setAttribute('aria-selected', on);
      if (on) t.scrollIntoView({ inline: 'center', block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' });
    });
    renderGrid(); if (scroll) goto('products');
  }

  function refreshCard(card, { flash } = {}) {
    const p = C.product(card.dataset.card); if (!p) return;
    const v = ui.chosen(p);
    card.classList.toggle('is-out', v ? !C.inStock(v) : !p.variants.some(C.inStock));
    card.querySelector('[data-slot=badge]').innerHTML = ui.badge(p, v);
    card.querySelector('[data-slot=pick]').innerHTML = ui.cardPick(p);
    const st = card.querySelector('[data-slot=stock]'); if (st) st.innerHTML = v ? ui.stockHint(v) : '';
    const pr = card.querySelector('[data-slot=price]'); pr.innerHTML = ui.cardPrice(p);
    if (flash) { pr.classList.remove('is-flash'); void pr.offsetWidth; pr.classList.add('is-flash'); }
    refreshAct(card, p, true);
  }
  function refreshAct(card, p, force) {
    const slot = card.querySelector('[data-slot=act]'); if (!slot) return;
    const v = ui.chosen(p); const q = v ? S.qty(p.id, v.id) : 0;
    const cap = v ? C.maxQty(v) : 0; const cur = slot.querySelector('.qty');
    if (!force && v && cur && q > 0 && cur.querySelector('[data-vid="' + v.id + '"]')) {
      const out = cur.querySelector('output'); out.textContent = q; out.classList.remove('tick'); void out.offsetWidth; out.classList.add('tick');
      cur.querySelector('[data-action=dec]').innerHTML = icon(q === 1 ? 'trash' : 'minus');
      cur.querySelector('[data-action=inc]').disabled = q >= cap;
    } else slot.innerHTML = ui.cardAction(p);
  }

  /* quantity dropdown on product cards: one open at a time, keyboard friendly */
  let qOpen = null; // { wrap, then }
  function openQty(btn, then) {
    const wrap = btn.closest('.qwrap'); if (!wrap) return;
    if (qOpen && qOpen.wrap === wrap && !then) return closeQty();
    closeQty(true);
    qOpen = { wrap, then };
    const menu = wrap.querySelector('.qmenu'); menu.classList.toggle('is-nudge', then === 'add');
    const r = btn.getBoundingClientRect(); const need = Math.min(320, menu.scrollHeight + 16);
    wrap.classList.toggle('is-up', window.innerHeight - r.bottom < need + 70 && r.top > need + 70);
    wrap.classList.add('is-open'); btn.setAttribute('aria-expanded', 'true');
    const card = wrap.closest('.card'); if (card) card.classList.add('is-picking');
    const target = menu.querySelector('.qopt.is-on') || menu.querySelector('.qopt:not([aria-disabled])') || menu.querySelector('.qopt');
    if (target) setTimeout(() => target.focus({ preventScroll: true }), 30);
  }
  function closeQty(silent) {
    if (!qOpen) return; const { wrap } = qOpen; qOpen = null;
    const btn = wrap.querySelector('.qpick'); const hadFocus = wrap.contains(document.activeElement);
    wrap.classList.remove('is-open', 'is-up'); if (btn) btn.setAttribute('aria-expanded', 'false');
    const card = wrap.closest('.card'); if (card) card.classList.remove('is-picking');
    if (!silent && btn && hadFocus) btn.focus({ preventScroll: true });
  }
  function pickSize(a, p) {
    const v = p && C.variant(p, a.dataset.vid); if (!v) return;
    if (!C.inStock(v)) return toast(`${v.label} is out of stock right now`);
    const then = qOpen && qOpen.then; const card = a.closest('[data-card]');
    closeQty(true); ui.selected[p.id] = v.id;
    if (card) { refreshCard(card, { flash: true }); const b = card.querySelector('.qpick'); if (b) b.focus({ preventScroll: true }); }
    if (then === 'add') {
      const cap = C.maxQty(v); if (S.qty(p.id, v.id) >= cap) return toast(`Only ${cap} available for ${p.displayName} · ${v.label}`);
      S.add(p.id, v.id, 1); flyToCart(card && card.querySelector('img'));
      toast(`${p.displayName} · ${v.label} added`, { label: 'View bag', fn: () => openDrawer('cart') });
    }
  }

  /* Product photo flies into the bag */
  function flyToCart(from) {
    const src = from && (from.matches('img') ? from : from.querySelector('img'));
    const bump = (t) => { t.classList.remove('pulse'); void t.offsetWidth; t.classList.add('pulse'); };
    const target = window.innerWidth < 900 && !el.cartbar.hidden ? $('.cartbar__btn') : $('.icon-btn--cart');
    if (!target) return;
    if (!src || reduceMotion() || !src.getBoundingClientRect().width) return bump(target);
    const a = src.getBoundingClientRect(), b = target.getBoundingClientRect();
    const ghost = document.createElement('img'); ghost.src = src.src; ghost.className = 'fly'; ghost.alt = '';
    const w = 68, h = 84, x0 = a.left + a.width / 2 - w / 2, y0 = a.top + a.height / 2 - h / 2;
    const tx = window.innerWidth < 900 ? b.left + 52 : b.left + b.width / 2, ty = b.top + b.height / 2;
    ghost.style.left = x0 + 'px'; ghost.style.top = y0 + 'px'; document.body.appendChild(ghost);
    const dx = tx - (x0 + w / 2), dy = ty - (y0 + h / 2);
    const anim = ghost.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.55}px,${dy * 0.55 - 70}px) scale(.7)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${dx}px,${dy}px) scale(.18)`, opacity: .35 }
    ], { duration: 700, easing: 'cubic-bezier(.45,.05,.4,1)' });
    anim.onfinish = () => { ghost.remove(); bump(target); };
    anim.oncancel = () => ghost.remove();
  }

  /* ======================================================================
     Search (supports Hindi / common name aliases from Project B)
     ====================================================================== */
  function searchProducts(q) {
    const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!toks.length) return [];
    return C.products.map((p) => {
      const name = p.displayName.toLowerCase();
      const hindi = (p.hindiName || '').toLowerCase();
      const desc = (p.description || '').toLowerCase();
      const hay = `${name} ${hindi} ${desc} ${p.category.toLowerCase()} ${p.variants.map((v) => v.label.toLowerCase()).join(' ')}`;
      if (!toks.every((t) => hay.includes(t))) return null;
      let score = 0;
      toks.forEach((t) => {
        if (name.startsWith(t)) score += 3;
        else if (name.includes(' ' + t)) score += 2;
        else if (name.includes(t)) score += 1.5;
        else if (hindi && hindi.includes(t)) score += 1.25;
        else score += 0.5;
      });
      return { p, score };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
  }

  function renderSearchPanel() {
    const q = el.sInput.value.trim(); el.sClear.hidden = !el.sInput.value;
    let html = '';
    if (!q) {
      if (S.state.recent.length) html += `<div class="sp__label">Recent searches <button type="button" data-action="clear-recent">Clear</button></div>
        <div class="sp__chips">${S.state.recent.map((r) => `<button type="button" class="chip" data-action="run-search" data-q="${esc(r)}">${icon('clock')}${esc(r)}</button>`).join('')}</div>`;
      html += `<div class="sp__label">Browse categories</div><div class="sp__chips">${C.categories.map((c) => `<button type="button" class="chip" data-action="cat" data-cat="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>`;
    } else {
      const hits = searchProducts(q); const toks = q.toLowerCase().split(/\s+/);
      const cats = C.categories.filter((c) => toks.every((t) => c.name.toLowerCase().includes(t)));
      if (cats.length) html += `<div class="sp__label">Categories</div>` + cats.map((c) => `<button type="button" class="sp__row" data-action="cat" data-cat="${esc(c.id)}">
          <span class="sp__thumb">${icon('leaf')}</span><span class="sp__t"><b>${PL.u.highlight(c.name, q)}</b><small>${plural(c.count, 'product')}</small></span>${icon('chev')}</button>`).join('');
      if (hits.length) {
        html += `<div class="sp__label">Products</div>` + hits.slice(0, 6).map(({ p }) => {
          return `<button type="button" class="sp__row" data-action="open-product" data-pid="${esc(p.id)}" data-from-search="1">
            <span class="sp__thumb">${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : icon('leaf')}</span>
            <span class="sp__t"><b>${PL.u.highlight(p.displayName, q)}</b><small>${esc(p.category)} · ${p.variants.map((x) => esc(x.label)).join(', ')}</small></span>
            <span class="sp__p">${p.variants.length > 1 ? 'from ' : ''}${money(C.minPrice(p))}</span></button>`;
        }).join('');
        html += `<button type="button" class="sp__row" data-action="search-all" style="justify-content:center;color:var(--ink-green);font-weight:600;margin-top:4px">See all ${plural(hits.length, 'result')} ${icon('arrow')}</button>`;
      }
      if (!hits.length && !cats.length) html = `<div class="sp__empty"><b>No results for “${esc(q)}”</b><span class="muted">Try “oil”, “ghee”, “flour” or a pack size like “500 ml”.</span>
        <div class="sp__chips" style="justify-content:center;margin-top:12px">${C.categories.slice(0, 4).map((c) => `<button type="button" class="chip" data-action="cat" data-cat="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div></div>`;
    }
    el.sPanel.innerHTML = html;
  }
  const openSearch = () => { renderSearchPanel(); el.sPanel.hidden = false; el.sInput.setAttribute('aria-expanded', 'true'); };
  const closeSearch = () => { el.sPanel.hidden = true; el.sInput.setAttribute('aria-expanded', 'false'); };
  function searchAll(q) {
    q = (q || el.sInput.value).trim(); if (!q) return;
    S.addRecent(q); F.q = q; F.cat = 'all'; F.col = 'all'; el.sInput.value = q;
    renderTabs(); renderCats(); renderGrid(); closeSearch(); el.sInput.blur(); goto('products');
  }

  /* ======================================================================
     Layers: drawer · modal · menu · toasts · scroll-lock
     ====================================================================== */
  const anyLayer = () => !el.drawer.hidden || !el.modal.hidden || !el.menu.hidden || !!PD;
  const syncLock = () => {
    const on = anyLayer(); const b = document.body;
    if (on === b.classList.contains('is-locked')) return;
    // Hiding the page's scrollbar must not make the page wider: keep its width free while locked.
    if (on) b.style.setProperty('--sbw', window.innerWidth - document.documentElement.clientWidth + 'px');
    b.classList.toggle('is-locked', on);
  };

  function openDrawer(kind) {
    closeMenu(true); closeSearch(); drawerKind = kind; lastFocus = document.activeElement;
    el.scrim.classList.remove('is-out'); el.drawer.classList.remove('is-out', 'is-ready');
    el.scrim.hidden = false; el.drawer.hidden = false; renderDrawer(); syncLock();
    setTimeout(() => el.drawer.classList.add('is-ready'), 450);
    const x = $('[data-action=close-drawer]', el.drawer); if (x) x.focus({ preventScroll: true });
  }
  function closeDrawer(instant) {
    if (el.drawer.hidden) return;
    const done = () => { el.drawer.hidden = true; el.scrim.hidden = true; drawerKind = null; syncLock(); if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true }); };
    if (instant || reduceMotion()) return done();
    el.drawer.classList.add('is-out'); el.scrim.classList.add('is-out'); setTimeout(done, 260);
  }
  function renderDrawer() {
    if (el.drawer.hidden) return;
    const keep = $('.dr__body', el.drawer); const top = keep ? keep.scrollTop : 0;
    if (drawerKind === 'cart') {
      const t = S.totals();
      el.drawer.setAttribute('aria-label', 'Shopping bag');
      el.drawer.innerHTML = `<div class="dr__head"><h3>Your bag<small>${t.count ? plural(t.count, 'item') : ''}</small></h3>
          <button class="icon-btn" data-action="close-drawer" aria-label="Close bag">${icon('close')}</button></div>
        <div class="dr__body">${t.count ? t.lines.map((l) => ui.line(l)).join('') : ui.empty({ ic: 'bag', title: 'Your bag is empty', text: 'Add something natural and good for you.', cta: 'Shop Now', action: 'drawer-shop' })}</div>
        ${t.count ? `<div class="dr__foot">${ui.freeBar(t)}${ui.summary(t)}<button class="btn btn--primary btn--lg btn--block" data-action="checkout">Proceed to Checkout ${icon('arrow')}</button>
          <p class="dr__note">You'll place your order by sending a WhatsApp message.</p></div>` : ''}`;
    } else {
      const items = S.state.wish.map(C.product).filter(Boolean);
      el.drawer.setAttribute('aria-label', 'Wishlist');
      el.drawer.innerHTML = `<div class="dr__head"><h3>Wishlist<small>${items.length ? plural(items.length, 'item') : ''}</small></h3>
          <button class="icon-btn" data-action="close-drawer" aria-label="Close wishlist">${icon('close')}</button></div>
        <div class="dr__body">${items.length ? items.map((p) => { const v = ui.selVariant(p); if (!v) return ''; return `<div class="line">
            <div class="line__img" data-action="open-product" data-pid="${esc(p.id)}">${ui.img(p)}</div>
            <div class="line__t"><div class="line__name" data-action="open-product" data-pid="${esc(p.id)}">${esc(p.displayName)}</div>
              <div class="line__var">${esc(v.label)} · ${money(v.price)}</div>
              <div class="line__row">${C.inStock(v) ? `<button class="btn btn--secondary" style="height:38px;padding:0 16px;font-size:13.5px" data-action="add" data-pid="${esc(p.id)}" data-vid="${esc(v.id)}" data-quiet="1">${icon('plus')} Add to bag</button>` : `<span class="stock-hint is-out">Out of stock</span>`}</div>
              <button type="button" class="line__rm" data-action="wish" data-pid="${esc(p.id)}">${icon('trash')} Remove</button></div></div>`; }).join('')
          : ui.empty({ ic: 'heart', title: 'Your wishlist is empty', text: 'Tap the heart on any product to save it here.', cta: 'Discover products', action: 'drawer-shop' })}</div>`;
    }
    const body = $('.dr__body', el.drawer); if (body) body.scrollTop = top;
  }

  let modalTimer = 0;
  function openModal(html) {
    clearTimeout(modalTimer); closeSearch(); lastFocus = document.activeElement;
    el.modal.classList.remove('is-out'); el.modalCard.innerHTML = html; el.modal.hidden = false; el.modalCard.scrollTop = 0; syncLock();
    const x = $('.modal__x', el.modalCard); if (x) x.focus({ preventScroll: true });
  }
  function closeModal(instant) {
    clearTimeout(promoTimer); promoTimer = null;
    if (el.modal.hidden) return; clearTimeout(modalTimer);
    const done = () => { el.modal.hidden = true; el.modalCard.innerHTML = ''; syncLock(); if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true }); };
    if (instant || reduceMotion()) return done();
    el.modal.classList.add('is-out'); modalTimer = setTimeout(done, 230);
  }
  const dialog = (title, body, acts = '') => openModal(`<button class="modal__x" data-action="close-modal" aria-label="Close">${icon('close')}</button><div class="dlg"><h3>${esc(title)}</h3>${body}${acts ? `<div class="acts">${acts}</div>` : ''}</div>`);

  function openMenu() {
    closeSearch(); lastFocus = document.activeElement;
    el.menu.innerHTML = `<div class="menu__head"><img src="assets/brand/logo.png" alt="Paramparik Life"><button class="icon-btn" data-action="close-menu" aria-label="Close menu">${icon('close')}</button></div>
      <a href="#/" data-nav="top">Home ${icon('chev')}</a><a href="#products" data-nav="products">Shop ${icon('chev')}</a>
      <a href="#about" data-nav="about">About Us ${icon('chev')}</a>
      <a href="#contact" data-nav="contact">Contact ${icon('chev')}</a>
      <a href="#/track" data-action="goto-track">Track Order ${icon('chev')}</a><hr>
      <button class="m-link" data-action="open-wishlist">Wishlist <span class="muted">${S.state.wish.length || ''}</span></button>
      <button class="m-link" data-action="open-account">Your saved details ${icon('chev')}</button>
      <button class="m-link" data-action="share-store">Share store link ${icon('copy')}</button>
      <button class="m-link" data-action="contact-wa" style="color:var(--wa-text)">Chat on WhatsApp ${icon('wa')}</button>`;
    dress(el.menu); el.scrim.classList.remove('is-out'); el.scrim.hidden = false; el.menu.hidden = false; syncLock();
  }
  function closeMenu(instant) { if (el.menu.hidden) return; el.menu.hidden = true; if (el.drawer.hidden) el.scrim.hidden = true; syncLock(); }

  function toast(msg, action, bad) { // `bad`: nothing went right, so no green tick
    while (el.toasts.children.length > 1) el.toasts.firstChild.remove();
    const t = document.createElement('div'); t.className = 'toast' + (bad ? ' toast--bad' : '');
    t.innerHTML = `<span class="toast__ic">${icon(bad ? 'info' : 'check')}</span><span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
    if (action) t.querySelector('button').addEventListener('click', () => { action.fn(); gone(); });
    el.toasts.appendChild(t);
    const gone = () => { t.classList.add('is-out'); setTimeout(() => t.remove(), 280); };
    setTimeout(gone, action ? 3600 : 2400);
  }
  PL.toast = toast;

  /* ======================================================================
     Store state sync
     ====================================================================== */
  function syncCartUI(ev) {
    const t = S.totals();
    el.cartCount.textContent = t.count > 99 ? '99+' : t.count; el.cartCount.hidden = !t.count;
    document.body.classList.toggle('has-cart', t.count > 0);
    el.cartbar.hidden = !t.count || view === 'admin';
    $('#cbItems').textContent = plural(t.count, 'item'); $('#cbTotal').textContent = money(t.subtotal);
    if (ev && ev.delta > 0) { el.cartCount.classList.remove('bump'); void el.cartCount.offsetWidth; el.cartCount.classList.add('bump'); }
    if (ev && ev.pid) $$(`[data-card="${ev.pid}"]`).forEach((card) => { const p = C.product(ev.pid); if (p) refreshAct(card, p); });
    else $$('[data-card]').forEach((card) => refreshCard(card));
    if (drawerKind === 'cart') renderDrawer();
    if (PD) renderPdBuy();
    if (view === 'checkout' && !$('#coForm .sent')) updateCheckoutAside();
  }
  function syncWishUI() {
    const n = S.state.wish.length; el.wishCount.textContent = n; el.wishCount.hidden = !n;
    $$('.wish').forEach((b) => { const on = S.isWish(b.dataset.pid); b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on); });
    if (drawerKind === 'wishlist') renderDrawer();
  }
  S.subscribe((ev) => {
    if (ev.type === 'cart') { syncCartUI(ev); if (!lastDone.get()) lastDone.set(null); } // a changed bag is a new order, even if it ends up the same
    else if (ev.type === 'wish') syncWishUI();
    else if (ev.type === 'catalog') {
      renderHero(); renderCats(); renderTabs(); renderGrid({ animate: false }); renderSyncNote();
      if (PD && C.product(PD.pid)) renderPdBuy();
      if (view === 'checkout' && !$('.sent,.fin', el.checkout)) updateCheckoutAside();
    } else if (ev.type === 'settings') {
      renderContact();
      if (view === 'checkout' && !$('.sent,.fin', el.checkout)) renderCheckout();
    } else if (ev.type === 'sync') {
      renderSyncNote();
    }
  });

  /* ======================================================================
     Product details drawer (its own layer, attached to the right edge of the window)
     ====================================================================== */
  // PD itself is declared with the layers above: { pid, vid, qty } — vid is null until a size is picked (one-size products start picked)
  const brandNote = () => 'Made with care by ' + cfg.brand.name + '. We bring thoughtfully produced products inspired by traditional ingredients and a natural approach to everyday living.';
  const paras = (t) => String(t || '').split(/\n\s*\n|\n/).map((x) => x.trim()).filter(Boolean).map((x) => `<p>${esc(x)}</p>`).join('');
  const PD_OUT = 420; // ms — a little longer than the closing transition in the stylesheet
  let pdTimer = 0, pdFrom = null, pdFromPid = null;
  function closeProduct(instant) {
    if (!PD) { if (instant && !el.product.hidden) hideProduct(); return; }
    PD = null; closeQty(true); syncLock(); // the page is usable again at once, while the drawer slides away
    el.product.classList.remove('is-open'); el.productScrim.classList.remove('is-open');
    const back = pdFrom && pdFrom.isConnected ? pdFrom : $(`[data-card="${CSS.escape(pdFromPid)}"] .card__media`, el.grid);
    if (back) back.focus({ preventScroll: true });
    clearTimeout(pdTimer);
    if (instant || reduceMotion()) return hideProduct();
    pdTimer = setTimeout(hideProduct, PD_OUT);
  }
  function hideProduct() {
    clearTimeout(pdTimer); el.product.classList.remove('is-open'); el.productScrim.classList.remove('is-open');
    el.product.hidden = true; el.productScrim.hidden = true; el.product.innerHTML = '';
  }
  function openProduct(pid, vid) {
    const p = C.product(pid); if (!p || !p.variants.length) return;
    const wasOpen = !!PD; const a = document.activeElement;
    if (!wasOpen) { pdFrom = a && a !== document.body && !el.product.contains(a) ? a : null; pdFromPid = pid; }
    clearTimeout(pdTimer); closeSearch(); closeQty(true); // a drawer still on its way out turns round and comes back
    const sel = C.variant(p, vid) || ui.chosen(p);
    PD = { pid, vid: sel ? sel.id : null, qty: 1 }; if (sel) ui.selected[pid] = sel.id;
    const on = S.isWish(pid);
    const details = (p.details || []).filter((x) => x && x.value);
    const related = C.products.filter((x) => x.categoryId === p.categoryId && x.id !== p.id).slice(0, 6);
    let n = 0; const step = () => `style="--n:${n++}"`; // order in which the parts appear
    el.product.innerHTML = `<button type="button" class="pds__x" data-action="close-product" aria-label="Close product details">${icon('close')}</button>
      <div class="pd ${wasOpen ? 'is-swap' : ''}">
        <div class="pd__media"><button type="button" class="wish ${on ? 'is-on' : ''}" data-action="wish" data-pid="${esc(p.id)}" aria-label="Toggle wishlist" aria-pressed="${on}">${icon('heart')}</button>${ui.img(p, null, true)}</div>
        <div class="pd__info">
          <div class="pd__in" ${step()}><span class="pd__cat">${esc(p.category)}</span><h2 id="pdTitle">${esc(p.displayName)}</h2>${p.hindiName ? `<p class="pd__alias">${esc(p.hindiName)}</p>` : ''}${p.intro ? `<p class="pd__intro">${esc(p.intro)}</p>` : ''}</div>
          <div id="pdBuy" class="pd__in" ${step()}></div>
          ${p.description ? `<section class="pd__sec pd__in" ${step()}><h3 class="lbl">About this product</h3><div class="pd__desc">${paras(p.description)}</div></section>` : ''}
          ${details.length ? `<section class="pd__sec pd__in" ${step()}><h3 class="lbl">Ingredients &amp; product information</h3><dl class="info info--l">${details.map((x) => x.label ? `<div><dt>${esc(x.label)}</dt><dd>${esc(x.value)}</dd></div>` : `<div class="info__full"><dd>${esc(x.value)}</dd></div>`).join('')}</dl></section>` : ''}
          <section class="pd__sec pd__in" ${step()}><h3 class="lbl">Product details</h3><dl class="info" id="pdInfo" style="margin:0"></dl></section>
          <div class="pd__brand pd__in" ${step()}>${icon('leaf')}<p>${esc(brandNote())}</p></div>
          ${related.length ? `<div class="pd__rel pd__in" ${step()}><h3>More from ${esc(p.category)}</h3><div class="rel">${related.map((r) => ui.card(r, 0)).join('')}</div></div>` : ''}
        </div>
        <div class="pd__bar" id="pdBar"></div>
      </div>`;
    renderPdBuy();
    el.product.hidden = false; el.productScrim.hidden = false; syncLock();
    void el.product.offsetWidth; // start from the closed position, then move
    el.product.classList.add('is-open'); el.productScrim.classList.add('is-open');
    $('.pds__x', el.product).focus({ preventScroll: true });
  }
  function renderPdBuy() {
    if (!PD || !$('#pdBuy')) return;
    const p = C.product(PD.pid);
    if (!p) return closeProduct();
    const v = PD.vid ? C.variant(p, PD.vid) : null; const multi = p.variants.length > 1;
    const avail = v ? C.inStock(v) : false;
    const cap = v ? Math.max(1, C.maxQty(v)) : 1;
    if (PD.qty > cap) PD.qty = cap;
    const inCart = v ? S.qty(p.id, v.id) : 0;
    const priceHtml = v ? `<div class="price"><span class="price__now">${money(v.price)}</span>${ui.mrpBits(v)}</div>`
      : `<div class="price price--from"><span class="price__from">From</span><span class="price__now">${money(C.minPrice(p))}</span></div>`;
    // The buttons are redrawn on every change: give the keyboard focus back to the same one.
    const act = document.activeElement; const had = act && $('#pdBar').contains(act) ? act.dataset.action : null;
    $('#pdBuy').innerHTML = `
      <div class="pd__price" aria-live="polite">${priceHtml}${v ? `<span class="pd__per">for ${esc(v.label)}</span>` : ''}</div>
      ${v && ui.stockHint(v) ? `<div style="margin-top:8px">${ui.stockHint(v)}</div>` : ''}
      ${multi ? `<div class="pd__q"><span class="lbl" id="pdQl">Select quantity</span><div class="qlist" role="listbox" aria-labelledby="pdQl">${ui.qopts(p, v && v.id, 'pd-size')}</div></div>`
        : `<div class="pd__q"><span class="lbl">Quantity</span><div class="qpick qpick--one qpick--lg"><span class="qpick__v">${esc(p.variants[0].label)}</span></div></div>`}`;
    $('#pdBar').innerHTML = `
      <div class="pd__buy">
        ${!v ? `<button type="button" class="btn btn--primary btn--lg" data-action="pd-need-size">${icon('bag')} Select a quantity</button>`
          : avail ? `<div class="qty qty--light" role="group" aria-label="Number of packs">
          <button type="button" data-action="pd-dec" aria-label="One pack fewer" ${PD.qty <= 1 ? 'disabled' : ''}>${icon('minus')}</button>
          <output aria-live="polite">${PD.qty}</output>
          <button type="button" data-action="pd-inc" aria-label="One pack more" ${PD.qty + inCart >= cap ? 'disabled' : ''}>${icon('plus')}</button>
        </div>
        <button type="button" class="btn btn--primary btn--lg" data-action="pd-add" ${inCart >= cap ? 'disabled' : ''}>${inCart >= cap ? 'Max stock in bag' : `${icon('bag')} Add to Cart · ${money(v.price * PD.qty)}`}</button>`
          : `<button type="button" class="btn btn--out btn--lg btn--block" disabled>Out of stock</button>`}
      </div>
      ${inCart ? `<div class="pd__incart">${icon('check')} ${inCart} × ${esc(v.label)} in your bag · <button type="button" data-action="open-cart" style="text-decoration:underline">View bag</button></div>` : ''}`;
    if (had) { const b = $(`[data-action="${had}"]:not(:disabled)`, el.product) || $('.pd__buy button:not(:disabled)', el.product); if (b) b.focus({ preventScroll: true }); }
    $('#pdInfo').innerHTML = `<div><dt>Brand</dt><dd>${esc(p.brand)}</dd></div><div><dt>Category</dt><dd>${esc(p.category)}</dd></div>
      ${v ? `<div><dt>Selected quantity</dt><dd>${esc(v.label)}</dd></div>` : ''}${multi ? `<div><dt>Available sizes</dt><dd>${p.variants.map((x) => esc(x.label)).join(' · ')}</dd></div>` : ''}
      ${v && C.discountPct(v) ? `<div><dt>MRP</dt><dd>${money(v.mrp)}</dd></div>` : ''}`;
  }

  /* ======================================================================
     Account (saved details), policies, share link, WhatsApp contact
     ====================================================================== */
  function openAccount() {
    closeMenu(true); const P = S.state.profile;
    openModal(`<button class="modal__x" data-action="close-modal" aria-label="Close">${icon('close')}</button><form class="dlg" id="acctForm" novalidate>
      <h3>Your saved details</h3><p>Saved only on this device to speed up checkout. We don't ask you to create an account.</p>
      <div class="fields"><div class="field"><label for="a_name">Full name</label><input id="a_name" autocomplete="name" value="${esc(P.name || '')}"></div>
      <div class="field"><label for="a_phone">WhatsApp mobile number</label><div class="phone"><span>+91</span><input id="a_phone" inputmode="numeric" maxlength="10" autocomplete="tel-national" value="${esc(P.phone || '')}"></div></div></div>
      <div class="acts"><button class="btn btn--primary" type="submit">Save details</button>${P.name || P.phone ? '<button class="btn btn--secondary" type="button" data-action="forget-profile">Clear saved details</button>' : ''}</div></form>`);
  }
  const POLICY_NAMES = { privacy: 'Privacy Policy', terms: 'Terms & Conditions', delivery: 'Delivery Policy', refund: 'Return & Refund Policy', cancellation: 'Cancellation Policy', shop: 'Shop Policy' };
  function openPolicy(kind) {
    const txt = (cfg.policies && cfg.policies[kind]) || '';
    dialog(POLICY_NAMES[kind] || 'Policy', txt ? `<div style="white-space:pre-line;color:var(--ink2);max-height:50vh;overflow:auto">${esc(txt)}</div>`
      : `<p>This policy will be published here soon. For any questions in the meantime, please message us on WhatsApp.</p>`);
  }
  const waNumber = () => {
    const raw = String(cfg.whatsapp.number || '').trim();
    if (!raw) return '';
    if (PL.validateWhatsApp) {
      const check = PL.validateWhatsApp(raw, '91');
      return check.valid ? check.normalized : '';
    }
    return raw.replace(/\D/g, '');
  };
  function contactWhatsApp() {
    closeMenu(true);
    const n = waNumber();
    if (!n) return setupNotice('');
    window.open(`https://wa.me/${n}?text=${encodeURIComponent('Hello ' + cfg.brand.name + ', I would like to know more about your products.')}`, '_blank');
  }
  async function shareStore() {
    closeMenu(true);
    const shareUrl = location.href.split('#')[0];
    if (navigator.share) {
      try {
        await navigator.share({ title: cfg.brand.name, text: `Shop natural essentials from ${cfg.brand.name} on WhatsApp:`, url: shareUrl });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    copyText(shareUrl, 'Store link copied!');
  }
  function setupNotice(message) {
    dialog('WhatsApp number not set up yet',
      `<div class="setup">${icon('info')}<div>The business WhatsApp number hasn't been configured yet. Set it in <b>Store Admin → Settings</b> (<code>#/admin</code>) or in <code>js/config.js</code>.</div></div>
       ${message ? `<span class="lbl">Your order message is ready</span><div class="preview">${esc(message)}</div>` : ''}`,
      message ? `<button class="btn btn--secondary" data-action="copy-msg">${icon('copy')} Copy order message</button><button class="btn btn--ghost" data-action="test-wa">Open WhatsApp (choose a chat)</button>` : '');
    PL._lastMsg = message;
  }

  /* ======================================================================
     WhatsApp order message + backend submission seam
     ====================================================================== */
  PL.orders = {
    buildMessage(o) {
      const L = [];
      L.push('*PARAMPARIK LIFE — NEW ORDER*');
      if (o.orderId) L.push(`*Order ID:* ${o.orderId}`);
      L.push(`*Mode:* ${o.mode || 'Home Delivery'}`, '');
      L.push(`*Customer Name:* ${o.customer.name}`, `*WhatsApp Number:* +91 ${o.customer.phone}`);
      if ((o.mode || 'Home Delivery') === 'Home Delivery') {
        L.push('*Delivery Address:*');
        L.push(`${o.customer.flat}, ${o.customer.address}`, `${o.customer.area}, ${o.customer.city}`, `${o.customer.state} – ${o.customer.pin}`);
      } else if (cfg.contact.address) {
        L.push(`*Store Pickup Address:* ${cfg.contact.address}`);
      }
      if (o.customer.pinnedLocation && o.customer.pinnedLocation.mapsUrl) {
        if (o.customer.pinnedLocation.nearLocation) L.push(`*Near Location:* ${o.customer.pinnedLocation.nearLocation}`);
        L.push(`*Exact Pin:* ${o.customer.pinnedLocation.mapsUrl}`);
        if ((o.mode || 'Home Delivery') === 'Home Delivery' && PL.maps) {
          L.push(`*Route (Store → House):* ${PL.maps.directionsUrl(cfg.storeLocation, cfg.contact.address, o.customer.pinnedLocation.lat, o.customer.pinnedLocation.lng)}`);
        }
      }
      L.push('', '*ORDER ITEMS:*');
      o.lines.forEach((l, i) => {
        L.push(`${i + 1}. *${l.product.name}*`, `   Variant: ${l.variant.label}`, `   Quantity: ${l.qty}`,
          `   Unit Price: ${money(l.unit)}`, `   Line Total: ${money(l.line)}`, '');
      });
      const t = o.totals;
      L.push(`*Subtotal:* ${money(t.subtotal)}`);
      L.push(`*Delivery Charge:* ${t.deliveryKnown ? (t.delivery === 0 ? ((o.mode === 'Store Pickup') ? 'Free (Store Pickup)' : 'Free') : money(t.delivery)) : 'To be confirmed'}`);
      L.push(`*Final Total:* ${money(t.total)}${t.deliveryKnown ? '' : ' (excluding delivery)'}`, '');
      L.push(`*Customer Instructions:* ${o.instructions || 'None'}`);
      if (o.payment) {
        L.push('');
        if (o.payment.method === 'upi') L.push(`*Payment Status:* UPI payment — ${money(o.payment.amount)} (verification pending)`);
        else L.push('*Payment Status:* Not paid yet — verification pending, please share payment details');
      }
      return L.join('\n');
    },
    async submit(order) {
      // Persist & recompute totals on the backend first (authoritative DB pricing).
      if (PL.api) {
        try {
          const res = await PL.api.createOrder({
            requestId: order.requestId,
            mode: order.mode || 'Home Delivery',
            payment: { method: order.payment ? order.payment.method : 'later', ref: order.payment ? order.payment.ref : '' },
            instructions: order.instructions || '',
            customer: {
              name: order.customer.name,
              phone: order.customer.phone,
              address: order.customer.address || '',
              flat: order.customer.flat || '',
              area: order.customer.area || '',
              city: order.customer.city || '',
              state: order.customer.state || '',
              pin: order.customer.pin || '',
              pinnedLocation: order.customer.pinnedLocation || null
            },
            items: order.lines.map((l) => ({
              productId: l.product.id,
              variantId: l.variant.id,
              qty: l.qty
            }))
          });
          if (!res.order || !res.order.orderId) throw Object.assign(new Error('unreadable answer'), { status: 0, offline: true }); // e.g. a Wi-Fi sign-in page
          return this.placed(res.order, order);
        } catch (err) {
          // Business validation / stock conflict errors must STOP checkout honestly, and so must an order that wasn't confirmed.
          // When the server couldn't be reached, the customer may still choose to send the order by WhatsApp themselves.
          if (!(err.status >= 400 && err.status < 500)) err.handoff = this.handoff(order);
          throw err;
        }
      }
      return this.handoff(order);
    },
    // What the store recorded, in the form the confirmation uses
    placed(srv, order) {
      const n = waNumber();
      const url = srv.whatsappUrl || (n ? `https://wa.me/${n}?text=${encodeURIComponent(srv.whatsappMessage || '')}` : '');
      return { ok: Boolean(url), saved: true, orderId: srv.orderId, serverOrder: srv, message: srv.whatsappMessage || this.buildMessage(Object.assign({}, order, { orderId: srv.orderId })), url };
    },
    // The order as a WhatsApp message only: nothing is saved, and it never says that anything was paid.
    handoff(order) {
      const unpaid = Object.assign({}, order, { payment: { method: 'later' } });
      const message = this.buildMessage(unpaid); const n = waNumber();
      return n ? { ok: true, saved: false, message, order: unpaid, url: `https://wa.me/${n}?text=${encodeURIComponent(message)}` } : { ok: false, saved: false, message, order: unpaid };
    }
  };

  /* ======================================================================
     Checkout
     ====================================================================== */
  const STATES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];
  let draft = {};
  const orderMode = () => {
    if (!cfg.pickup || !cfg.pickup.enabled) return 'Home Delivery';
    return draft.mode === 'Store Pickup' ? 'Store Pickup' : 'Home Delivery';
  };
  const fld = ({ id, label, opt, type = 'text', ph = '', ac = '', cls = '', tag = 'input', extra = '' }) => {
    const val = esc(draft[id] != null ? draft[id] : (S.state.profile[id] || ''));
    const ctl = tag === 'textarea' ? `<textarea id="f_${id}" name="${id}" placeholder="${esc(ph)}" autocomplete="${ac}" ${extra}>${val}</textarea>`
      : tag === 'select' ? `<select id="f_${id}" name="${id}" autocomplete="${ac}"><option value="">Select state</option>${STATES.map((s) => `<option ${s === (draft[id] || S.state.profile[id]) ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>`
      : id === 'phone' ? `<div class="phone"><span>+91</span><input id="f_${id}" name="${id}" type="tel" inputmode="numeric" placeholder="98765 43210" autocomplete="tel-national" value="${val}"></div>`
      : `<input id="f_${id}" name="${id}" type="${type}" placeholder="${esc(ph)}" autocomplete="${ac}" value="${val}" ${extra}>`;
    return `<div class="field ${cls}" data-f="${id}"><label for="f_${id}">${label}${opt ? ' <i>(optional)</i>' : ''}</label>${ctl}<div class="err" role="alert"></div></div>`;
  };

  /* ---------------- UPI payment ---------------- */
  const upiCfg = () => (cfg.payment && cfg.payment.upi) || {};
  const biz = () => cfg.business || {};
  const upiAllowed = () => biz().payUpi !== false; const laterAllowed = () => biz().payLater !== false;
  const upiVpa = () => String(upiCfg().vpa || '').trim();
  const upiOn = () => upiAllowed() && /^[\w.\-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(String(upiCfg().vpa || '').trim());
  const payMethod = () => { const want = draft.pay || (upiOn() ? 'upi' : 'later'); return want === 'upi' ? (upiAllowed() ? 'upi' : 'later') : laterAllowed() ? 'later' : 'upi'; };
  const isMobile = /Android|iP(hone|ad|od)/i.test(navigator.userAgent);
  const newRef = () => 'PL' + Date.now().toString(36).toUpperCase().slice(-6);
  // Standard NPCI UPI intent. We never guess or enumerate installed UPI apps: the OS lets the customer choose.
  function upiLink(amount, ref) {
    const u = upiCfg();
    const q = [['pa', String(u.vpa).trim()], ['pn', u.payeeName || cfg.brand.name], ['am', Number(amount).toFixed(2)], ['cu', 'INR'], ['tr', String(ref || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 35)], ['tn', 'Order ' + (ref || '')]];
    if (u.merchantCode) q.push(['mc', u.merchantCode]);
    return 'upi://pay?' + q.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  }
  /* ---------------- Slide to Place Order (js/slide.js) ----------------
     One control for the phone bar and one for the desktop column; CSS shows one of them, and both always say the same.
     They are kept across re-renders, so a stock refresh can't interrupt a drag or lose the "processing" state. */
  const slides = ['bar', 'side'].map(() => PL.slide({
    label: 'Slide to Place Order', tapLabel: 'Tap to Place Order', altLabel: 'Can’t slide? Tap to order instead', backLabel: 'Use the slider instead', onConfirm: () => placeOrder()
  }));
  const setSlides = (state, info) => slides.forEach((x) => x.set(state, info));
  const slideTotals = (t) => slides.forEach((x) => x.update({ amount: money(t.total), note: t.deliveryKnown ? '' : 'excl. delivery' }));
  function mountSlides(t) {
    $$('[data-slide]', el.checkout).forEach((slot) => slot.append(slides[slot.dataset.slide === 'bar' ? 0 : 1].el));
    slideTotals(t);
  }
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));

  /* One id per checkout attempt. The same order sent again (lost connection, second swipe, reload) carries the same id, so the
     server answers with the order it already has. Changing the bag or the details makes it a new attempt. */
  const REQ = 'pl.order.request.v1'; const REQ_LIFE = 30 * 60000;
  const session = {
    get() { try { return JSON.parse(sessionStorage.getItem(REQ)); } catch (e) { return this.kept || null; } },
    set(v) { this.kept = v; try { if (v) sessionStorage.setItem(REQ, JSON.stringify(v)); else sessionStorage.removeItem(REQ); } catch (e) { /* private mode: kept in memory */ } }
  };
  function requestId(d, t) {
    const what = JSON.stringify([d.mode, d.name, d.phone, d.address, d.flat, d.area, d.city, d.state, d.pin, d.pinnedLocation && [d.pinnedLocation.lat, d.pinnedLocation.lng], d.instructions, t.lines.map((l) => [l.product.id, l.variant.id, l.qty])]);
    const old = session.get(); if (old && old.what === what && Date.now() - old.at < REQ_LIFE) return old.id;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
    session.set({ id, what, at: Date.now() }); return id;
  }

  function explainInner(t) {
    const m = payMethod();
    const note = cfg.delivery.note && orderMode() === 'Home Delivery' && t.delivery !== 0 ? `<br><span class="muted">${esc(cfg.delivery.note)}</span>` : '';
    if (m === 'upi') {
      return `${icon('info')}<div><b>How paying works.</b> Sliding to the end places your order. The next screen lets you pay <b>${money(t.total)}</b>${t.deliveryKnown ? '' : ' (delivery charges, if any, are confirmed separately)'} ${gateway().enabled ? 'on a secure payment page' : 'with any UPI app, with the amount filled in'}. We then check your payment by ourselves and tell you when it has arrived.${note}</div>`;
    }
    return `${icon('wa')}<div><b>How ordering works.</b> Sliding to the end places your order. The next screen opens WhatsApp with your message ready. Press <b>Send</b> there so we can confirm delivery and payment with you.${note}</div>`;
  }

  function payPanel() {
    const m = payMethod();
    const opt = (v, ic, title, sub) => `<label class="payopt ${m === v ? 'is-on' : ''}"><input type="radio" name="pay" value="${v}" ${m === v ? 'checked' : ''}><span class="payopt__ic">${icon(ic)}</span><span class="payopt__t"><b>${title}</b><small>${sub}</small></span></label>`;
    return `<section class="panel"><h2>Payment</h2><div class="payopts">
      ${!upiAllowed() ? '' : opt('upi', 'bolt', 'Pay with a UPI app', 'Google Pay, PhonePe, Paytm, BHIM or any UPI app — amount filled in for you, just enter your PIN.')}
      ${!laterAllowed() ? '' : opt('later', 'wa', 'Pay later', 'Send your order on WhatsApp — we’ll share payment details when we confirm.')}</div>${biz().paymentNote ? `<p class="muted" style="margin-top:10px;white-space:pre-line">${esc(biz().paymentNote)}</p>` : ''}</section>`;
  }

  /* ---------------- GPS location + reverse geocoding ---------------- */
  PL.geo = {
    async reverse(lat, lon) {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=en&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`, { headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error('geocode ' + r.status);
      return r.json();
    }
  };
  const matchState = (raw) => {
    const v = String(raw || '').toLowerCase(); if (!v) return '';
    return STATES.find((s) => v === s.toLowerCase()) || STATES.find((s) => v.includes(s.toLowerCase())) || (v.includes('jammu') ? 'Jammu and Kashmir' : v.includes('delhi') ? 'Delhi' : '');
  };
  function renderPinnedChip() {
    const box = $('#pinnedChip');
    if (!box) return;
    const pin = draft.pinnedLocation;
    if (!pin) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = `<div class="pinchip">
      ${icon('pin')}
      <div class="pinchip__t"><b>Exact location pinned</b><small>${esc(pin.nearLocation || `${pin.lat}, ${pin.lng}`)} · ±${pin.accuracy || 0} m</small></div>
      <a class="pinchip__map" href="${esc(pin.mapsUrl)}" target="_blank" rel="noopener">View</a>
      <button type="button" data-action="clear-pin" aria-label="Remove location pin">${icon('close')}</button>
    </div>`;
  }
  function fillAddress(res) {
    const a = (res && res.address) || {};
    const street = [a.road || a.pedestrian || a.footway, a.neighbourhood].filter(Boolean).join(', ');
    const area = a.suburb || a.neighbourhood || a.residential || a.city_district || a.quarter || a.village || '';
    const city = a.city || a.town || a.village || a.state_district || a.county || '';
    const state = matchState(a.state || a.state_district);
    const pin = String(a.postcode || '').replace(/\D/g, '').slice(0, 6);
    const fallback = !street && res && res.display_name ? res.display_name.split(',').slice(0, 2).join(',').trim() : '';
    const form = $('#coForm');
    const set = (id, v) => { const f = form && form.elements[id]; if (f && v) { f.value = v; showErr(id, ''); } };
    set('address', street || fallback); set('area', area === street ? '' : area); set('city', city); set('state', state); set('pin', pin);
    const near = [street || fallback, area === street ? '' : area, city, pin].filter(Boolean).join(', ');
    return { got: [street || fallback, city, state, pin].filter(Boolean).length, near };
  }
  function useLocation(btn) {
    if (!navigator.geolocation || !window.isSecureContext) return toast('Location needs a secure (https) page and a supported browser — please enter your address.');
    const lbl = $('span', btn); const orig = lbl.textContent;
    const busy = (on, t) => { btn.disabled = on; btn.classList.toggle('is-busy', on); lbl.textContent = on ? t : orig; };
    busy(true, 'Finding your location…');
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lng = Number(pos.coords.longitude.toFixed(6));
      const accuracy = Math.round(pos.coords.accuracy || 0);
      draft.pinnedLocation = {
        lat,
        lng,
        accuracy,
        nearLocation: '',
        mapsUrl: PL.maps ? PL.maps.pinUrl(lat, lng) : `https://maps.google.com/?q=${lat},${lng}`
      };
      showErr('location', '');
      renderPinnedChip();
      try {
        busy(true, 'Fetching your address…');
        const res = await PL.geo.reverse(lat, lng);
        const { got, near } = fillAddress(res);
        draft.pinnedLocation.nearLocation = near;
        renderPinnedChip();
        if (!got) toast('Location pinned — please enter street address manually.');
        else { toast('Address filled in — add your flat number'); const fl = $('#f_flat'); if (fl) fl.focus({ preventScroll: false }); }
      } catch (e) {
        toast('Location pinned — couldn’t auto-fill street address.');
      }
      busy(false);
    }, (err) => {
      busy(false);
      toast(err && err.code === 1 ? 'Location permission is off. Allow it in your browser, or enter the address manually.' : 'Couldn’t get your location — please enter the address manually.');
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  function checkoutSum(t) {
    return `<section class="panel co__items"><h2>Your order <small><button type="button" data-action="open-cart" style="color:var(--ink-green);font-weight:600">Edit bag</button></small></h2>
      ${t.lines.map((l) => ui.line(l, true)).join('')}<div style="margin-top:12px">${ui.freeBar(t)}${ui.summary(t)}</div></section>
      <div class="wa-explain" id="waExplain">${explainInner(t)}</div>`;
  }
  function updateCheckoutAside() {
    if ($('.sent,.fin', el.checkout)) return; // an order that is done stays on the screen, also with an empty bag
    const t = S.totals(orderMode());
    if (!t.count) return renderCheckout();
    const a = $('#coSum'); if (!a) return;
    a.innerHTML = checkoutSum(t);
    slideTotals(t);
  }
  function renderCheckout() {
    document.body.classList.remove('order-done'); PL.orderDone.preload(); PL.notice.preload();
    const mode = orderMode();
    const t = S.totals(mode);
    const top = `<div class="co__top"><button class="back" data-action="back-shop">${icon('chev')} Continue shopping</button><h1>Checkout</h1>
      <div class="steps"><span>Bag</span><span class="sep"></span><b>Details</b><span class="sep"></span><span>${payMethod() === 'upi' ? 'Pay &amp; send' : 'Send on WhatsApp'}</span></div></div>`;
    if (!t.count) {
      el.checkout.innerHTML = `<div class="wrap co">${top}<div class="panel">${ui.empty({ ic: 'bag', title: 'Your bag is empty', text: 'Add a few products to start your order.', cta: 'Shop Now', action: 'back-shop' })}</div></div>`;
      return;
    }
    const modeToggle = cfg.pickup && cfg.pickup.enabled
      ? `<section class="panel"><h2>Fulfilment</h2><div class="seg" role="radiogroup" aria-label="Order mode">
          <button type="button" class="seg__btn ${mode === 'Home Delivery' ? 'is-on' : ''}" data-action="order-mode" data-mode="Home Delivery" role="radio" aria-checked="${mode === 'Home Delivery'}">Home Delivery</button>
          <button type="button" class="seg__btn ${mode === 'Store Pickup' ? 'is-on' : ''}" data-action="order-mode" data-mode="Store Pickup" role="radio" aria-checked="${mode === 'Store Pickup'}">Store Pickup</button>
        </div></section>`
      : '';
    const locReq = Boolean(cfg.requireGpsPin);
    const addressSection = mode === 'Home Delivery'
      ? `<section class="panel"><h2>Delivery address ${locReq ? '<small>GPS pin required</small>' : ''}</h2>
          <button type="button" class="btn btn--secondary btn--block locbtn" data-action="use-location">${icon('pin')}<span>Use my current location</span></button>
          <div id="pinnedChip" hidden></div>
          <div class="field" data-f="location" style="margin-bottom:6px"><div class="err" role="alert"></div></div>
          <p class="lochint">${locReq ? 'Pin your exact location for delivery, then add your flat / house number.' : 'Fills in your street, area, city, state and PIN and attaches a map pin to help our delivery partner.'}</p>
          <div class="fields fields--2">
          ${fld({ id: 'address', label: 'Delivery address', ph: 'Street, building, landmark', ac: 'address-line1', cls: 'full', tag: 'textarea', extra: 'rows="2"' })}
          ${fld({ id: 'flat', label: 'Flat / house number', ph: 'e.g. B-204', ac: 'address-line2' })}${fld({ id: 'area', label: 'Area / locality', ph: 'e.g. Sector 62', ac: 'address-level3' })}
          ${fld({ id: 'city', label: 'City', ph: 'e.g. Noida', ac: 'address-level2' })}${fld({ id: 'state', label: 'State', tag: 'select', ac: 'address-level1' })}
          ${fld({ id: 'pin', label: 'PIN code', ph: '6-digit PIN', ac: 'postal-code', extra: 'inputmode="numeric" maxlength="6"' })}</div></section>`
      : `<section class="panel"><h2>Store pickup details</h2><div class="pickup-box">${icon('pin')}<div><b>${esc(cfg.contact.address || cfg.brand.name + ' Store')}</b><p>${esc((cfg.pickup && cfg.pickup.note) || 'Ready once confirmed on WhatsApp. Show your Order ID at the counter.')}</p></div></div></section>`;

    el.checkout.innerHTML = `<div class="wrap co">${top}
      <form id="coForm" class="co__grid" novalidate>
        <div style="display:grid;gap:18px">
          ${modeToggle}
          <section class="panel"><h2>Contact <small>We'll reach you on WhatsApp</small></h2><div class="fields fields--2">
            ${fld({ id: 'name', label: 'Full name', ph: 'As on your delivery', ac: 'name' })}${fld({ id: 'phone', label: 'WhatsApp mobile number' })}</div></section>
          ${addressSection}
          ${payPanel()}
          <section class="panel"><h2>Order instructions <small>Optional</small></h2><div class="fields">
            ${fld({ id: 'instructions', label: 'Anything we should know?', opt: true, tag: 'textarea', ph: 'e.g. Call before delivery, leave with security', extra: 'rows="3"' })}
            <label class="terms" id="termsWrap"><input type="checkbox" id="f_terms" ${draft.terms ? 'checked' : ''}><span>I accept the applicable <a href="#" data-action="policy" data-policy="terms">Terms &amp; Conditions</a> and <a href="#" data-action="policy" data-policy="privacy">Privacy Policy</a>.</span></label></div></section>
        </div>
        <aside class="co__aside" id="coAside"><div id="coSum">${checkoutSum(t)}</div><div class="co__cta-inline" data-slide="side"></div></aside>
        <div class="co__cta" data-slide="bar"></div>
      </form></div>`;
    mountSlides(t);
    renderPinnedChip();
  }

  const readForm = () => {
    const f = $('#coForm');
    if (!f) return Object.assign({}, draft);
    const g = (id) => (f.elements[id] ? f.elements[id].value.trim() : '');
    let phone = g('phone').replace(/\D/g, '');
    if (phone.length === 12 && phone.startsWith('91')) phone = phone.slice(2);
    else if (phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
    return {
      mode: orderMode(),
      name: g('name'),
      phone,
      address: f.elements.address ? g('address') : (draft.address || ''),
      flat: f.elements.flat ? g('flat') : (draft.flat || ''),
      area: f.elements.area ? g('area') : (draft.area || ''),
      city: f.elements.city ? g('city') : (draft.city || ''),
      state: f.elements.state ? g('state') : (draft.state || ''),
      pin: f.elements.pin ? g('pin').replace(/\s/g, '') : (draft.pin || ''),
      pinnedLocation: draft.pinnedLocation || null,
      instructions: g('instructions'),
      terms: $('#f_terms') ? $('#f_terms').checked : false,
      pay: (f.querySelector('input[name=pay]:checked') || {}).value || payMethod()
    };
  };
  const RULES = {
    name: (v) => (v.length < 2 ? 'Please enter your full name.' : /\d/.test(v) ? 'Name shouldn’t contain numbers.' : ''),
    phone: (v) => (!v ? 'Enter your WhatsApp number.' : !/^[6-9]\d{9}$/.test(v) ? 'Enter a valid 10-digit Indian mobile number (starts with 6–9).' : ''),
    address: (v) => (v.length < 5 ? 'Please enter your street / building address.' : ''),
    flat: (v) => (!v ? 'Enter your flat or house number.' : ''),
    area: (v) => (v.length < 2 ? 'Enter your area or locality.' : ''),
    city: (v) => (v.length < 2 ? 'Enter your city.' : ''),
    state: (v) => (!v ? 'Select your state.' : ''),
    pin: (v) => (!/^[1-9]\d{5}$/.test(v) ? 'Enter a valid 6-digit PIN code.' : ''),
    location: (v) => (cfg.requireGpsPin && orderMode() === 'Home Delivery' && !v ? 'Please pin your exact location using the button above.' : ''),
    terms: (v) => (!v ? 'Please accept the terms to continue.' : '')
  };
  function showErr(id, msg) {
    if (id === 'terms') { const tw = $('#termsWrap'); if (tw) tw.classList.toggle('has-err', !!msg); return; }
    const w = $(`.field[data-f="${id}"]`); if (!w) return;
    w.classList.toggle('has-err', !!msg);
    const e = $('.err', w); if (e) e.textContent = msg || '';
  }
  function validate(d) {
    const errs = {};
    const keys = d.mode === 'Store Pickup' ? ['name', 'phone', 'terms'] : Object.keys(RULES);
    keys.forEach((k) => {
      const val = k === 'location' ? d.pinnedLocation : d[k];
      const m = RULES[k](val);
      showErr(k, m);
      if (m) errs[k] = m;
    });
    return errs;
  }

  async function placeOrder() {
    if (submittingOrder) return;
    const notNow = () => setSlides('idle'); // nothing was sent: the thumb goes back to the start
    const d = readForm(); draft = d;
    const errs = validate(d);
    const first = Object.keys(errs)[0];
    if (first) {
      const t = first === 'terms' ? $('#termsWrap') : first === 'location' ? $('.locbtn') : $(`#f_${first}`);
      if (t) {
        t.scrollIntoView({ block: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
        if (t.focus && first !== 'terms') t.focus({ preventScroll: true });
      }
      toast('Please check the highlighted fields');
      return notNow();
    }
    const t = S.totals(d.mode);
    if (!t.count) { notNow(); return renderCheckout(); }
    const method = d.pay;
    if (biz().acceptingOrders === false) { notNow(); return dialog('Orders are paused', `<p style="white-space:pre-line">${esc(biz().pauseMessage)}</p>`); }
    if (biz().minOrder && t.subtotal < biz().minOrder) { notNow(); return dialog('A little more to go', `<p>The smallest order is <b>${money(biz().minOrder)}</b>. Add <b>${money(biz().minOrder - t.subtotal)}</b> more to place it.</p>`); }
    S.saveProfile({ name: d.name, phone: d.phone, address: d.address, flat: d.flat, area: d.area, city: d.city, state: d.state, pin: d.pin });

    if (method === 'upi' && !upiOn()) {
      notNow();
      return dialog('UPI payment not set up yet',
        `<div class="setup">${icon('info')}<div>The business UPI ID hasn't been configured yet. Set it in <b>Store Admin → Settings</b> (<code>#/admin</code>) or choose <b>Pay later</b> to send your order on WhatsApp.</div></div>`);
    }

    const ref = method === 'upi' ? newRef() : '';
    const order = {
      requestId: requestId(d, t),
      mode: d.mode,
      customer: d,
      lines: t.lines,
      totals: t,
      instructions: d.instructions,
      payment: method === 'upi' ? { method: 'upi', ref, amount: t.total } : { method: 'later' }
    };

    if (navigator.onLine === false) { // the browser thinks there is no connection: ask the store itself before believing it
      submittingOrder = true; setSlides('processing', { title: 'Connecting' });
      const up = await PL.net.reach(2500); submittingOrder = false;
      if (!up) return showOffline({ order, info: 'Your order hasn’t been sent yet.' });
    }
    return sendOrder(order);
  }

  /* ---------------- sending an order, and finding out what became of it ----------------
     An attempt is written down before it is sent and crossed out only when the store has given a definite answer: placed or refused.
     No answer is not an answer. Then the store is asked about the attempt by its key, and nothing else is said until it replies. */
  const attempt = { // { id, at, order, unsure }: kept on the device, so closing the page doesn't lose the question
    KEY: 'pl.order.attempt.v1', LIFE: 24 * 3600000, kept: null,
    get() { let v = this.kept; try { v = JSON.parse(localStorage.getItem(this.KEY)); } catch (e) { /* blocked storage: memory only */ } return v && v.id && Date.now() - v.at < this.LIFE ? v : null; },
    set(v) { this.kept = v; try { if (v) localStorage.setItem(this.KEY, JSON.stringify(v)); else localStorage.removeItem(this.KEY); } catch (e) { /* memory only */ } },
    clear(id) { const v = this.get(); if (!v || v.id === id) this.set(null); }, // another tab may have started its own since
    absent(id) { const v = this.get(); if (v && v.id === id) this.set(Object.assign(v, { unsure: false })); }
  };
  const drafts = { // the form as the customer left it, for this tab
    KEY: 'pl.checkout.draft.v1', kept: null,
    get() { try { return JSON.parse(sessionStorage.getItem(this.KEY)) || this.kept; } catch (e) { return this.kept; } },
    set(v) { this.kept = v; try { if (v) sessionStorage.setItem(this.KEY, JSON.stringify(v)); else sessionStorage.removeItem(this.KEY); } catch (e) { /* memory only */ } }
  };
  const errCode = (err) => (err.data && err.data.details && err.data.details.code) || '';
  const refused = (err) => errCode(err) === 'not_saved' || (err.status >= 400 && err.status < 500 && ![408, 425, 499].includes(err.status) && errCode(err) !== 'in_progress');

  async function lookUp(id, tries = 3) { // → { found: order } | { absent: true } | { why: 'offline' | 'store' }
    for (let i = 0; ; i++) {
      let why = 'offline';
      try { const r = await PL.api.findOrder(id); if (r.found === true && r.order) return { found: r.order }; if (r.found === false) return { absent: true }; }
      catch (e) { if (e.status > 0) why = 'store'; }
      if (i >= tries - 1 || (why === 'offline' && navigator.onLine === false)) return { why };
      await wait([700, 1600, 3000][i] || 4000);
    }
  }
  async function deliver(order) { // → { res } | { err } (definitely not placed) | { why } (unknown)
    for (let again = false; ; again = true) {
      try { return { res: await PL.orders.submit(order) }; } catch (err) {
        if (refused(err)) return { err };
        setSlides('processing', { title: 'Checking your order' });
        const late = setTimeout(() => showChecking(), 1400); // a quick answer needs no other screen
        const r = await lookUp(order.requestId); clearTimeout(late);
        if (r.found) return { res: PL.orders.placed(r.found, order) };
        if (!r.absent) return { why: r.why };
        if (again) return err.status >= 500 ? { err } : { why: 'offline' };
        backToCheckout(); setSlides('processing', { title: 'Still working, please wait' }); // it never arrived: the same order once more, with the same key
      }
    }
  }
  async function sendOrder(order) {
    if (submittingOrder) return;
    submittingOrder = true; PL._handoff = null; drafts.set(order.customer);
    setSlides('processing', { title: 'Processing your order' }); const slid = Date.now();
    const slow = setTimeout(() => setSlides('processing', { title: 'Still working, please wait' }), 8000);
    try {
      const old = attempt.get();
      if (old && (old.unsure || old.id !== order.requestId)) { // an earlier one may still have got through: settle that first
        setSlides('processing', { title: 'Checking your order' });
        const r = await lookUp(old.id);
        if (r.found) { if (old.id !== order.requestId) toast('Your earlier order had already gone through'); return await settled(r.found, old, slid); }
        if (!r.absent) return r.why === 'store' && old.unsure ? await unanswered(old.order) : showOffline({ order, pending: old.unsure });
        attempt.clear(old.id);
      }
      attempt.set({ id: order.requestId, at: Date.now(), order, unsure: true });
      const out = await deliver(order);
      if (out.res && !out.res.saved) { attempt.clear(order.requestId); setSlides('idle'); return setupNotice(out.res.message); } // no server in this copy of the shop: nothing was placed, so nothing is confirmed
      if (out.res) return await settled(out.res.serverOrder, { id: order.requestId, order }, slid);
      if (out.err) {
        attempt.clear(order.requestId);
        if (errCode(out.err) === 'not_saved' && await PL.net.reach() === 'down') return showService({ info: 'Nothing was ordered. Your cart and details are safe.', handoff: out.err.handoff }); // the whole shop is down, not just this order
        return await showDenied(out.err);
      }
      return out.why === 'store' ? await unanswered(order) : showOffline({ order, pending: true });
    } finally { clearTimeout(slow); submittingOrder = false; }
  }
  // The store has the order: only now is it confirmed, with the number the store gave it.
  async function settled(srv, a, slid = 0) {
    attempt.clear(a.id);
    if (srv.status === 'cancelled') { session.set(null); return showDenied({ status: 409, message: 'This order was cancelled by the shop. You can place it again.', data: { details: { code: 'cancelled' } } }); }
    const order = Object.assign({}, a.order, { orderId: srv.orderId, payment: Object.assign({}, a.order.payment),
      totals: Object.assign({}, a.order.totals, { subtotal: srv.subtotal, savings: srv.savings, delivery: srv.deliveryCharge, deliveryKnown: srv.deliveryKnown, total: srv.grandTotal }) });
    if (order.payment.method === 'upi') { order.payment.amount = srv.grandTotal; order.payment.ref = srv.paymentRef || order.payment.ref; }
    submittingOrder = true; leaveLater(); let lift = () => {};
    try {
      if (!notice) await wait(Math.max(0, 420 - (Date.now() - slid))); // a very quick answer lets the thumb arrive first
      else if (notice.kind === 'link') { noticeState({ state: 'back', found: true, info: '' }); await wait(reduceMotion() ? 200 : 950); }
      setSlides('success', { title: 'Order confirmed' });
      PL._order = Object.assign({}, PL.orders.placed(srv, order), { order, live: null });
      lastDone.set(PL._order); drafts.set(null);
      const used = slides.find((x) => x.track.offsetWidth) || slides[0];
      lift = await PL.orderDone.bloom(used.track, used.thumb); // resolves once the screen is covered
      await Promise.race([PL.orderDone.preload(), wait(600)]);
    } finally { submittingOrder = false; }
    closeDrawer(true); closeModal(true); closeMenu(true);
    if (view !== 'checkout') { showView('checkout'); location.hash = '#/checkout'; } // they looked around meanwhile: bring them to it
    closeNotice(); setSlides('idle'); renderDone(true); lift();
  }

  /* ---------------- the notice screens (js/notice.js draws them) ----------------
     They stand in front of the page; the checkout underneath keeps everything that was typed. */
  let notice = null; // { kind: 'denied' | 'link' | 'service', state, order, pending, retry, stop, … }
  const LINK = PL.notice.NetworkRecoveryExperience, SERVICE = PL.notice.MaintenanceExperience;
  const fitNotice = () => [el.notice, el.lost].forEach((n) => n.style.setProperty('--nh', el.hdr.offsetHeight + 'px'));
  const endNotice = () => { if (notice.stop) notice.stop(); if (notice.scene) notice.scene.stop(); };
  function openNotice(next, html) {
    if (notice) endNotice();
    leaveLater(); notice = next; closeDrawer(true); closeModal(true); closeMenu(true); closeProduct(true); closeSearch(); PL.net.pill('');
    el[view].hidden = true; el.notice.innerHTML = html; el.notice.hidden = false; el.notice.classList.add('is-active');
    document.body.classList.add('has-notice'); fitNotice();
    window.scrollTo({ top: 0, behavior: 'instant' }); const h = $('h1', el.notice); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    PL.notice.play(el.notice);
  }
  function closeNotice() {
    if (!notice) return;
    endNotice();
    if (stopLost && notice.state !== 'back') PL.net.pill('You’re offline. Your cart is safe.', { stay: true });
    notice = null; el.notice.hidden = true; el.notice.classList.remove('is-active'); el.notice.innerHTML = ''; el[view].hidden = false; document.body.classList.remove('has-notice');
  }
  const backToCheckout = () => { if (notice && view === 'checkout') { closeNotice(); window.scrollTo({ top: 0, behavior: 'instant' }); } };
  function noticeState(v) { // the same scene goes on: checking → cut → back
    Object.assign(notice, v); LINK.set(el.notice, notice);
    const h = $('h1', el.notice); if (h && !el.notice.contains(document.activeElement)) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
  }

  /* --- the store said no --- */
  const REASONS = {
    stock: 'Not enough stock', unavailable: 'No longer available', address: 'Please check your delivery address', details: 'Please check your details', area: 'We don’t deliver there yet',
    pickup: 'Store pickup isn’t available', request_used: 'Your order has changed', busy: 'Please wait a moment', paused: 'Orders are paused', minimum: 'A little more to go', pay_method: 'Please choose another way to pay', cancelled: 'This order was cancelled'
  };
  // Only sentences written for customers are shown; anything that looks like the inside of a computer is not.
  const plain = (m) => { const v = String(m || '').trim(); return v && v.length <= 220 && !/[{}<>;=\\]|:\/\/|\b(sql|select|insert|relation|column|traceback|exception|errno|psycopg|sqlite|postgres|database|undefined|null|api|json|payload|requestid|request id|productid)\b/i.test(v) ? v : ''; };
  function whyRefused(err) {
    const code = errCode(err);
    if (code === 'not_saved' || !(err.status >= 400 && err.status < 500)) return { code: 'shop', title: 'The shop can’t take orders just now', text: 'This is on our side, not yours. Please try again in a few minutes.' };
    const d = err.data.details || {};
    return { code, field: d.field, title: code === 'stock' && d.available === 0 ? 'Out of stock' : REASONS[code] || 'Please check your order', text: plain(err.message) || 'Please review your order and try again.' };
  }
  // A shortage changes what can be bought: fetch the real stock and say exactly what that did to the bag.
  async function bagNews() {
    const seen = S.totals().lines.map((l) => ({ id: l.product.id, v: l.variant.id, qty: l.qty, name: `${l.product.displayName} (${l.variant.label})` }));
    await S.hydrateFromApi();
    return seen.map((l) => { const q = S.qty(l.id, l.v); return q === l.qty ? '' : q ? `${l.name} is now ${q} in your bag instead of ${l.qty}.` : `${l.name} was taken out of your bag.`; }).filter(Boolean).join(' ');
  }
  async function showDenied(err) {
    const why = whyRefused(err);
    if (errCode(err) === 'request_used') session.set(null);
    if (['paused', 'minimum', 'pay_method'].includes(why.code)) S.hydrateFromApi(); // the shop's settings changed since this page was opened
    PL._handoff = why.code === 'shop' && err.handoff && err.handoff.ok ? err.handoff : null; // the store has nothing of it, so sending it as a message can't double it
    const news = ['stock', 'unavailable'].includes(why.code) ? bagNews().catch(() => '') : null;
    why.note = news ? await Promise.race([news, wait(1500).then(() => '')]) : '';
    openNotice({ kind: 'denied', why }, PL.notice.denied({ title: why.title, text: why.text, note: why.note, handoff: Boolean(PL._handoff) }));
    setSlides('idle');
    if (news && !why.note) news.then((t) => { if (t && notice && notice.why === why) PL.notice.addNote(el.notice, t); });
  }
  function reviewOrder() {
    const why = (notice && notice.why) || {}; closeNotice();
    if (view !== 'checkout') { location.hash = '#/checkout'; return; }
    renderCheckout(); window.scrollTo({ top: 0, behavior: 'instant' });
    if (why.field) {
      showErr(why.field, why.text); const f = why.field === 'location' ? $('.locbtn') : $(`#f_${why.field}`);
      if (f) { f.scrollIntoView({ block: 'center', behavior: 'instant' }); f.focus({ preventScroll: true }); return; }
    }
    const items = $('.co__items', el.checkout); if (items) { items.scrollIntoView({ block: 'center', behavior: 'instant' }); }
    const h = $('.co__items h2', el.checkout) || $('h1', el.checkout); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
  }
  function supportChat(about) {
    const why = notice && notice.why; const text = about || `Hello ${cfg.brand.name}, I need help with placing my order.${why ? ` The shop says: ${why.title}. ${why.text}` : ' I am not sure whether it went through.'}`;
    const n = waNumber(); if (n) return window.open(`https://wa.me/${n}?text=${encodeURIComponent(text)}`, '_blank');
    if (cfg.contact.phone) { location.href = `tel:${cfg.contact.phone.replace(/\s/g, '')}`; return; }
    closeNotice(); goto('contact');
  }

  /* --- no connection, or no answer --- */
  const PENDING = 'We were sending your order when the connection dropped. We’ll check whether it reached us before anything is sent again.';
  function showOffline(o) { // { order, pending, info } from the checkout, { retry } from order tracking
    setSlides('idle');
    const v = Object.assign({ kind: 'link', state: 'cut', slow: false, found: false, pending: false, info: o.pending ? PENDING : '' }, o);
    if (notice && notice.kind === 'link') { if (notice.stop) notice.stop(); notice.stop = null; notice.retry = notice.order = null; noticeState(v); } else openNotice(v, LINK.html(v));
    notice.stop = PL.net.watch((how) => online(false, how));
  }
  function showChecking(o = {}) { // keep: nobody is waiting for the answer any more, so this screen goes on asking by itself
    const v = Object.assign({ kind: 'link', state: 'checking', slow: false, found: false, info: '', pending: true }, o);
    if (notice && notice.kind === 'link') { if (notice.stop) notice.stop(); notice.stop = null; noticeState(v); } else openNotice(v, LINK.html(v));
    if (o.keep) { setSlides('idle'); notice.round = (notice.round || 0) + 1; const t = setTimeout(() => settle(true), Math.min(30000, 5000 + 3000 * notice.round)); notice.stop = () => clearTimeout(t); }
  }
  // The store answers again. pressed: the customer asked for another try, so an order that never arrived may be sent now.
  async function online(pressed, how) {
    const cur = notice; if (!cur || cur.kind !== 'link' || cur.state === 'back') return;
    if (how === 'down' || how === 'error') return showService({ state: how, retry: cur.retry, pending: cur.pending, order: cur.order, info: cur.info }); // the connection is fine, the shop isn't
    if (cur.stop) cur.stop(); cur.stop = null;
    noticeState({ state: 'back', info: '' }); PL.net.pill('Connection restored', { ok: true });
    if (S.state.syncStatus === 'offline') S.hydrateFromApi();
    await wait(reduceMotion() ? 250 : 1500);
    if (notice !== cur) return;
    if (cur.retry) { await fadeNotice(); if (notice !== cur) return; closeNotice(); return cur.retry(); }
    if (pressed && cur.order) { backToCheckout(); return sendOrder(cur.order); } // looks the attempt up first
    if (cur.pending) return settle(false);
    await fadeNotice(); if (notice === cur) backToCheckout();
  }
  // What became of the attempt that got no answer? Never sends anything.
  async function settle(slow) {
    const a = attempt.get();
    if (submittingOrder) return;
    if (!a || !a.unsure) return backToCheckout();
    submittingOrder = true; let r;
    try {
      showChecking({ slow }); if (slow) LINK.checking(el.notice, 'Checking...');
      r = await lookUp(a.id, slow ? 1 : 3);
      if (r.absent && Date.now() - a.at < 12000) { await wait(2500); r = await lookUp(a.id); } // sent a moment ago: it may still be on its way in
    } finally { submittingOrder = false; }
    if (r.found) return settled(r.found, a);
    if (!r.absent) { if (notice) { if (r.why === 'store') await unanswered(a.order); else showOffline({ order: a.order, pending: true }); } else later(); return; }
    attempt.absent(a.id);
    if (!notice) return PL.net.pill('Your last order wasn’t placed. Your cart is safe.', { ms: 6000 });
    draft = Object.assign({}, a.order.customer); drafts.set(draft); closeNotice(); renderCheckout(); window.scrollTo({ top: 0, behavior: 'instant' });
    setSlides('error', { title: 'Your order hasn’t been placed yet', text: 'It didn’t reach our store. Your cart and details are safe: slide when you’re ready.' });
  }
  const fadeNotice = async () => { const f = $('.fin', el.notice); if (f && f.animate && !reduceMotion()) await f.animate({ opacity: [1, 0] }, { duration: 220, fill: 'forwards' }).finished.catch(() => {}); };

  /* --- the shop's server is down (503), or stumbled over something unexpected (500) ---
     Nothing is reloaded and nothing is ordered from here. The health address is asked again and again; when it is well, the oil
     covers the screen, the page they were on is put back underneath with fresh data, and the oil drains away. */
  let restoredAt = 0;
  function showService(o) { // { state: 'down' | 'error', retry, pending, order, info, handoff }
    setSlides('idle');
    const v = Object.assign({ kind: 'service', state: 'down', at: Date.now(), y: window.scrollY, browsing: view === 'home' }, o);
    PL._handoff = v.handoff && v.handoff.ok ? v.handoff : null; v.handoff = Boolean(PL._handoff);
    const alone = v.state === 'down' && Date.now() - restoredAt > 60000; // it comes back by itself once; if it goes down again at once, the customer decides
    openNotice(v, SERVICE.html(v)); v.scene = SERVICE.start(el.notice);
    if (v.state === 'down') v.stop = PL.net.watch((how) => (alone ? restore(v) : SERVICE.status(el.notice, how === 'ok' ? 'ready' : 'back', Date.now())), { well: true, each: (how) => { if (!v.trying) SERVICE.status(el.notice, { down: 'down', error: 'error', '': 'away' }[how] || 'ready', Date.now()); } });
  }
  async function restore(cur) {
    if (notice !== cur || cur.back) return;
    cur.back = true; if (cur.stop) cur.stop(); cur.stop = null;
    SERVICE.status(el.notice, 'back', Date.now()); SERVICE.button(el.notice, 'ok');
    const fresh = S.hydrateFromApi().catch(() => false);
    await cur.scene.finish(); if (notice !== cur) return;
    const oil = PL.motion.LiquidOilTransition();
    try {
      await oil.cover(); if (notice !== cur) return;
      await Promise.race([fresh, wait(2500)]); if (notice !== cur) return;
      restoredAt = Date.now(); closeNotice(); window.scrollTo({ top: cur.y, behavior: 'instant' });
      if (cur.retry) cur.retry(); else if (cur.pending) settle(false); else later(); // asks about an order; never sends one
      await wait(120);
    } finally { await oil.clear(); }
    if (!notice) PL.net.pill('We’re back. Your cart is safe.', { ok: true });
  }
  async function retryService() {
    const cur = notice; if (!cur || cur.kind !== 'service' || cur.trying || cur.back) return;
    cur.trying = true; SERVICE.button(el.notice, 'checking');
    const [how] = await Promise.all([PL.net.reach(), wait(reduceMotion() ? 0 : 900)]); cur.trying = false;
    if (notice !== cur || cur.back) return;
    if (how === 'ok' || how === 'unset') return restore(cur);
    SERVICE.button(el.notice, 'failed'); SERVICE.status(el.notice, how || 'away', Date.now());
  }
  function leaveService() { // the saved catalogue can still be browsed
    const home = view === 'home'; const y = home && notice ? notice.y : 0; closeNotice();
    if (home) window.scrollTo({ top: y, behavior: 'instant' }); else location.hash = '#/';
    later();
  }
  // An order that got no clear answer, from a shop that does answer: is all of it down, or is it only this question?
  async function unanswered(order) {
    if (await PL.net.reach() === 'down') return showService({ order, pending: true, info: PENDING_DOWN });
    showChecking({ slow: true, keep: true });
  }
  const PENDING_DOWN = 'We were sending your order when this happened. We’ll find out whether it reached us before anything is sent again.';
  // The live catalogue didn't load. Only a shop that says itself that it is down or broken gets the full screen.
  async function shopTrouble() {
    const busy = () => !['home', 'checkout'].includes(view) || notice || submittingOrder || anyLayer() || document.body.classList.contains('order-done');
    if (busy()) return; const how = await PL.net.reach();
    if ((how === 'down' || how === 'error') && !busy()) showService({ state: how });
  }
  PL.track.onTrouble = (state, retry) => { if (view === 'track') showService({ state, retry }); };

  // They went back to the shop while the outcome was unknown: keep asking quietly.
  let stopLater = null;
  const leaveLater = () => { if (stopLater) stopLater(); stopLater = null; };
  function later() {
    const a = attempt.get(); if (!a || !a.unsure || notice) return;
    leaveLater();
    stopLater = PL.net.watch(async (how) => {
      stopLater = null; if (notice || submittingOrder) return;
      const r = how === 'ok' ? await lookUp(a.id, 2) : { why: 'store' };
      if (notice || submittingOrder || !(attempt.get() || {}).unsure) return;
      if (r.found) { PL.net.pill('Your order was placed', { ok: true }); return settled(r.found, a); }
      if (r.absent) { attempt.absent(a.id); return PL.net.pill('Your last order wasn’t placed. Your cart is safe.', { ms: 6000 }); }
      later();
    });
  }
  async function retryNow(again) {
    const cur = notice; if (!cur || cur.trying) return;
    if (again) return settle(true);
    cur.trying = true; LINK.checking(el.notice);
    const [how] = await Promise.all([PL.net.reach(), wait(reduceMotion() ? 0 : 1000)]); cur.trying = false; // long enough to be seen
    if (notice !== cur || cur.state !== 'cut') return;
    if (how) return online(true, how);
    LINK.failed(el.notice, 'Still no connection. We’ll keep trying.');
  }
  // After a refresh, or in a new tab: an order was on its way when the page went. Another tab may still be waiting for it, so give it time.
  function resumeOrder() {
    const a = attempt.get(); if (!a || !a.unsure || submittingOrder || notice) return;
    const mine = (session.get() || {}).id === a.id; const age = Date.now() - a.at;
    if (!mine && age < 45000) return setTimeout(resumeOrder, 45000 - age);
    if (view === 'checkout') settle(false); else later();
  }
  // While browsing, a lost connection is only a line under the header: the shop itself keeps working.
  let stopLost = null;
  addEventListener('offline', () => setTimeout(async () => {
    if (navigator.onLine !== false || stopLost || await PL.net.reach(3000) || stopLost) return;
    if (!notice) PL.net.pill('You’re offline. Your cart is safe.', { stay: true });
    stopLost = PL.net.watch(() => { stopLost = null; if (!notice) PL.net.pill('Connection restored', { ok: true }); if (S.state.syncStatus === 'offline') S.hydrateFromApi(); });
  }, 600));
  addEventListener('resize', () => { if (notice || view === 'lost') fitNotice(); });
  PL.track.onSupport = supportChat;
  PL.track.onOffline = (retry) => { if (view === 'track') showOffline({ retry }); };

  function orderHandoff() {
    const h = PL._handoff; if (!h) return; closeNotice();
    document.body.classList.remove('order-done'); PL._order = h; h.blocked = !window.open(h.url, '_blank'); setSlides('idle'); renderSent();
  }
  // The next step replaces the checkout: start it at the top and let screen readers begin at its heading.
  const nextStep = () => { window.scrollTo({ top: 0, behavior: 'instant' }); const h = $('h1', el.checkout); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } };

  /* ---------------- order confirmed (js/order-done.js draws it) ----------------
     The confirmation is kept for this tab, so a refresh or coming back from the UPI app shows it again instead of a filled-in form
     that could be sent twice. It ends when the bag changes, the order is edited, or the customer is done. */
  const lastDone = {
    KEY: 'pl.order.done.v1',
    bag: () => JSON.stringify(S.totals().lines.map((l) => [l.product.id, l.variant.id, l.qty])),
    set(o) { const v = o && { at: Date.now(), bag: this.bag(), o }; this.kept = v; try { if (v) sessionStorage.setItem(this.KEY, JSON.stringify(v)); else sessionStorage.removeItem(this.KEY); } catch (e) { /* private mode: kept in memory */ } },
    get() { let v = this.kept; if (!v) { try { v = JSON.parse(sessionStorage.getItem(this.KEY)); } catch (e) { v = null; } } return v && v.o && v.o.order && Date.now() - v.at < REQ_LIFE && v.bag === this.bag() ? v.o : null; }
  };
  const trackLink = (id) => `${location.origin}${location.pathname}#/track?orderId=${encodeURIComponent(id)}`;
  /* ---------------- paying for an order that is already saved ----------------
     The payment part of the finished screen. It only offers: nothing is asked or started here until the customer presses the button.
     Whether money arrived is decided by the store alone: Razorpay's signed message, or the shop checking its account. */
  const gateway = () => cfg.paymentGateway || {};
  const ownOrder = (id) => [PL._order, lastDone.get()].find((o) => o && o.saved && o.order.orderId === id) || null; // placed in this tab
  const hashOrder = () => (new URLSearchParams(location.hash.split('?')[1] || '').get('orderId') || '').slice(0, 40).toUpperCase();
  function renderPayStep() {
    const { order, url, fail } = PL._order; const t = order.totals; const amount = money(t.total); const vpa = upiVpa(); const online = gateway().enabled;
    let qr = '';
    if (!online && !isMobile && vpa && typeof window.qrcode === 'function') {
      try {
        const q = window.qrcode(0, 'M'); q.addData(upiLink(t.total, order.orderId)); q.make();
        qr = `<div class="qrbox"><div class="qrbox__code" role="img" aria-label="UPI QR code for ${esc(amount)}">${q.createSvgTag(5, 0)}</div><div class="qrbox__cap">Scan with any UPI app to pay <b>${amount}</b></div></div>`;
      } catch (e) { /* the UPI ID and the button remain */ }
    }
    const how = online ? 'Press the button to open the secure payment page.'
      : isMobile ? 'Press <b>Pay with UPI app</b>: your app opens with the amount filled in.' : 'Scan the code with your phone, or pay to the UPI ID. Then press <b>Check my payment</b>.';
    return `<section class="fin__next"><h2>${icon('shield')} Payment is still to be made</h2>
        ${fail ? `<div class="${fail.kind === 'CANCELLED' ? 'tx-note' : 'tx-fail'}" role="alert">${esc(fail.text)}</div>` : ''}
        <p>${how}${t.deliveryKnown ? '' : ' Delivery is not included; we confirm it on WhatsApp.'}</p>
        ${qr}${!online && vpa ? `<button type="button" class="upiid" data-action="copy-upi" aria-label="Copy UPI ID ${esc(vpa)}"><span>UPI ID</span><b>${esc(vpa)}</b>${icon('copy')}</button>` : ''}
        <p class="fin__paid"><b>Has the money already left your account?</b> Then don’t pay again. ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Tell us on WhatsApp</a>` : 'Contact us'} and we will check it.</p></section>`;
  }

  async function payWithUpi(btn) {
    const o = PL._order; if (!o || !o.saved || payingBusy) return;
    const { orderId, totals } = o.order; const phone = o.order.customer.phone; const online = gateway().enabled;
    // The UPI app must be opened inside the tap itself, before anything is waited for: afterwards phones no longer allow it.
    if (isMobile && !online) { try { window.location.href = upiLink(totals.total, orderId); } catch (e) { /* no UPI app installed */ } }
    payingBusy = true; const old = btn.innerHTML; btn.disabled = true; btn.textContent = 'Starting payment…';
    const target = '#/transaction?orderId=' + encodeURIComponent(orderId);
    const failed = (text) => { o.fail = { text, kind: 'ERROR' }; lastDone.set(o); if (view === 'checkout' && PL._order === o) { o.news = true; renderDone(); } };
    try {
      o.attempt = await PL.api.createPaymentAttempt(orderId, phone); o.fail = null; lastDone.set(o);
      if (!online || o.attempt.paymentStatus === 'PAID') return go(target);
      await openGatewayCheckout(await PL.api.createGatewayCheckout(orderId, phone, o.attempt.attemptId));
    } catch (err) {
      if (err.offline && isMobile && !online) return go(target); // the UPI app is already open: keep checking
      if (err.status === 409) S.hydrateFromApi();
      failed(err.message || 'The payment could not be started. Please try again.');
    } finally { payingBusy = false; if (btn.isConnected) { btn.disabled = false; btn.innerHTML = old; } }
  }

  /* Real gateway checkout (Razorpay). Opened only when the backend has its keys. */
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Could not load the payment gateway'));
      document.head.appendChild(s);
    });
  }
  async function openGatewayCheckout(co) {
    if (!co || !co.gatewayOrderId) throw new Error('The payment page did not open. Please try again.');
    if (typeof window.Razorpay !== 'function') await loadScript('https://checkout.razorpay.com/v1/checkout.js');
    const gw = new window.Razorpay({
      key: co.keyId, order_id: co.gatewayOrderId, amount: co.amountPaise, currency: co.currency || 'INR',
      name: co.name, description: co.description, prefill: co.prefill || {}, notes: co.notes || {},
      theme: { color: biz().color || '#168A38' },
      // What the browser hears is only a hint: the signed message to the store (or the shop itself) marks the order paid.
      handler: () => { go('#/transaction?orderId=' + encodeURIComponent(co.orderId)); },
      modal: { ondismiss: () => toast('Payment not completed', null, true) }
    });
    gw.on('payment.failed', () => toast('Payment failed. Please try again.', null, true));
    gw.open();
  }

  /* ---------------- #/transaction: the store is asked until it knows ---------------- */
  const TX_POLL_MS = 2500, TX_WINDOW_MS = 5 * 60 * 1000;
  const clock = (ms) => { const n = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; };
  function stopTxTimers() { if (tx) { clearInterval(tx.pollId); clearInterval(tx.tickId); } }
  function stopTx() { if (tx) { stopTxTimers(); tx = null; } }

  function openTransaction() {
    const orderId = hashOrder(); if (!orderId) return go('#/checkout');
    const own = ownOrder(orderId); const phone = own ? own.order.customer.phone : (S.state.profile && S.state.profile.phone) || '';
    showView('pay');
    if (!phone) return go('#/track?orderId=' + encodeURIComponent(orderId)); // it asks for the number and shows the same answer
    startTx(orderId, phone, own);
  }
  function startTx(orderId, phone, own) {
    stopTx();
    const left = own && own.attempt ? Number(own.attempt.remainingSeconds) || Number(own.attempt.expiresInSeconds) : 0;
    tx = { orderId, phone, own, startedAt: Date.now(), deadlineAt: Date.now() + (left > 0 ? left * 1000 : TX_WINDOW_MS), busy: false, paid: false, waited: false };
    renderTransaction();
    tx.tickId = setInterval(tickTx, 1000);
    tx.pollId = setInterval(pollTx, TX_POLL_MS);
    pollTx();
  }
  function tickTx() {
    if (!tx) return;
    const now = Date.now(); const rem = tx.deadlineAt - now;
    const a = $('#txElapsed'), b = $('#txRemaining'); if (a) a.textContent = clock(now - tx.startedAt); if (b) b.textContent = clock(rem);
    if (rem <= 0 && !tx.busy && !tx.paid) { releaseAttempt(tx.orderId, tx.phone, tx.attemptId); failTx('We have not seen a payment for this order yet.', 'EXPIRED'); }
  }
  const releaseAttempt = (orderId, phone, attemptId) => PL.api.cancelPaymentAttempt(orderId, phone, attemptId || '').catch(() => {}); // frees the stock it was holding
  function renderTransaction() {
    const o = tx.own; const amount = Number((o && o.order.totals.total) || tx.amount || 0); const vpa = upiVpa(); const online = gateway().enabled;
    el.pay.innerHTML = `<div class="wrap co"><div class="sent paypg txpg">
      <div class="tx-proc" role="status" aria-live="polite">
        <div class="tx-proc__spin" aria-hidden="true"></div>
        <h1>Checking your payment</h1>
        <p>Please keep this page open. It changes by itself as soon as your payment arrives.</p>
        <p class="muted tx-proc__sub" aria-hidden="true">Checking for <b id="txElapsed">00:00</b> · Time left <b id="txRemaining">--:--</b></p>
      </div>
      <div class="payamt"><small>Amount</small><b id="txAmount">${amount ? money(amount) : '—'}</b><em>Order ${esc(tx.orderId)}</em></div>
      ${!online && vpa && amount ? `<div class="tx-manual"><p>UPI app didn’t open? Pay <b>${money(amount)}</b> to <b>${esc(vpa)}</b>.</p>
        <div class="row">${isMobile ? `<a class="btn btn--secondary" href="${esc(upiLink(amount, tx.orderId))}">${icon('bolt')} Open UPI app</a>` : ''}<button type="button" class="btn btn--ghost" data-action="copy-upi">${icon('copy')} Copy UPI ID</button></div></div>` : ''}
      <div class="acts"><button type="button" class="btn btn--ghost btn--block" data-action="cancel-pay-proc">Go back without paying</button></div>
    </div></div>`;
    const h = $('h1', el.pay); h.tabIndex = -1; h.focus({ preventScroll: true });
    tickTx();
  }
  async function pollTx() {
    const me = tx; if (!me || me.busy || me.paid) return;
    me.busy = true; let st = null, err = null;
    try { st = await PL.api.getPaymentStatus(me.orderId, me.phone); } catch (e) { err = e; }
    if (tx !== me) return; // they left this page meanwhile
    me.busy = false;
    if (err) { if ([400, 403, 404].includes(err.status)) { stopTx(); go('#/track?orderId=' + encodeURIComponent(me.orderId)); } return; } // no connection: keep asking until the time is up
    me.attemptId = st.attemptId || me.attemptId; if (!me.amount && st.amount) { me.amount = st.amount; if (!me.own) renderTransaction(); }
    const state = String(st.paymentStatus || '').toUpperCase();
    if (state === 'PAID') return onTxPaid(st);
    if (state === 'FAILED') return failTx(st.reason ? `The payment did not go through: ${plain(st.reason) || 'it was declined'}.`.replace(/\.\.$/, '.') : 'The payment did not go through.', 'FAILED');
    if (state === 'EXPIRED') return failTx('We have not seen a payment for this order yet.', 'EXPIRED');
    if (state === 'CANCELLED') return failTx('The payment was cancelled.', 'CANCELLED');
    me.waited = true; if (Number(st.remainingSeconds) > 0) me.deadlineAt = Date.now() + st.remainingSeconds * 1000;
    tickTx();
  }
  /* The store says it is paid. It writes the WhatsApp message (or sends it itself, if it is connected to WhatsApp). */
  async function whatsappHandoff(orderId, phone) {
    let handoff = {}; try { handoff = await PL.api.dispatchWhatsapp(orderId, phone); } catch (e) { /* the order's own message remains */ }
    const n = handoff.number || waNumber();
    return { sent: handoff.mode === 'cloud_api' && Boolean(handoff.dispatched), text: handoff.text || '', url: handoff.url || (handoff.text && n ? `https://wa.me/${n}?text=${encodeURIComponent(handoff.text)}` : '') };
  }
  async function paidOrder(o, st) {
    const wa = await whatsappHandoff(o.order.orderId, o.order.customer.phone);
    o.wa = Object.assign(wa, { txn: st.txnId || '' }); o.fail = null; if (wa.text) o.message = wa.text;
    const again = lastDone.get(); if (again && again.order.orderId === o.order.orderId) S.clear(); // it is bought: the bag is empty again
    lastDone.set(o);
  }
  async function onTxPaid(st) {
    const me = tx; if (!me || me.paid) return;
    me.paid = true; stopTxTimers(); // once only
    const h = $('.tx-proc h1', el.pay); if (h) h.textContent = 'Payment received';
    if (me.own) {
      const o = me.own; o.live = Object.assign({ mode: o.serverOrder.mode }, o.live, { status: st.orderStatus || 'new', payStatus: 'PAID' });
      await paidOrder(o, st); if (tx !== me) return;
      PL._order = o; stopTx(); session.set(null); drafts.set(null);
      location.replace('#/checkout'); toast('Payment received. Thank you!'); // Back must not lead to the check again
      if (me.waited && !o.wa.sent && o.wa.url) { try { window.open(o.wa.url, '_blank'); } catch (e) { /* "Open WhatsApp Message" is on the screen */ } }
      return;
    }
    stopTx(); toast('Payment received. Thank you!'); location.replace('#/track?orderId=' + encodeURIComponent(me.orderId)); // opened from elsewhere: the tracking page shows it
  }
  function failTx(text, kind) {
    const me = tx; if (!me) return; stopTx();
    if (!me.own) return location.replace('#/track?orderId=' + encodeURIComponent(me.orderId));
    me.own.attempt = null; me.own.fail = { text, kind }; PL._order = me.own; lastDone.set(me.own);
    me.own.news = true; location.replace('#/checkout'); // the finished screen says it, and scrolls to it
  }
  function cancelPayProc() { if (tx) { releaseAttempt(tx.orderId, tx.phone, tx.attemptId); failTx('You went back without paying. Your order is saved.', 'CANCELLED'); } }
  // Editing the order or choosing to pay later: the payment that was started no longer holds stock.
  function dropAttempt() { const o = PL._order; if (o && o.attempt && o.order) { releaseAttempt(o.order.orderId, o.order.customer.phone, o.attempt.attemptId); o.attempt = null; } }

  function doneView() {
    const { order, url, serverOrder: srv, live, wa } = PL._order; const t = order.totals; const upi = order.payment.method === 'upi';
    const now = live || { status: srv.status, payStatus: 'PENDING', mode: srv.mode }; // live = the latest answer of the tracking service
    const paid = now.payStatus === 'PAID'; const due = upi && now.payStatus === 'PENDING' && now.status !== 'cancelled';
    const [payText, tone] = PL.track.payText(now); const amount = money(t.total); const link = trackLink(order.orderId);
    const chat = (paid && wa && wa.url) || url; const sent = Boolean(paid && wa && wa.sent);
    const track = `<button type="button" class="btn btn--lg fin__track" data-action="track-order">${icon('pin')} Track My Order</button>`;
    let body, actions;
    if (due) {
      actions = `<button type="button" class="btn btn--primary btn--lg" data-action="pay-with-upi">${gateway().enabled ? `Pay ${amount} now` : isMobile ? `Pay ${amount} with UPI app` : 'Check my payment'}</button>${track}`;
      body = renderPayStep();
    } else {
      const say = sent ? 'We have your order and your payment details, so there is nothing more to do.'
        : chat ? `Your message is ready. Open it and press <b>Send</b> so we can confirm delivery${paid ? '' : ' and payment'} with you.` : 'Follow its progress with the tracking link below.';
      actions = (chat && !sent ? `<a class="btn btn--wa btn--lg" href="${esc(chat)}" target="_blank" rel="noopener">${icon('wa')} Open WhatsApp Message</a>` : '') + track;
      body = `<section class="fin__next"><h2>${icon(paid ? 'check' : chat ? 'wa' : 'info')} ${paid ? 'Payment received' : chat ? 'Send your order on WhatsApp' : 'We have your order'}</h2>
        <p>${paid ? `Thank you. We have received your payment${wa && wa.txn ? ` (ref ${esc(wa.txn)})` : ''}.` : ''} ${say}</p>
        <button type="button" class="fin__link" data-action="copy-val" data-val="${esc(link)}" data-what="Tracking link"><span>${esc(link.replace(/^https?:\/\//, ''))}</span><b>Copy tracking link</b></button>
        ${chat && !sent ? `<div class="fin__acts"><button type="button" class="btn btn--ghost" data-action="copy-msg">${icon('copy')} Copy message</button></div>` : ''}</section>`;
    }
    const at = new Date(srv.createdAt);
    return {
      orderId: order.orderId, date: `${at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}, ${at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase()}`.replace(/(\d{4},)\s(.*)/, (m, d, tm) => `${d} ${tm.replace(/\s/g, '\u00a0')}`),
      status: PL.track.statusText(now), pay: { text: !upi && tone === 'due' ? 'Pay later' : payText, tone }, total: amount + (t.deliveryKnown ? '' : ' + delivery'),
      trackingId: now.trackingId || '', courier: now.courier || '', body, actions,
      foot: `${paid ? '' : '<button type="button" data-action="edit-order">Edit order</button>'}${due && laterAllowed() ? '<button type="button" data-action="pay-later">Pay later instead</button>' : ''}<button type="button" data-action="order-sent">Done, continue shopping</button>`
    };
  }

  function renderDone(play) {
    document.body.classList.add('order-done');
    el.checkout.innerHTML = PL.orderDone.html(doneView());
    dress(el.checkout); nextStep();
    if (PL._order.news) { PL._order.news = false; setTimeout(() => { const n = $('.fin [role=alert]', el.checkout); if (n) n.scrollIntoView({ block: 'center', behavior: 'instant' }); }, 0); }
    if (play) PL.orderDone.play(el.checkout);
  }
  // Back from the UPI app or WhatsApp: ask the store how the order stands, and say only that.
  let checkedAt = 0;
  async function refreshDone() {
    const cur = PL._order;
    if (document.hidden || view !== 'checkout' || !$('.fin', el.checkout) || !cur || !cur.saved || Date.now() - checkedAt < 8000) return;
    checkedAt = Date.now();
    try {
      const o = await PL.api.trackOrder(cur.order.orderId, cur.order.customer.phone);
      if (PL._order !== cur || !$('.fin', el.checkout) || $('.fin.is-playing', el.checkout)) return;
      const key = (x) => x && [x.status, x.payStatus, x.trackingId, x.courier].join('|');
      const old = key(cur.live) || ['new', 'PENDING', '', ''].join('|');
      cur.live = { status: o.status, payStatus: o.payStatus, trackingId: o.trackingId, courier: o.courier, mode: o.mode };
      if (o.payStatus === 'PAID' && !cur.wa) { await paidOrder(cur, o); if (PL._order !== cur) return; }
      lastDone.set(cur);
      if (key(cur.live) !== old) { const y = window.scrollY; document.body.classList.add('order-done'); el.checkout.innerHTML = PL.orderDone.html(doneView()); dress(el.checkout); window.scrollTo({ top: y, behavior: 'instant' }); }
    } catch (e) { /* the screen keeps what it knows */ }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pollTx(); refreshDone(); });

  const readOrderDraft = () => (PL._order && PL._order.order ? Object.assign({}, PL._order.order.customer, { mode: PL._order.order.mode, instructions: PL._order.order.instructions }) : {});
  function renderSent() {
    const { order, url, blocked } = PL._order; // an order the server couldn't take, sent by the customer as a message
    const t = order.totals;
    el.checkout.innerHTML = `<div class="wrap co"><div class="sent">
      <div class="sent__ic">${icon('wa')}</div>
      <h1>One last step — send your order on WhatsApp</h1>
      <p>${blocked ? 'Your order message is ready. Tap <b>Open WhatsApp</b> below.' : 'WhatsApp should have opened with your order message ready.'} <b>Your order isn't confirmed until you press Send in WhatsApp.</b></p>
      <ul class="how">
        <li><b>1</b><span>Open the WhatsApp chat with ${esc(cfg.brand.name)} (button below if it didn't open).</span></li>
        <li><b>2</b><span>Check the message — ${plural(t.count, 'item')}, ${money(t.total)}${t.deliveryKnown ? '' : ' excluding delivery'} — then tap <b>Send</b>.</span></li>
        <li><b>3</b><span>We'll reply on WhatsApp to confirm your order${t.deliveryKnown ? '' : ' and delivery charges'}.</span></li></ul>
      <div class="acts"><a class="btn btn--wa btn--lg btn--block" href="${esc(url)}" target="_blank" rel="noopener">${icon('wa')} ${blocked ? 'Open WhatsApp' : 'Open WhatsApp again'}</a>
        <div class="row"><button class="btn btn--secondary" data-action="copy-msg">${icon('copy')} Copy message</button><button class="btn btn--ghost" data-action="edit-order">${icon('edit')} Edit order</button></div>
        <button class="btn btn--ghost btn--block" data-action="order-sent">I've sent my order — clear my bag</button></div>
    </div></div>`;
    nextStep();
  }
  function copyText(txt, msg) {
    const ok = () => toast(msg || 'Order message copied');
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(txt).then(ok, fallback);
    fallback();
    function fallback() {
      const ta = document.createElement('textarea'); ta.value = txt; ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); ok(); } catch (e) { toast('Couldn’t copy — please select the text manually'); }
      ta.remove();
    }
  }

  /* ======================================================================
     Routing + scrolling (supports #/, #/checkout, #/track, #/transaction)
     ====================================================================== */
  let TITLE = document.title;
  function showView(name) {
    const prev = view;
    if (notice && name !== view) { closeNotice(); setTimeout(later, 0); }
    if (prev === 'checkout' && name !== prev && $('#coForm')) drafts.set(readForm()); // coming back finds it as it was
    if (name === view && el[name] && el[name].classList.contains('is-active')) return;
    view = name; closeProduct(true); document.body.classList.remove('order-done');
    document.body.classList.toggle('in-checkout', name === 'checkout' || name === 'pay');
    el.home.hidden = name !== 'home';
    el.track.hidden = name !== 'track'; el.track.classList.toggle('is-active', name === 'track');
    el.checkout.hidden = name !== 'checkout'; el.pay.hidden = name !== 'pay'; el.pay.classList.toggle('is-active', name === 'pay'); if (name !== 'pay') el.pay.innerHTML = '';
    el.lost.hidden = name !== 'lost'; el.lost.classList.toggle('is-active', name === 'lost'); document.body.classList.toggle('is-lost', name === 'lost');
    if (name !== 'lost') el.lost.innerHTML = ''; document.title = name === 'lost' ? 'Page not found — ' + cfg.brand.name : TITLE;
    el.hdr.hidden = false; if (window.Theme) Theme.place();
    el.foot.hidden = false;
    el.home.classList.toggle('is-active', name === 'home');
    el.checkout.classList.toggle('is-active', name === 'checkout');
    el.cartbar.hidden = !S.totals().count || name !== 'home';

    if (name === 'checkout') {
      draft = drafts.get() || {};
      const done = lastDone.get();
      if (done) { PL._order = done; renderDone(); refreshDone(); } else renderCheckout();
    } else {
      setTimeout(onScroll, 0);
    }
    window.scrollTo(0, 0);
  }
  // The link carries the order number only. The phone number is filled in just for the order placed in this tab.
  function openTracking() {
    const orderId = hashOrder(); const own = ownOrder(orderId);
    showView('track'); PL.notice.preload();
    PL.track.mount(el.track, { orderId, phone: own ? own.order.customer.phone : '' });
  }
  function openLost() {
    closeDrawer(true); closeModal(true); closeMenu(true); closeSearch(); showView('lost'); fitNotice();
    const page = PL.notice.NotFoundExperience; el.lost.innerHTML = page.html({ home: '#/', shop: '#products' }); page.start(el.lost); PL.notice.play(el.lost);
    const t = $('h1', el.lost); t.tabIndex = -1; t.focus({ preventScroll: true });
  }
  const route = () => {
    const h = location.hash || ''; const is = (name) => new RegExp(`^#/${name}([/?]|$)`).test(h);
    stopTx(); // leaving #/transaction always ends the checking
    if (is('checkout')) return showView('checkout');
    if (is('track')) return openTracking();
    if (is('transaction')) return openTransaction();
    if (/^#\/[^?]/.test(h)) return openLost(); // an address nothing here answers to; "#products" and the like are places on the shop page
    showView('home'); showActivePromo();
  };
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
  function goto(id) {
    closeMenu(true); closeSearch();
    const run = () => requestAnimationFrame(() => {
      if (id === 'top') return window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
      const t = document.getElementById(id); if (t) t.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
    });
    if (view !== 'home') { location.hash = '#/'; showView('home'); setTimeout(run, 60); } else { if (notice) { closeNotice(); later(); } run(); }
  }
  function onScroll() {
    el.hdr.classList.toggle('is-scrolled', window.scrollY > 8);
    if (view !== 'home') return;
    const y = window.scrollY + 190; let cur = 'top';
    ['categories', 'products', 'about', 'contact'].forEach((id) => { const s = document.getElementById(id); if (s && s.offsetTop <= y) cur = id; });
    $$('.nav a').forEach((a) => a.classList.toggle('is-active', a.dataset.nav === cur));
  }

  /* ======================================================================
     Events (delegated)
     ====================================================================== */
  document.addEventListener('click', (e) => {
    const nav = e.target.closest('a[data-nav]');
    if (nav && !nav.dataset.action) { e.preventDefault(); return goto(nav.dataset.nav); }
    if (el.sPanel.hidden === false && !e.target.closest('#search')) closeSearch();
    if (qOpen && !qOpen.wrap.contains(e.target) && !e.target.closest('[data-action=add-need-size]')) closeQty(true);
    if (e.target === el.scrim) { closeDrawer(); closeMenu(); return; }
    if (e.target === el.productScrim) return closeProduct();
    if (e.target === el.modal) return closeModal();
    const a = e.target.closest('[data-action]'); if (!a) return;
    const d = a.dataset; const act = d.action;
    if (a.tagName === 'A') e.preventDefault();
    const p = d.pid ? C.product(d.pid) : null;
    switch (act) {
      case 'goto': return goto(d.target);
      case 'goto-track': closeMenu(true); closeSearch(); return go('#/track');
      case 'shop-bestsellers': if (C.products.some((x) => inCol(x, 'bestsellers'))) { F.col = 'bestsellers'; F.cat = 'all'; F.q = ''; renderTabs(); renderCats(); renderGrid(); } return goto('products');
      case 'cat': closeSearch(); closeMenu(true); return setCategory(d.cat);
      case 'col': F.col = d.col; renderTabs(); renderGrid(); return;
      case 'clear-cat': return setCategory('all', { scroll: false });
      case 'clear-q': F.q = ''; el.sInput.value = ''; el.sClear.hidden = true; return renderGrid();
      case 'reset-filters': F.cat = 'all'; F.col = 'all'; F.q = ''; el.sInput.value = ''; el.sClear.hidden = true; renderTabs(); renderCats(); return renderGrid();
      case 'qpick': return openQty(a);
      case 'add-need-size': { const card = a.closest('[data-card]'); const b = card && card.querySelector('.qpick'); return b ? openQty(b, 'add') : openProduct(d.pid); }
      case 'pick-size': return pickSize(a, p);
      case 'add': {
        const v = C.variant(p, d.vid);
        if (!v || !C.inStock(v)) return toast('This pack size is currently out of stock');
        const cap = C.maxQty(v);
        if (S.qty(p.id, v.id) >= cap) return toast(`Only ${cap} available for ${p.displayName} · ${v.label}`);
        const host = a.closest('[data-card], .line'); const photo = host && host.querySelector('img');
        S.add(p.id, v.id, 1); flyToCart(photo);
        toast(`${p.displayName} · ${v.label} added`, d.quiet ? null : { label: 'View bag', fn: () => openDrawer('cart') });
        return;
      }
      case 'inc': {
        const v = C.variant(p, d.vid);
        if (v && S.qty(d.pid, d.vid) >= C.maxQty(v)) return toast(`Max available stock (${C.maxQty(v)}) reached`);
        return S.add(d.pid, d.vid, 1);
      }
      case 'dec': return S.add(d.pid, d.vid, -1);
      case 'remove': return S.remove(d.pid, d.vid);
      case 'wish': { const on = S.toggleWish(d.pid); if (on) toast('Saved to wishlist'); return; }
      case 'open-product': if (d.fromSearch) { S.addRecent(el.sInput.value); closeSearch(); } closeDrawer(true); closeMenu(true); return openProduct(d.pid, d.vid);
      case 'pd-size': {
        const pv = C.variant(C.product(PD.pid), d.vid); if (!pv) return; if (!C.inStock(pv)) return toast(`${pv.label} is out of stock right now`);
        PD.vid = d.vid; PD.qty = 1; ui.selected[PD.pid] = d.vid; renderPdBuy();
        const pr = $('.pd__price', el.product); if (pr) { pr.classList.remove('is-flash'); void pr.offsetWidth; pr.classList.add('is-flash'); }
        const again = $(`.qlist [data-vid="${CSS.escape(d.vid)}"]`, el.product); if (again) again.focus({ preventScroll: true });
        { const card = $(`[data-card="${PD.pid}"]`, el.grid); if (card) refreshCard(card); } return;
      }
      case 'pd-need-size': { const l = $('.qlist', el.product); if (l) { l.scrollIntoView({ block: 'nearest' }); l.classList.remove('is-nudge'); void l.offsetWidth; l.classList.add('is-nudge'); const f = $('.qopt:not([aria-disabled])', l); if (f) f.focus(); } return toast('Choose a quantity first'); }
      case 'pd-inc': {
        if (!PD.vid) return;
        const pp = C.product(PD.pid), v = C.variant(pp, PD.vid);
        const cap = Math.max(1, C.maxQty(v) - S.qty(PD.pid, PD.vid));
        PD.qty = Math.min(cap, PD.qty + 1);
        return renderPdBuy();
      }
      case 'pd-dec': PD.qty = Math.max(1, PD.qty - 1); return renderPdBuy();
      case 'pd-add': {
        const pp = C.product(PD.pid), v = PD.vid && C.variant(pp, PD.vid);
        if (!v || !C.inStock(v)) return toast('This pack size is out of stock');
        flyToCart($('.pd__media', el.product));
        S.add(pp.id, v.id, PD.qty);
        toast(`${PD.qty} × ${pp.displayName} · ${v.label} added`);
        PD.qty = 1; return renderPdBuy();
      }
      case 'close-modal': return closeModal();
      case 'close-product': return closeProduct();
      case 'open-cart': closeModal(true); closeProduct(); closeMenu(true); return openDrawer('cart');
      case 'open-wishlist': closeModal(true); closeProduct(); closeMenu(true); return openDrawer('wishlist');
      case 'open-account': closeDrawer(true); return openAccount();
      case 'open-menu': return openMenu();
      case 'close-menu': return closeMenu();
      case 'close-drawer': return closeDrawer();
      case 'drawer-shop': closeDrawer(); return goto('products');
      case 'checkout': closeDrawer(true); if (notice && notice.kind === 'denied') return reviewOrder(); location.hash = '#/checkout'; return;
      case 'back-shop': location.hash = '#/'; return goto('products');
      case 'edit-order': dropAttempt(); lastDone.set(null); renderCheckout(); return;
      case 'track-order': location.hash = '#/track?orderId=' + encodeURIComponent(PL._order.order.orderId); return;
      case 'copy-val': return copyText(d.val, `${d.what} copied`);
      case 'order-sent': lastDone.set(null); drafts.set(null); S.clear(); session.set(null); toast('Bag cleared — thank you!'); location.hash = '#/'; return;
      case 'order-mode': {
        draft = readForm();
        draft.mode = d.mode === 'Store Pickup' ? 'Store Pickup' : 'Home Delivery';
        renderCheckout();
        return;
      }
      case 'use-location': return useLocation(a);
      case 'clear-pin': draft.pinnedLocation = null; renderPinnedChip(); return;
      case 'notice-review': return reviewOrder();
      case 'notice-cart': closeNotice(); showView('home'); location.hash = '#/'; return openDrawer('cart');
      case 'notice-support': return supportChat();
      case 'service-retry': return retryService();
      case 'service-leave': return leaveService();
      case 'lost-home': e.preventDefault(); location.hash = '#/'; return showView('home');
      case 'lost-shop': e.preventDefault(); return goto('products');
      case 'net-retry': return retryNow(false);
      case 'net-check': return retryNow(true);
      case 'net-shop': showView('home'); location.hash = '#/'; return goto('products');
      case 'pay-with-upi': return payWithUpi(a);
      case 'cancel-pay-proc': return cancelPayProc();
      case 'close-promo': return dismissPromo(d.promoId);
      case 'order-handoff': return orderHandoff();
      case 'pay-later': dropAttempt(); lastDone.set(null); draft = Object.assign({}, readOrderDraft(), { pay: 'later' }); return renderCheckout();
      case 'copy-upi': return copyText(upiVpa(), 'UPI ID copied');
      case 'copy-msg': return copyText((PL._order && PL._order.message) || PL._lastMsg || '');
      case 'test-wa': return window.open('https://wa.me/?text=' + encodeURIComponent(PL._lastMsg || ''), '_blank');
      case 'policy': closeMenu(true); return openPolicy(d.policy);
      case 'share-store': return shareStore();
      case 'contact-wa': return contactWhatsApp();
      case 'run-search': el.sInput.value = d.q; return searchAll(d.q);
      case 'search-all': return searchAll();
      case 'clear-recent': S.clearRecent(); return renderSearchPanel();
      case 'forget-profile': S.state.profile = {}; PL.u.ls.set('pl.profile.v1', {}); drafts.set(null); if (!(attempt.get() || {}).unsure) attempt.set(null); toast('Saved details cleared'); return closeModal();
    }
  });

  document.addEventListener('submit', (e) => {
    if (e.target.id === 'coForm') e.preventDefault(); // Enter in a field never places the order: that takes the slider
    if (e.target.id === 'acctForm') {
      e.preventDefault();
      const name = $('#a_name').value.trim();
      const phone = $('#a_phone').value.replace(/\D/g, '');
      if (phone && !/^[6-9]\d{9}$/.test(phone)) return toast('Enter a valid 10-digit mobile number');
      S.saveProfile({ name, phone }); toast('Details saved on this device'); closeModal();
    }
  });
  document.addEventListener('input', (e) => {
    const f = e.target.closest('#coForm'); if (!f) return;
    if (e.target.name === 'phone') { const v = e.target.value.replace(/[^\d+\s]/g, ''); if (v !== e.target.value) e.target.value = v; }
    if (e.target.name === 'pin') e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
    const id = e.target.name || (e.target.id === 'f_terms' ? 'terms' : '');
    if (id && RULES[id]) {
      const w = e.target.closest('.field');
      if ((w && w.classList.contains('has-err')) || id === 'terms') { const d = readForm(); showErr(id, RULES[id](d[id])); }
    }
  });
  document.addEventListener('change', (e) => {
    if (e.target.name !== 'pay' || !e.target.closest('#coForm')) return;
    draft.pay = e.target.value;
    if (slides[0].state === 'error') setSlides('idle'); // the old message no longer applies
    const t = S.totals(orderMode());
    $$('.payopt').forEach((l) => l.classList.toggle('is-on', l.querySelector('input').checked));
    const w = $('#waExplain');
    if (w) w.innerHTML = explainInner(t);
  });
  document.addEventListener('focusout', (e) => {
    const t = e.target; if (!t.closest || !t.closest('#coForm') || !t.name || !RULES[t.name]) return;
    const d = readForm(); if (t.value.trim() || t.closest('.field').classList.contains('has-err')) showErr(t.name, RULES[t.name](d[t.name]));
  });
  document.addEventListener('keydown', (e) => {
    const qbox = (qOpen && qOpen.wrap.contains(e.target) && qOpen.wrap) || (e.target.closest && e.target.closest('.qlist'));
    if (qbox) {
      const opts = $$('.qopt', qbox); const i = opts.indexOf(document.activeElement);
      const go = (n) => { e.preventDefault(); opts[(n + opts.length) % opts.length].focus(); };
      if (e.key === 'ArrowDown') return go(i + 1);
      if (e.key === 'ArrowUp') return go(i < 0 ? opts.length - 1 : i - 1);
      if (e.key === 'Home') return go(0);
      if (e.key === 'End') return go(opts.length - 1);
      if (qOpen && qbox === qOpen.wrap) { if (e.key === 'Escape') { e.preventDefault(); return closeQty(); } if (e.key === 'Tab') closeQty(true); }
    }
    if (e.key === 'Tab' && PD && el.modal.hidden && el.drawer.hidden) { // keep the keyboard inside the open drawer
      const f = $$('button:not(:disabled),a[href],[tabindex="0"]', el.product).filter((x) => x.offsetParent && getComputedStyle(x).visibility !== 'hidden');
      const at = f.indexOf(document.activeElement);
      e.preventDefault(); f[at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); // every step ourselves: Safari's Tab skips buttons
    }
    if (e.key === 'Escape') { if (!el.modal.hidden) closeModal(); else if (!el.drawer.hidden) closeDrawer(); else if (PD) closeProduct(); else if (!el.menu.hidden) closeMenu(); else closeSearch(); }
    const m = e.target.closest && e.target.closest('.card__media');
    if (m && (e.key === 'Enter' || e.key === ' ') && e.target === m) { e.preventDefault(); openProduct(m.dataset.pid); }
  });
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t.tagName === 'IMG' && t.hasAttribute('data-fallback')) {
      t.replaceWith(Object.assign(document.createElement('div'), { className: 'ph', innerHTML: icon('leaf') + '<small>Photo coming soon</small>' }));
    }
  }, true);

  // search box wiring
  el.sInput.addEventListener('focus', openSearch);
  el.sInput.addEventListener('input', debounce(() => { if (el.sPanel.hidden) openSearch(); else renderSearchPanel(); }, 60));
  el.sInput.addEventListener('keydown', (e) => {
    const rows = $$('.sp__row', el.sPanel); const cur = rows.findIndex((r) => r.classList.contains('is-focus'));
    if (e.key === 'Enter') { e.preventDefault(); if (cur >= 0) return rows[cur].click(); return searchAll(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); if (!rows.length) return;
      rows.forEach((r) => r.classList.remove('is-focus'));
      const n = (cur + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      rows[n].classList.add('is-focus'); rows[n].scrollIntoView({ block: 'nearest' });
    }
  });
  el.sClear.addEventListener('click', () => { el.sInput.value = ''; if (F.q) { F.q = ''; renderGrid(); } renderSearchPanel(); el.sInput.focus(); });
  el.sort.addEventListener('change', () => { F.sort = el.sort.value; renderGrid(); });
  window.addEventListener('scroll', (() => { let r; return () => { if (r) return; r = requestAnimationFrame(() => { r = 0; onScroll(); }); }; })(), { passive: true });
  window.addEventListener('hashchange', route);

  /* ======================================================================
     Boot
     ====================================================================== */
  /* The business's own name, logo, colours, opening and announcement (admin portal → Settings). Without them, everything stays as built. */
  const BUILT = { name: cfg.brand.name, tagline: cfg.brand.tagline, title: document.title };
  // Screens are drawn with the built-in logo; a business with its own logo or name gets those instead.
  const dress = (root) => {
    const b = biz(); const name = b.name || BUILT.name; if (!b.logo && name === BUILT.name) return;
    $$('img[src$="assets/brand/logo.png"]', root).forEach((i) => {
      if (b.logo) { i.src = b.logo; i.alt = name; i.removeAttribute('width'); i.removeAttribute('height'); return; }
      const t = document.createElement('b'); t.className = 'brand-text'; t.setAttribute('data-brand', ''); t.textContent = name; i.replaceWith(t);
    });
  };
  PL.applyBusiness = () => {
    const b = biz(); const root = document.documentElement.style; const name = b.name || BUILT.name;
    if (name !== cfg.brand.name || (b.tagline && b.tagline !== cfg.brand.tagline)) {
      cfg.brand.name = name; if (b.tagline) cfg.brand.tagline = b.tagline; $$('[data-brand]').forEach((n) => { n.textContent = name; }); $$('[data-tagline]').forEach((n) => { n.textContent = cfg.brand.tagline; });
      TITLE = name === BUILT.name && cfg.brand.tagline === BUILT.tagline ? BUILT.title : [name, cfg.brand.tagline].filter(Boolean).join(' — ').replace(/\.$/, ''); if (view !== 'lost') document.title = TITLE;
    }
    dress(document);
    // its own colour: the shades made from it are in css/theme.css, one set for light and one for dark. The built-in palette stays exactly as designed.
    const own = b.color && b.color.toUpperCase() !== '#168A38'; document.documentElement.classList.toggle('own-color', Boolean(own)); if (own) root.setProperty('--biz', b.color); else root.removeProperty('--biz');
    let bar = $('#pausebar');
    if (b.acceptingOrders === false) { if (!bar) { bar = document.createElement('div'); bar.id = 'pausebar'; bar.setAttribute('role', 'status'); document.body.prepend(bar); } bar.textContent = b.pauseMessage; } else if (bar) bar.remove();
    showActivePromo();
  };

  /* ======================================================================
     Date-gated promotional pop-ups (backend filters expired/future promos;
     the frontend re-checks the window, honours displayDurationSeconds, and
     remembers a dismissed promo for this browser session).
     ====================================================================== */
  async function showActivePromo() {
    if (promoShown || promoBusy || promoChecked) return;
    if (view !== 'home' || notice || anyLayer()) return;
    promoBusy = true;
    let list = [];
    let fetched = false;
    try {
      const res = await PL.api.getActivePromotions();
      list = Array.isArray(res && res.promotions) ? res.promotions : [];
      fetched = true;
    } catch (e) { list = []; }
    promoBusy = false;
    if (!fetched) {
      // Older backend / offline: fall back to the business pop-up from settings, with the same gates.
      const bp = biz().popup;
      if (bp) list = [Object.assign({ id: 'business-popup', displayDurationSeconds: 8 }, bp, { linkUrl: bp.linkUrl || bp.link || '' })];
      else return; // settings may still be loading; applyBusiness() calls us again
    }
    promoChecked = true;
    if (promoShown || view !== 'home' || notice || anyLayer()) return;
    const now = Date.now();
    const live = list.filter((pr) => {
      if (!pr || !pr.id || !(pr.title || pr.text || pr.imageUrl)) return false;
      const s = Date.parse(pr.startAt), e = Date.parse(pr.endAt);
      if (Number.isFinite(s) && now < s) return false; // future promotion: hidden
      if (Number.isFinite(e) && now > e) return false; // expired promotion: hidden
      if (!Number.isFinite(s) && pr.id !== 'business-popup') return false;
      if (!Number.isFinite(e) && pr.id !== 'business-popup') return false;
      try { if (sessionStorage.getItem('pl.promo.dismissed.' + pr.id)) return false; } catch (err) { /* private mode */ }
      return true;
    });
    const active = live[0];
    if (!active) return;
    promoShown = true;
    promoId = active.id;
    const dur = Math.max(1, Math.min(120, Number(active.displayDurationSeconds) || 8));
    setTimeout(() => {
      if (!promoShown || view !== 'home' || notice || anyLayer()) { promoShown = false; promoChecked = false; return; } // never cover checkout/track/transaction or an open window
      const img = active.imageUrl
        ? (active.linkUrl
          ? `<a href="${esc(active.linkUrl)}" target="_blank" rel="noopener"><img class="promo__img" src="${esc(active.imageUrl)}" alt="${esc(active.title || 'Promotion')}"></a>`
          : `<img class="promo__img" src="${esc(active.imageUrl)}" alt="${esc(active.title || 'Promotion')}">`)
        : '';
      const cta = active.linkUrl ? `<a class="btn btn--primary" href="${esc(active.linkUrl)}" target="_blank" rel="noopener">See more</a>` : '';
      openModal(`<button class="modal__x" data-action="close-promo" data-promo-id="${esc(active.id)}" aria-label="Close promotion">${icon('close')}</button>
        <div class="dlg promo" style="text-align:center">
          <h3>${esc(active.title || cfg.brand.name)}</h3>
          ${active.text ? `<p style="white-space:pre-line;color:var(--ink2)">${esc(active.text)}</p>` : ''}
          ${img}
          <div class="acts">${cta || `<button class="btn btn--primary" data-action="close-promo" data-promo-id="${esc(active.id)}">Close</button>`}</div>
        </div>`);
      clearTimeout(promoTimer);
      promoTimer = setTimeout(() => dismissPromo(active.id), dur * 1000);
    }, 900);
  }
  function dismissPromo(id) {
    clearTimeout(promoTimer); promoTimer = null;
    const pid = id || promoId;
    if (pid) { try { sessionStorage.setItem('pl.promo.dismissed.' + pid, '1'); } catch (e) { /* private mode */ } }
    if (!el.modal.hidden && $('.promo', el.modalCard)) closeModal();
  }

  function boot() {
    renderHero(); renderCats(); renderTabs(); renderContact();
    el.grid.innerHTML = ui.skeleton(8);
    setTimeout(() => renderGrid(), reduceMotion() ? 0 : 280);
    syncCartUI(); syncWishUI(); route(); resumeOrder();
    // Live hydrate from backend API (catalogue + settings + stock caps)
    S.hydrateFromApi().then((live) => { if (!live) shopTrouble(); });
    const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting) { x.target.classList.add('is-in'); io.unobserve(x.target); } }), { threshold: 0.08, rootMargin: '0px 0px -40px 0px' }) : null;
    $$('.reveal').forEach((n) => (io ? io.observe(n) : n.classList.add('is-in')));
    onScroll();
  }
  boot();
})(window.PL);
