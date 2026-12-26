/* Catalogue access + cart / wishlist state (persisted in localStorage).
   Hydrates live catalogue, stock quantities, and store settings from /api/*.
   Prices are never stored in the cart: only product id, variant id and quantity. */
(function (PL) {
  const { ls } = PL.u;
  const cfg = (PL.config = window.PL_CONFIG);
  cfg.pickup = cfg.pickup || {
    enabled: true,
    note: 'Ready for pickup once confirmed on WhatsApp. Show your Order ID at the counter.'
  };
  cfg.requireGpsPin = Boolean(cfg.requireGpsPin);
  cfg.storeLocation = cfg.storeLocation || null;

  /* ---------- catalogue ---------- */
  let products = [];
  let byId = {};
  let categories = [];

  const discountPct = (v) => {
    if (!v || !v.mrp || v.price == null || v.mrp <= v.price) return 0;
    return Math.round(((v.mrp - v.price) / v.mrp) * 100);
  };
  const variantStock = (v) => {
    if (!v) return 0;
    if (typeof v.stockQty === 'number' && Number.isFinite(v.stockQty)) return Math.max(0, Math.floor(v.stockQty));
    return v.available ? (cfg.maxQtyPerItem || 20) : 0;
  };
  const variantInStock = (v) => Boolean(v && v.available && v.price != null && variantStock(v) > 0);
  const variantMax = (v) => Math.min(cfg.maxQtyPerItem || 20, variantStock(v));

  function applyCatalogue(raw) {
    const srcProducts = (raw && Array.isArray(raw.products) ? raw.products : []);
    const srcCats = (raw && Array.isArray(raw.categories) ? raw.categories : []);
    products = srcProducts
      .map((p) => {
        const activeVariants = (p.variants || [])
          .map((v) => Object.assign({}, v, {
            stockQty: typeof v.stockQty === 'number' ? Math.max(0, Math.floor(v.stockQty)) : (v.available ? (cfg.maxQtyPerItem || 20) : 0),
            available: Boolean(v.available && v.price != null && (typeof v.stockQty !== 'number' || v.stockQty > 0))
          }))
          .filter((v) => v.price != null);
        return Object.assign({}, p, { variants: activeVariants });
      })
      .filter((p) => p.active !== false && p.variants.some((v) => v.available));
    byId = Object.fromEntries(products.map((p) => [p.id, p]));
    categories = srcCats
      .map((c) => Object.assign({}, c, { count: products.filter((p) => p.categoryId === c.id).length }))
      .filter((c) => c.count > 0);

    // Sync category images & icons provided by DB
    categories.forEach((c) => {
      if (c.image && !cfg.categoryImages[c.id]) cfg.categoryImages[c.id] = c.image;
      if (c.icon && !cfg.categoryIcons[c.id]) cfg.categoryIcons[c.id] = c.icon;
    });

    C.products = products;
    C.categories = categories;
    C.byId = byId;
  }

  function applyRemoteSettings(s) {
    if (!s || typeof s !== 'object') return;
    if (typeof s.whatsappNumber === 'string') {
      const trimmed = s.whatsappNumber.trim();
      if (!trimmed) cfg.whatsapp.number = '';
      else {
        const check = PL.validateWhatsApp ? PL.validateWhatsApp(trimmed, '91') : { valid: true, normalized: trimmed.replace(/\D/g, '') };
        if (check.valid) cfg.whatsapp.number = check.normalized;
      }
    }
    if (typeof s.upiVpa === 'string') cfg.payment.upi.vpa = s.upiVpa.trim();
    if (typeof s.upiPayeeName === 'string' && s.upiPayeeName.trim()) cfg.payment.upi.payeeName = s.upiPayeeName.trim();
    if (typeof s.upiMerchantCode === 'string') cfg.payment.upi.merchantCode = s.upiMerchantCode.trim();
    if ('deliveryCharge' in s) cfg.delivery.charge = typeof s.deliveryCharge === 'number' ? s.deliveryCharge : null;
    if ('freeDeliveryAbove' in s) cfg.delivery.freeAbove = typeof s.freeDeliveryAbove === 'number' ? s.freeDeliveryAbove : null;
    if (typeof s.deliveryNote === 'string') cfg.delivery.note = s.deliveryNote;
    if (typeof s.pickupEnabled === 'boolean') cfg.pickup.enabled = s.pickupEnabled;
    if (typeof s.pickupNote === 'string') cfg.pickup.note = s.pickupNote;
    if (typeof s.requireGpsPin === 'boolean') cfg.requireGpsPin = s.requireGpsPin;
    if (typeof s.storeAddress === 'string') cfg.contact.address = s.storeAddress;
    if (typeof s.storeHours === 'string') cfg.contact.hours = s.storeHours;
    if (typeof s.contactPhone === 'string') cfg.contact.phone = s.contactPhone;
    if (typeof s.contactEmail === 'string') cfg.contact.email = s.contactEmail;
    if ('storeLocation' in s) cfg.storeLocation = s.storeLocation || null;
    if (typeof s.socialInstagram === 'string') cfg.social.instagram = s.socialInstagram;
    if (typeof s.socialFacebook === 'string') cfg.social.facebook = s.socialFacebook;
    if (typeof s.socialYoutube === 'string') cfg.social.youtube = s.socialYoutube;
    if (typeof s.policyPrivacy === 'string') cfg.policies.privacy = s.policyPrivacy;
    if (typeof s.policyTerms === 'string') cfg.policies.terms = s.policyTerms;
    if (typeof s.policyDelivery === 'string') cfg.policies.delivery = s.policyDelivery;
    if (typeof s.policyRefund === 'string') cfg.policies.refund = s.policyRefund;
    if (typeof s.policyCancellation === 'string') cfg.policies.cancellation = s.policyCancellation;
    if (typeof s.policyShop === 'string') cfg.policies.shop = s.policyShop;
    if (s.business && typeof s.business === 'object') { cfg.business = s.business; if (PL.applyBusiness) PL.applyBusiness(); }
  }

  const C = (PL.catalog = {
    products: [],
    categories: [],
    byId: {},
    product: (id) => byId[id],
    variant: (p, vid) => p && p.variants.find((v) => v.id === vid),
    defaultVariant: (p) => (p && (p.variants.find(variantInStock) || p.variants[0])) || null,
    discountPct,
    maxDiscount: (p) => Math.max(0, ...p.variants.filter((v) => v.price != null).map(discountPct)),
    minPrice: (p) => {
      const priced = p.variants.filter((v) => v.price != null && (variantInStock(v) || !p.variants.some(variantInStock)));
      return priced.length ? Math.min(...priced.map((v) => v.price)) : 0;
    },
    stockQty: variantStock,
    inStock: variantInStock,
    maxQty: variantMax
  });

  // Initial synchronous seed from static catalogue.js so first paint is instant
  applyCatalogue(window.PL_CATALOGUE || { categories: [], products: [] });

  /* ---------- state ---------- */
  const K = { cart: 'pl.cart.v1', wish: 'pl.wish.v1', recent: 'pl.recent.v1', profile: 'pl.profile.v1' };
  const state = {
    cart: ls.get(K.cart, {}),      // { "pid|vid": qty }
    wish: ls.get(K.wish, []),
    recent: ls.get(K.recent, []),
    profile: ls.get(K.profile, {}),
    syncStatus: 'loading',         // 'loading' | 'live' | 'offline'
    lastSyncedAt: null
  };
  const subs = new Set();
  const emit = (what) => subs.forEach((fn) => fn(what));
  const key = (pid, vid) => pid + '|' + vid;

  // Drop or clamp anything that no longer exists / exceeded live stock
  const sanitize = () => {
    let changed = false;
    Object.keys(state.cart).forEach((k) => {
      const [pid, vid] = k.split('|');
      const p = byId[pid];
      const v = PL.catalog.variant(p, vid);
      if (!p || !v || !variantInStock(v) || !(state.cart[k] > 0)) {
        delete state.cart[k];
        changed = true;
      } else {
        const cap = variantMax(v);
        const next = Math.min(cap, Math.floor(state.cart[k]));
        if (next !== state.cart[k]) { state.cart[k] = next; changed = true; }
      }
    });
    state.wish = state.wish.filter((id) => byId[id]);
    if (changed) persistCart();
  };
  const persistCart = () => ls.set(K.cart, state.cart);
  sanitize();

  const S = (PL.store = {
    state,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    get maxQ() { return cfg.maxQtyPerItem || 20; },
    variantMax: (v) => variantMax(v),
    applyCatalogueDirect(data) {
      applyCatalogue(data);
      sanitize();
      state.syncStatus = 'live';
      state.lastSyncedAt = new Date().toISOString();
      emit({ type: 'catalog' });
      emit({ type: 'cart', delta: 0 });
    },
    applySettingsDirect(settings) {
      applyRemoteSettings(settings);
      emit({ type: 'settings' });
      emit({ type: 'cart', delta: 0 });
    },
    async hydrateFromApi() {
      if (!PL.api) return false;
      state.syncStatus = 'loading';
      emit({ type: 'sync' });
      try {
        const [catData, settings, policyData, payCfg] = await Promise.all([
          PL.api.getCatalog(false),
          PL.api.getSettings().catch(() => null),
          PL.api.getPolicies ? PL.api.getPolicies().catch(() => null) : Promise.resolve(null),
          PL.api.getPaymentConfig ? PL.api.getPaymentConfig().catch(() => null) : Promise.resolve(null)
        ]);
        if (catData && Array.isArray(catData.products)) applyCatalogue(catData);
        if (settings) applyRemoteSettings(settings);
        // Real gateway availability (public key id only) decides between Razorpay Checkout and the UPI intent.
        if (payCfg && typeof payCfg === 'object') cfg.paymentGateway = { provider: payCfg.provider || '', keyId: payCfg.keyId || '', enabled: Boolean(payCfg.enabled) };
        const policies = policyData && policyData.policies;
        if (policies && typeof policies === 'object') {
          Object.keys(cfg.policies).forEach((k) => { if (typeof policies[k] === 'string' && policies[k]) cfg.policies[k] = policies[k]; });
        }
        sanitize();
        state.syncStatus = 'live';
        state.lastSyncedAt = new Date().toISOString();
        emit({ type: 'catalog' });
        emit({ type: 'settings' });
        emit({ type: 'cart', delta: 0 });
        emit({ type: 'wish' });
        return true;
      } catch (e) {
        state.syncStatus = 'offline';
        emit({ type: 'sync', error: e.message });
        return false;
      }
    },
    qty: (pid, vid) => state.cart[key(pid, vid)] || 0,
    productQty: (pid) => Object.keys(state.cart).filter((k) => k.startsWith(pid + '|')).reduce((n, k) => n + state.cart[k], 0),
    add(pid, vid, n = 1) { return S.set(pid, vid, S.qty(pid, vid) + n); },
    set(pid, vid, q) {
      const p = byId[pid];
      const v = PL.catalog.variant(p, vid);
      if (!p || !v || !variantInStock(v)) return 0;
      const k = key(pid, vid);
      const before = state.cart[k] || 0;
      const cap = variantMax(v);
      q = Math.max(0, Math.min(cap, Math.floor(q)));
      if (q === 0) delete state.cart[k]; else state.cart[k] = q;
      persistCart();
      emit({ type: 'cart', pid, vid, delta: q - before });
      return q;
    },
    remove(pid, vid) { S.set(pid, vid, 0); },
    clear() { state.cart = {}; persistCart(); emit({ type: 'cart', delta: 0 }); },
    lines() {
      return Object.keys(state.cart).map((k) => {
        const [pid, vid] = k.split('|');
        const product = byId[pid];
        const variant = PL.catalog.variant(product, vid);
        const qty = state.cart[k];
        if (!product || !variant) return null;
        return {
          key: k,
          product,
          variant,
          qty,
          unit: variant.price,
          line: variant.price * qty,
          mrpLine: variant.mrp && variant.mrp > variant.price ? variant.mrp * qty : variant.price * qty
        };
      }).filter(Boolean);
    },
    totals(orderMode = 'Home Delivery') {
      const lines = S.lines();
      const count = lines.reduce((n, l) => n + l.qty, 0);
      const subtotal = lines.reduce((n, l) => n + l.line, 0);
      const savings = lines.reduce((n, l) => n + (l.mrpLine - l.line), 0);
      const d = cfg.delivery || {};
      let delivery = null, deliveryLabel = 'Confirmed on WhatsApp';
      const freeAbove = typeof d.freeAbove === 'number' && d.freeAbove > 0 ? d.freeAbove : null;
      if (orderMode === 'Store Pickup') {
        delivery = 0;
        deliveryLabel = 'Free (Pickup)';
      } else if (freeAbove !== null && subtotal >= freeAbove) {
        delivery = 0;
        deliveryLabel = 'Free';
      } else if (typeof d.charge === 'number') {
        delivery = d.charge;
        deliveryLabel = d.charge === 0 ? 'Free' : PL.u.money(d.charge);
      }
      const freeLeft = orderMode === 'Store Pickup' || freeAbove === null ? null : Math.max(0, freeAbove - subtotal);
      return {
        lines,
        count,
        subtotal,
        savings,
        delivery,
        deliveryLabel,
        total: subtotal + (delivery || 0),
        deliveryKnown: delivery !== null,
        freeAbove: orderMode === 'Store Pickup' ? null : freeAbove,
        freeLeft
      };
    },
    /* wishlist */
    isWish: (pid) => state.wish.includes(pid),
    toggleWish(pid) {
      const i = state.wish.indexOf(pid);
      if (i >= 0) state.wish.splice(i, 1); else state.wish.unshift(pid);
      ls.set(K.wish, state.wish);
      emit({ type: 'wish', pid, on: i < 0 });
      return i < 0;
    },
    /* recent searches */
    addRecent(q) {
      q = (q || '').trim(); if (q.length < 2) return;
      state.recent = [q, ...state.recent.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 6);
      ls.set(K.recent, state.recent);
    },
    clearRecent() { state.recent = []; ls.set(K.recent, []); },
    saveProfile(p) { state.profile = Object.assign({}, state.profile, p); ls.set(K.profile, state.profile); }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === K.cart) { state.cart = ls.get(K.cart, {}); sanitize(); emit({ type: 'cart', delta: 0 }); }
    if (e.key === K.wish) { state.wish = ls.get(K.wish, []); emit({ type: 'wish' }); }
  });
})(window.PL);
