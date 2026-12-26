/* Paramparik Life — API client, WhatsApp validator & location URL helpers.
   Ported & adapted from Project B (src/utils/api.js, whatsapp.js, location.js). */
(function (PL) {
  async function requestJson(url, options = {}) {
    const isHttp = location.protocol === 'http:' || location.protocol === 'https:';
    if (!isHttp) {
      const err = new Error('API unavailable when opened as a local file. Run python3 server.py.');
      err.status = 0;
      err.offline = true;
      throw err;
    }
    const { timeout, ...rest } = options;
    const headers = Object.assign({ 'Content-Type': 'application/json' }, rest.headers || {});
    const stop = timeout && 'AbortController' in window ? new AbortController() : null; // gives up on a connection that never answers
    const timer = stop ? setTimeout(() => stop.abort(), timeout) : 0;
    let res, data;
    try {
      res = await fetch(url, Object.assign({ credentials: 'same-origin' }, rest, { headers }, stop ? { signal: stop.signal } : {}));
      data = await res.json().catch((e) => { if (stop && stop.signal.aborted) throw e; return {}; });
    } catch (e) {
      const err = new Error('Unable to reach server. Please check your connection.');
      err.status = 0;
      err.offline = true;
      throw err;
    } finally { clearTimeout(timer); }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  /* ---------------- WhatsApp validation (from Project B) ---------------- */
  function validateWhatsAppNumber(whatsappNumber, defaultCountryCode = '91') {
    const raw = String(whatsappNumber || '').trim();
    if (!raw) return { valid: false, normalized: '', e164: '', error: 'Store WhatsApp number is missing.' };
    const hasPlus = raw.startsWith('+');
    const hasDoubleZero = !hasPlus && raw.startsWith('00');
    let digits = raw.replace(/[^\d]/g, '');
    if (!digits) return { valid: false, normalized: '', e164: '', error: `Invalid WhatsApp number "${raw}": no digits found.` };
    if (hasDoubleZero && digits.length > 10) digits = digits.slice(2);

    if (defaultCountryCode === '91') {
      if (digits.startsWith('91') && (hasPlus || hasDoubleZero || digits.length >= 11)) {
        const sub = digits.slice(2);
        if (sub.length !== 10) return { valid: false, normalized: '', e164: '', error: `Expected 10 digits after +91 (got ${sub.length}).` };
        if (!/^[6-9]\d{9}$/.test(sub)) return { valid: false, normalized: '', e164: '', error: 'Indian mobile number must start with 6, 7, 8, or 9.' };
        return { valid: true, normalized: '91' + sub, e164: '+91' + sub, error: '' };
      }
      if (!hasPlus && !hasDoubleZero && digits.startsWith('0') && digits.length === 11) {
        const sub = digits.slice(1);
        if (!/^[6-9]\d{9}$/.test(sub)) return { valid: false, normalized: '', e164: '', error: 'Indian mobile number must start with 6, 7, 8, or 9.' };
        return { valid: true, normalized: '91' + sub, e164: '+91' + sub, error: '' };
      }
      if (!hasPlus && !hasDoubleZero && digits.length === 10) {
        if (!/^[6-9]\d{9}$/.test(digits)) return { valid: false, normalized: '', e164: '', error: 'Indian mobile number must start with 6, 7, 8, or 9.' };
        return { valid: true, normalized: '91' + digits, e164: '+91' + digits, error: '' };
      }
    }

    if ((hasPlus || hasDoubleZero) && digits.length >= 8 && digits.length <= 15) {
      return { valid: true, normalized: digits, e164: '+' + digits, error: '' };
    }
    if (!hasPlus && !hasDoubleZero && digits.length >= 11 && digits.length <= 15 && !digits.startsWith('0')) {
      return { valid: true, normalized: digits, e164: '+' + digits, error: '' };
    }
    return { valid: false, normalized: '', e164: '', error: `Incomplete WhatsApp number (${digits.length} digits) or missing country code.` };
  }

  /* ---------------- Google Maps helpers (from Project B) ---------------- */
  const mapsPinUrl = (lat, lng) => `https://maps.google.com/?q=${encodeURIComponent(lat)},${encodeURIComponent(lng)}`;
  const mapsEmbedUrl = (lat, lng) => `https://maps.google.com/maps?q=${encodeURIComponent(lat)},${encodeURIComponent(lng)}&z=16&output=embed`;
  function mapsDirectionsUrl(storeLocation, storeAddress, destLat, destLng) {
    const hasCoords = storeLocation && typeof storeLocation.lat === 'number' && typeof storeLocation.lng === 'number';
    const origin = hasCoords ? `${storeLocation.lat},${storeLocation.lng}` : String(storeAddress || '').trim();
    if (!origin) return mapsPinUrl(destLat, destLng);
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destLat + ',' + destLng)}&travelmode=driving`;
  }

  PL.validateWhatsApp = validateWhatsAppNumber;
  PL.maps = { pinUrl: mapsPinUrl, embedUrl: mapsEmbedUrl, directionsUrl: mapsDirectionsUrl };

  PL.api = {
    req: requestJson,
    health: (ms) => requestJson('/api/health', { method: 'GET', cache: 'no-store', timeout: ms || 8000 }),
    getCatalog: (includeInactive = false) =>
      requestJson(`/api/catalog${includeInactive ? '?includeInactive=1' : ''}`, { method: 'GET' }),
    createProduct: (payload) => requestJson('/api/catalog', { method: 'POST', body: JSON.stringify(payload) }),
    updateProduct: (payload) => requestJson('/api/catalog', { method: 'PUT', body: JSON.stringify(payload) }),
    deleteProduct: (id) => requestJson(`/api/catalog?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
    resetCatalog: (mode = 'missing', confirm = '') =>
      requestJson('/api/catalog/reset', { method: 'POST', body: JSON.stringify({ mode, confirm }) }),

    getSettings: () => requestJson('/api/settings', { method: 'GET' }).then((d) => d.settings || {}),
    updateSettings: (payload) => requestJson('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),

    createOrder: (payload) => requestJson('/api/orders', { method: 'POST', body: JSON.stringify(payload), timeout: 30000 }),
    findOrder: (requestId) => requestJson('/api/orders/attempt', { method: 'POST', body: JSON.stringify({ requestId }), timeout: 9000 }), // did this attempt create an order?
    trackOrder: (orderId, phone) => requestJson('/api/orders/track', { method: 'POST', body: JSON.stringify({ orderId, phone }), timeout: 20000 }),
    getOrders: (status = '') =>
      requestJson(`/api/orders${status ? '?status=' + encodeURIComponent(status) : ''}`, { method: 'GET' }),
    updateOrderStatus: (orderId, status, adjustStock = true) =>
      requestJson('/api/orders', { method: 'PUT', body: JSON.stringify({ orderId, status, adjustStock }) }),

    /* Customer payment flow: attempt → status polling happens ONLY on #/transaction. */
    createPaymentAttempt: (orderId, phone) =>
      requestJson(`/api/orders/${encodeURIComponent(orderId)}/payment-attempt`, { method: 'POST', body: JSON.stringify({ phone }) }),
    cancelPaymentAttempt: (orderId, phone, attemptId = '') =>
      requestJson(`/api/orders/${encodeURIComponent(orderId)}/payment-attempt`, { method: 'POST', body: JSON.stringify({ phone, action: 'cancel', attemptId }) }),
    getPaymentStatus: (orderId, phone) =>
      requestJson(`/api/orders/${encodeURIComponent(orderId)}/payment-status?phone=${encodeURIComponent(phone)}`, { method: 'GET' }),
    createGatewayCheckout: (orderId, phone, attemptId) =>
      requestJson(`/api/orders/${encodeURIComponent(orderId)}/gateway-checkout`, { method: 'POST', body: JSON.stringify({ phone, attemptId }) }),
    getPaymentConfig: () => requestJson('/api/payment-config', { method: 'GET' }),
    dispatchWhatsapp: (orderId, phone) =>
      requestJson(`/api/orders/${encodeURIComponent(orderId)}/whatsapp-dispatch`, { method: 'POST', body: JSON.stringify({ phone }) }),
    getPolicies: () => requestJson('/api/policies', { method: 'GET' }),
    getActivePromotions: () => requestJson('/api/promotions/active', { method: 'GET' })
  };
})(window.PL);
