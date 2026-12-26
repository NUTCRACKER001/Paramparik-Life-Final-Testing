/* Orders: list with filters + a detail drawer to see exactly what was ordered, prepare it, take payment, and send the order sheet. */
(function () {
  'use strict';
  const PA = window.PA; const { $, $$, esc, money, ic, fmtDT, ago, plural, pill, STATUS, PAY, debounce } = PA;
  const FLOW = ['pending', 'confirmed', 'preparing', 'packed', 'ready', 'shipped', 'delivered'];
  const NEXT_LABEL = { confirmed: 'Confirm order', preparing: 'Start preparing', packed: 'Mark as packed', ready: 'Mark ready for dispatch', shipped: 'Mark as dispatched', delivered: 'Mark as delivered' };
  const STEP_LABEL = { pending: 'Placed', confirmed: 'Confirmed', preparing: 'Preparing', packed: 'Packed', ready: 'Ready', shipped: 'Dispatched', delivered: 'Delivered' };
  const F = { view: '', q: '', payment: '', from: '', to: '', page: 1 };
  const CHECKOUT = { upi: 'UPI app (chosen at checkout)', later: 'Pay later (on WhatsApp)' };
  const VIA = { upi: 'UPI', credit_card: 'Credit card', debit_card: 'Debit card', netbanking: 'Net banking', cash: 'Cash', other: 'Other' };
  const VIEWS = [['', 'All orders', 'all'], ['new', 'New', 'new'], ['verify', 'UPI awaiting payment', 'verify'], ['pending_payment', 'Pending payment', 'pending_payment'], ['paid', 'Paid', 'paid'], ['preparing', 'Preparing', 'preparing'],
    ['packed', 'Packed', 'packed'], ['dispatched', 'Dispatched', 'dispatched'], ['delivered', 'Delivered', 'delivered'], ['cancelled', 'Cancelled', 'cancelled']];
  const ACT_LABEL = { status: 'Status changed', prepared: 'Prepared', unprepared: 'Un-ticked', note: 'Note', whatsapp_prepared: 'WhatsApp message prepared', whatsapp_opened: 'WhatsApp opened', whatsapp_copied: 'Message copied', pdf_generated: 'PDF generated', pdf_downloaded: 'PDF downloaded',
    payment_recorded: 'Payment recorded', payment_status: 'Payment status changed',
  };
  const COMMS = ['whatsapp_prepared', 'whatsapp_opened', 'whatsapp_copied', 'pdf_generated', 'pdf_downloaded'];
  const payPill = (s) => pill(s === 'unpaid' ? 'unpaid' : s, PAY[s] || s);
  const shortName = PA.shortName;

  const qs = () => Object.entries(F).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

  const chips = (v) => VIEWS.map(([k, l, key]) => `<button class="chip ${F.view === k ? 'is-on' : ''}" data-act="ofilter" data-s="${k}">${l} <b>${v[key] === undefined ? '·' : v[key]}</b></button>`).join('');
  PA.views.orders = async (host) => {
    if (PA.ordersFilter) { const pf = PA.ordersFilter; Object.assign(F, { view: '', q: '', payment: '', from: '', to: '', page: 1 }, pf); if (pf.status) F.view = { pending: 'new', delivered: 'delivered', cancelled: 'cancelled', shipped: 'dispatched' }[pf.status] || ''; delete F.status; PA.ordersFilter = null; }
    host.innerHTML = `<div class="page">
      <div class="page__head"><div><h1>Orders</h1><p>See what each customer ordered, prepare it, and track it from placed to delivered.</p></div>
        ${PA.can('orders.export') ? `<a class="btn btn--ghost" id="csv" data-act="csv" href="#">${ic('down')} Export CSV</a>` : ''}</div>
      <div class="hscroll" id="ochips">${chips({})}</div>
      <div class="toolbar">
        <div class="search">${ic('search')}<input class="inp" id="oq" type="search" placeholder="Search order ID, customer name or phone" value="${esc(F.q)}" aria-label="Search orders"></div>
        <select class="inp" id="opay" style="width:auto" aria-label="Payment status"><option value="">Any payment</option>${Object.entries(PAY).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
        <input class="inp" id="ofrom" type="date" style="width:auto" aria-label="From date" value="${esc(F.from)}"><input class="inp" id="oto" type="date" style="width:auto" aria-label="To date" value="${esc(F.to)}">
      </div>
      <section class="panel tbl-wrap"><div class="tbl cols-orders"><div class="th"><span class="c-no">Order</span><span class="c-cust">Customer &amp; products</span><span class="c-loc">Location</span><span class="c-items num">Items</span><span class="c-total num">Total</span><span class="c-pay">Payment</span><span class="c-status">Status</span><span class="c-when end">Placed</span></div><div id="olist">${'<div class="tr tr--wait"><div class="skel"></div></div>'.repeat(8)}</div></div><div class="pager" id="opager"></div></section></div>`;
    $('#opay').value = F.payment;
    $('#oq').addEventListener('input', debounce((e) => { F.q = e.target.value.trim(); F.page = 1; load(); }, 300));
    $('#opay').addEventListener('change', (e) => { F.payment = e.target.value; F.page = 1; load(); });
    $('#ofrom').addEventListener('change', (e) => { F.from = e.target.value; F.page = 1; load(); });
    $('#oto').addEventListener('change', (e) => { F.to = e.target.value; F.page = 1; load(); });
    await load();
  };

  const prodLine = (ps) => { if (!ps || !ps.length) return ''; const shown = ps.slice(0, 2).map((p) => `${p.qty} × ${esc(p.name)} <span class="muted">${esc(p.variant)}</span>`).join(' · '); return `<div class="prodline">${shown}${ps.length > 2 ? ` <b>+${ps.length - 2} more</b>` : ''}</div>`; };

  let asked = 0; // answers can come back out of order when typing quickly: only the newest question's answer is shown
  async function load() {
    const list = $('#olist'); if (!list) return; const mine = ++asked;
    let d; try { d = await PA.get('/orders?' + qs()); if (mine !== asked || !list.isConnected) return; } catch (e) { if (mine !== asked) return; list.innerHTML = `<div class="empty">${ic('warn')}<h3>Couldn’t load orders</h3><p>${esc(e.message)}</p></div>`; return; }
    const v = d.views || {}; const all = v.all || 0; PA.state.pending = (d.counts || {}).pending || 0; PA.updateBadge();
    $('#ochips').innerHTML = chips(Object.fromEntries(VIEWS.map(([, , key]) => [key, v[key] || 0])));
    if (!d.rows.length) {
      list.innerHTML = `<div class="empty">${ic('orders')}<h3>${all ? 'No orders match these filters' : 'No orders yet'}</h3><p>${all ? 'Try a different filter or clear the search.' : 'When a customer checks out on the shop, the order appears here within seconds.'}</p>${all ? '<br><button class="btn btn--soft" data-act="oclear">Clear filters</button>' : ''}</div>`;
    } else {
      list.innerHTML = d.rows.map((o) => `<button class="tr ${o.seen ? '' : 'is-new'}" data-act="open-order" data-id="${esc(o.id)}">
        <div class="c-no"><div class="nm">${o.seen ? '' : '<span class="dot-new" title="Not opened yet"></span>'}${esc(o.number)}</div><div class="sub">${fmtDT(o.created_at)}</div></div>
        <div class="c-cust"><div class="nm cut">${esc(o.name)}</div><div class="sub">${esc(o.phone)}</div>${prodLine(o.products)}</div>
        <div class="c-loc c-hide"><div>${esc(o.city)}</div><div class="sub">${esc(o.pickup ? '' : o.state)}</div></div>
        <div class="c-items c-hide num">${o.items || 0}${o.lines && !['pending', 'cancelled'].includes(o.status) ? `<div class="sub">${o.prepared}/${o.lines} ready</div>` : ''}</div>
        <div class="c-total nm num">${money(o.total)}${o.coupon_code ? `<div class="sub">${esc(o.coupon_code)}</div>` : ''}</div>
        <div class="c-pay">${payPill(o.payment_status)}</div>
        <div class="c-status">${pill(o.status, STATUS[o.status] || o.status)}</div>
        <div class="c-when sub end">${ago(o.created_at)}</div></button>`).join('');
    }
    $('#opager').innerHTML = `<span class="muted small">${plural(d.total, 'order')}${d.pages > 1 ? ` · page ${d.page} of ${d.pages}` : ''}</span>
      <span class="row"><button class="btn btn--ghost btn--sm" data-act="opage" data-d="-1" ${d.page <= 1 ? 'disabled' : ''}>Previous</button><button class="btn btn--ghost btn--sm" data-act="opage" data-d="1" ${d.page >= d.pages ? 'disabled' : ''}>Next</button></span>`;
    const csv = $('#csv'); if (csv) csv.setAttribute('href', '/api/admin/orders/export.csv?' + qs().replace(/&?page=\d+/, ''));
  }
  PA.views.reloadOrders = load;
  PA.acts.ofilter = (b) => { F.view = b.dataset.s; F.page = 1; $$('[data-act=ofilter]').forEach((x) => x.classList.toggle('is-on', x === b)); load(); };
  PA.acts.opage = (b) => { F.page = Math.max(1, F.page + Number(b.dataset.d)); load(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  PA.acts.oclear = () => { Object.assign(F, { view: '', q: '', payment: '', from: '', to: '', page: 1 }); $('#oq').value = ''; $('#opay').value = ''; $('#ofrom').value = ''; $('#oto').value = ''; load(); };
  PA.acts.csv = (b) => { window.location.href = b.getAttribute('href'); };

  /* ---------- order detail drawer ---------- */
  const invBadge = (inv) => {
    const map = { ok: ['ok', 'In stock'], low: ['low', 'Restock soon'], short: ['short', 'Insufficient'], untracked: ['na', 'Not tracked'], missing: ['short', 'Not in catalogue'], cancelled: ['na', 'Cancelled'], done: ['ok', 'Fulfilled'] };
    const [c, t] = map[inv.state] || ['na', inv.label || '—']; return `<span class="inv inv--${c}">${t}</span>`;
  };
  const invNumbers = (it) => {
    const inv = it.inventory;
    if (inv.available == null || ['cancelled', 'done'].includes(inv.state)) return '';
    return `<div class="invnums"><span><small>Need</small><b>${it.qty}</b></span><span><small>On hand</small><b>${inv.available}</b></span><span><small>After</small><b class="${inv.after < 0 ? 'neg' : ''}">${inv.after}</b></span></div>`;
  };

  let opening = 0;
  PA.openOrder = async (id) => {
    const mine = ++opening; const now = $('[data-oid]'); if (!now || now.dataset.oid !== id) PA.drawer(`<div class="drawer__head"><div class="grow"><h2>${esc(id)}</h2><div class="muted small">Opening…</div></div><button class="icon-btn" data-act="close-drawer" aria-label="Close">${ic('close')}</button></div>
      <div class="drawer__body" aria-busy="true"><div class="skel" style="height:86px"></div><div class="skel" style="height:46px"></div><div class="skel" style="height:190px"></div><div class="skel" style="height:150px"></div></div>`); // something happens the moment an order is pressed
    let d; try { d = await PA.get('/orders/' + encodeURIComponent(id)); if (mine !== opening || !$('#drawerWrap .drawer:not(.is-out)')) return; } catch (e) { if (mine !== opening) return; PA.closeDrawer(); PA.toast(e.message, { type: 'err' }); return PA.go('#/orders'); }
    const o = d.order; const cancelled = o.status === 'cancelled'; const idx = FLOW.indexOf(o.status); const next = FLOW[idx + 1]; const owner = PA.can('orders.override'); const full = PA.can('orders.status');
    const addr = [o.flat, o.address, o.area, o.city, o.state, o.pin].filter(Boolean).join(', ');
    const maps = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(o.lat && o.lon ? `${o.lat},${o.lon}` : addr);
    const waText = `Hi ${o.name}, this is ${PA.brand.name}. Your order ${o.number} is ${(STATUS[o.status] || o.status).toLowerCase()}${o.tracking_id ? ` (${o.courier ? o.courier + ' ' : ''}tracking ${o.tracking_id})` : ''}. Thank you for choosing us!`;
    const waCust = `https://wa.me/91${o.phone}?text=${encodeURIComponent(waText)}`;
    const tierPill = d.customer.tier === 'loyal' ? pill('loyal', 'Loyal customer') : d.customer.tier === 'returning' ? pill('returning', 'Returning') : pill('new', 'First order');
    const steps = FLOW.map((s, i) => `<div class="st ${!cancelled && i < idx ? 'done' : ''} ${!cancelled && i === idx ? 'now done' : ''}"><i>${!cancelled && i <= idx ? ic('check') : ''}</i>${STEP_LABEL[s]}</div>`).join('');
    const pct = d.prep.total ? Math.round((d.prep.prepared / d.prep.total) * 100) : 0;
    const canTick = !cancelled && (full || o.status !== 'pending') && !['packed', 'ready', 'shipped', 'delivered'].includes(o.status);
    const canCancel = full && !cancelled && o.status !== 'delivered' && (o.status !== 'shipped' || owner);
    const units = d.items.reduce((n, i) => n + i.qty, 0);
    const comms = d.activity.filter((a) => COMMS.includes(a.kind));
    const payLog = d.activity.filter((a) => a.kind.startsWith('payment_'));

    const itemsHtml = d.items.map((it) => `<div class="oi2">${PA.thumb(it.image)}
        <div class="oi2__main"><div class="nm">${esc(it.display_name)}</div>
          <div class="sub">${esc(it.variant_label)} · <span class="sku" title="Product ID / size ID">SKU ${esc(it.sku)}</span></div>
          <div class="sub">${money(it.unit_price)} × ${it.qty}${it.mrp && it.mrp > it.unit_price ? ` <s>${money(it.mrp)}</s>` : ''}</div></div>
        <div class="oi2__qty"><small>Qty</small><b>${it.qty}</b></div><div class="oi2__amt"><b>${money(it.line)}</b></div></div>`).join('');

    const prepHtml = d.items.map((it) => `<label class="prep ${it.prepared_at ? 'is-done' : ''} ${it.inventory.state === 'short' ? 'is-short' : ''}">
        <input type="checkbox" data-act="oprep" data-item="${it.id}" ${it.prepared_at ? 'checked' : ''} ${canTick ? '' : 'disabled'} aria-label="Mark ${esc(it.display_name)} ${esc(it.variant_label)} as prepared">
        <span class="prep__box">${ic('check')}</span>
        <span class="prep__txt"><b>${it.qty} × ${esc(it.display_name)}</b> <span class="muted">${esc(it.variant_label)}</span>
          <small>${it.prepared_at ? `Prepared${it.prepared_by ? ' by ' + esc(it.prepared_by) : ''} · ${fmtDT(it.prepared_at)}` : esc(it.inventory.state === 'short' ? `Short by ${it.inventory.short} — restock before packing` : it.inventory.label || '')}</small></span>
        <span class="prep__inv">${invNumbers(it)}${invBadge(it.inventory)}${it.inventory.available != null ? `<button type="button" class="linkbtn" data-act="omoves" data-p="${esc(it.product_id)}" data-v="${esc(it.variant_id)}" data-n="${esc(it.display_name + ' ' + it.variant_label)}">Stock log</button>` : ''}</span></label>`).join('');

    const paidBlock = o.payment_status === 'paid' || o.payment_status === 'refunded' ? `<dl class="kv kv--l"><dt>Received via</dt><dd>${esc(VIA[o.paid_via] || '—')}</dd><dt>Amount</dt><dd>${o.paid_amount != null ? money(o.paid_amount) : '—'}</dd>
        <dt>Transaction ID</dt><dd>${o.payment_ref ? `<span class="mono">${esc(o.payment_ref)}</span>` : '—'}</dd><dt>Payment date</dt><dd>${o.paid_at ? fmtDT(o.paid_at) : '—'}</dd><dt>Verified by</dt><dd>${esc(o.payment_verified_by || '—')}</dd></dl>` : '';

    const el = PA.drawer(`<div class="drawer__head"><div class="grow"><h2>${esc(o.number)}</h2><div class="muted small">${fmtDT(o.created_at)} · ${ago(o.created_at)}</div></div>${payPill(o.payment_status)}${pill(o.status, STATUS[o.status] || o.status)}<button class="icon-btn" data-act="close-drawer" aria-label="Close">${ic('close')}</button></div>
      <div class="drawer__body" data-oid="${esc(o.id)}">
        ${cancelled ? `<div class="cancelled-banner">This order was cancelled. Any stock taken for it was put back on the shelf.</div>` : `<div class="card-in"><div class="steps steps--7">${steps}</div></div>`}

        <div id="obranch"></div><div id="oprice"></div><div id="odeliv"></div>
        <div class="quick">
          <button class="btn" data-act="owa">${ic('wa')} Send Order to WhatsApp</button>
          <a class="btn btn--gold" href="/api/admin/orders/${encodeURIComponent(o.id)}/pdf?download=1" data-act="opdf" data-native="1">${ic('down')} Generate Order PDF</a>
          <a class="btn btn--ghost" href="/api/admin/orders/${encodeURIComponent(o.id)}/pdf" target="_blank" rel="noopener" data-act="opdfview" data-native="1">${ic('eye')} Preview PDF</a>
        </div>

        <div class="card-in card-in--hl"><div class="row" style="justify-content:space-between;margin-bottom:6px"><h3 style="margin:0">Products ordered</h3><span class="muted small">${plural(d.items.length, 'product')} · ${plural(units, 'unit')}</span></div>
          ${itemsHtml || '<p class="muted">No items were recorded on this order.</p>'}
          <dl class="kv" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line2)"><dt>Total product amount</dt><dd>${money(o.subtotal)}</dd>
          <dt>Discount${o.coupon_code ? ` <span class="pill pill--plain" style="height:20px">${esc(o.coupon_code)}</span>` : ''}</dt><dd style="color:var(--ink-deep)">${o.discount ? '− ' + money(o.discount) : money(0)}</dd>
          <dt>Delivery charges</dt><dd>${o.delivery == null ? 'To be confirmed' : o.delivery === 0 ? 'Free' : money(o.delivery)}</dd><dt class="total" style="color:var(--text)">Final payable</dt><dd class="total">${money(o.total)}</dd></dl>
          ${o.instructions ? `<div class="notice" style="margin:12px 0 0">${ic('info')}<span><b>Special / delivery instructions:</b> ${esc(o.instructions)}</span></div>` : ''}</div>

        <div class="card-in"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Order preparation / required inventory</h3><b class="small">${d.prep.prepared} of ${d.prep.total} prepared</b></div>
          <div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Preparation progress"><i style="width:${pct}%"></i></div>
          ${d.restock.length && !cancelled ? `<div class="notice ${d.restock.some((r) => r.state === 'short') ? 'bad' : ''}" style="margin:10px 0 4px">${ic('warn')}<span><b>Needs restocking:</b> ${d.restock.map((r) => `${esc(r.name)} ${esc(r.variant)} (${r.state === 'short' ? 'short by ' + r.short : r.after + ' left after this order'})`).join(', ')}</span></div>` : ''}
          <div class="preplist">${prepHtml}</div>
          ${canTick ? `<div class="row wrapflex" style="margin-top:10px">${d.prep.done ? '' : `<button class="btn btn--soft btn--sm" data-act="oprepall">${ic('check')} Mark all prepared</button>`}${['confirmed', 'preparing', 'pending'].includes(o.status) ? `<button class="btn btn--sm" data-act="ostatus" data-s="packed">${ic('box')} Mark order as packed</button>` : ''}</div>` : ''}
          <p class="muted small" style="margin-top:10px">Stock policy (same as the shop): stock comes off the shelf once, when the order is confirmed or moved further along, and goes back once if it is cancelled. Opening, printing or ticking items never changes stock. “On hand” = units on the shelf for this order before it ships.</p></div>

        ${cancelled || !full || (o.status === 'delivered' && !owner) ? '' : `<div class="card-in"><h3>Update status</h3>
          <div class="field" style="margin-bottom:10px"><label for="onote">Note <span class="muted" style="font-weight:400">(optional — saved in the status history)</span></label><input id="onote" placeholder="e.g. Packed with care. Dispatching tomorrow morning."></div>
          <div class="row wrapflex">${next ? `<button class="btn" data-act="ostatus" data-s="${next}">${ic('check')} ${NEXT_LABEL[next]}</button>` : ''}
          <select class="inp" id="ojump" style="width:auto" aria-label="Set status"><option value="">Set status…</option>${FLOW.map((s) => `<option value="${s}" ${s === o.status ? 'disabled' : ''}>${STATUS[s]}</option>`).join('')}</select>
          ${canCancel ? `<button class="btn btn--danger" data-act="ocancel" style="margin-left:auto">Cancel order</button>` : `<span class="muted small" style="margin-left:auto">${o.status === 'shipped' ? 'Only the owner can cancel a dispatched order.' : ''}</span>`}</div></div>`}

        <div class="grid2 gap14">
          <div class="card-in"><h3>Customer</h3><div class="row" style="align-items:flex-start"><span class="avatar" style="background:var(--green)">${esc(PA.initials(o.name))}</span><div class="grow"><b>${esc(o.name)}</b> ${tierPill}<div class="muted small">${plural(d.customer.orders, 'order')} · ${money(d.customer.spent)} spent</div></div></div>
            <dl class="kv kv--l" style="margin-top:10px"><dt>Order ID</dt><dd>${esc(o.number)}</dd><dt>Phone</dt><dd>+91 ${esc(o.phone)}</dd><dt>WhatsApp</dt><dd>+91 ${esc(o.phone)}</dd><dt>Placed</dt><dd>${fmtDT(o.created_at)}</dd></dl>
            <div class="row wrapflex" style="margin-top:10px"><a class="btn btn--soft btn--sm" href="tel:+91${esc(o.phone)}" data-native="1">${ic('phone')} Call</a><a class="btn btn--soft btn--sm" href="${esc(waCust)}" target="_blank" rel="noopener" data-native="1">${ic('wa')} Message customer</a></div></div>
          ${o.pickup ? `<div class="card-in"><h3>Store pickup</h3><p>The customer collects this order from the store.</p></div>` : `<div class="card-in"><h3>Delivery address</h3><div>${esc([o.flat, o.address].filter(Boolean).join(', '))}<br>${esc(o.area || '')}</div>
            <dl class="kv kv--l" style="margin-top:8px"><dt>City</dt><dd>${esc(o.city || '—')}</dd><dt>State</dt><dd>${esc(o.state || '—')}</dd><dt>PIN code</dt><dd>${esc(o.pin || '—')}</dd></dl>
            <div class="row wrapflex" style="margin-top:10px"><a class="btn btn--soft btn--sm" href="${esc(maps)}" target="_blank" rel="noopener" data-native="1">${ic('pin')} Map</a><button class="btn btn--ghost btn--sm" data-act="copy" data-text="${esc(o.name + ', +91 ' + o.phone + ', ' + addr)}" data-msg="Address copied">${ic('copy')} Copy</button></div></div>`}
        </div>

        <div class="card-in"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Payment</h3>${payPill(o.payment_status)}</div>
          <dl class="kv kv--l" style="margin-top:10px"><dt>Customer chose</dt><dd>${esc(CHECKOUT[o.payment_method] || o.payment_method)}</dd><dt>Amount due</dt><dd>${money(o.total)}${o.delivery_known ? '' : ' + delivery'}</dd>
            ${o.payment_failure ? `<dt>Failure reason</dt><dd style="color:var(--danger)">${esc(o.payment_failure)}</dd>` : ''}</dl>
          ${paidBlock}
          <div class="row wrapflex" style="margin-top:12px">
            ${['paid', 'refunded'].includes(o.payment_status) || !d.canVerifyPayments ? '' : `<button class="btn btn--sm" data-act="opayrec">${ic('check')} Record payment</button>`}
            <button class="btn btn--ghost btn--sm" data-act="pay-history" data-id="${esc(o.id)}">${ic('clock')} Payment history</button>
            ${['unpaid', 'failed'].includes(o.payment_status) ? `<button class="btn btn--ghost btn--sm" data-act="opayst" data-s="processing">Customer says paid — checking</button>` : ''}
            ${['unpaid', 'processing'].includes(o.payment_status) ? `<button class="btn btn--ghost btn--sm" data-act="opayst" data-s="failed">Mark failed</button>` : ''}
            ${['unpaid', 'processing', 'failed'].includes(o.payment_status) ? `<button class="btn btn--ghost btn--sm" data-act="opayst" data-s="cancelled">Payment cancelled</button>` : ''}
            ${o.payment_status === 'paid' ? `<button class="btn btn--ghost btn--sm" data-act="opayst" data-s="refunded">Mark refunded</button>` : ''}
            ${owner && ['paid', 'refunded'].includes(o.payment_status) ? `<button class="btn btn--ghost btn--sm" data-act="opayst" data-s="unpaid">Reset to pending</button>` : ''}
            ${owner && ['cancelled'].includes(o.payment_status) ? `<button class="btn btn--ghost btn--sm" data-act="opayst" data-s="unpaid">Reopen payment</button>` : ''}</div>
          <p class="muted small" style="margin-top:8px">Payments go straight to your UPI ID, so no gateway confirms them automatically. Mark an order paid only after you see the money in your bank or UPI app, using the UTR / transaction ID from that statement. The same transaction ID can’t be used on two orders.</p>
          ${payLog.length ? `<ul class="timeline" style="margin-top:10px">${payLog.map((a) => `<li><div><b>${esc(ACT_LABEL[a.kind] || a.kind)}</b> — ${esc(a.detail || '')}<small>${fmtDT(a.at)}${a.admin_name ? ' · ' + esc(a.admin_name) : ''}</small></div></li>`).join('')}</ul>` : ''}</div>

        <div class="card-in"><h3>Courier &amp; tracking</h3><div class="grid2"><div class="field" style="margin-bottom:8px"><label for="ocourier">Courier</label><input id="ocourier" value="${esc(o.courier || '')}" placeholder="e.g. Delhivery"></div><div class="field" style="margin-bottom:8px"><label for="otrack">Tracking ID</label><input id="otrack" value="${esc(o.tracking_id || '')}"></div></div><button class="btn btn--soft btn--sm" data-act="oship">Save tracking details</button></div>
        <div class="card-in"><h3>Private note (customers can’t see this)</h3><div class="field" style="margin-bottom:8px"><textarea id="oadmin" rows="2" placeholder="e.g. Customer asked for evening delivery">${esc(o.admin_note || '')}</textarea></div><button class="btn btn--soft btn--sm" data-act="onotesave">Save note</button></div>

        <div class="card-in"><h3>Communication history</h3>
          ${comms.length ? `<ul class="timeline">${comms.map((a) => `<li><div><b>${esc(ACT_LABEL[a.kind] || a.kind)}</b>${a.detail ? ` — ${esc(a.detail)}` : ''}<small>${fmtDT(a.at)}${a.admin_name ? ' · ' + esc(a.admin_name) : ''}</small></div></li>`).join('')}</ul>` : '<p class="muted small">Nothing yet. Generating the PDF or preparing a WhatsApp message is recorded here.</p>'}
          <p class="muted small" style="margin-top:8px">Only actions this panel can verify are listed. “WhatsApp opened” means the chat was opened with the message filled in — WhatsApp doesn’t tell us whether it was sent or delivered.</p></div>
        <div class="card-in"><h3>Status history</h3><ul class="timeline">${d.events.slice().reverse().map((e) => `<li><div><b>${esc(e.status === 'pending' ? 'Order placed' : STATUS[e.status] || e.status)}</b>${e.note ? ` — ${esc(e.note)}` : ''}<small>${fmtDT(e.at)}${e.by && e.by !== 'customer' ? ' · ' + esc(e.by) : ''}</small></div></li>`).join('')}</ul></div>
      </div>
      <div class="drawer__foot"><button class="btn btn--ghost" data-act="oprint">${ic('print')} Print packing slip</button><a class="btn btn--ghost" href="${esc(waCust)}" target="_blank" rel="noopener" data-native="1">${ic('wa')} Message customer</a></div>`);
    el.classList.add('drawer--wide');
    el._order = d;
    drawBranch(o); PA.drawPrice(o); PA.drawDelivery(o);
    const j = $('#ojump', el); if (j) j.addEventListener('change', () => { if (j.value) PA.acts.ostatus({ dataset: { s: j.value } }); });
    if (PA.parse().name !== 'orders' || decodeURIComponent(PA.parse().arg || '') !== String(id)) history.replaceState(null, '', '#/orders/' + encodeURIComponent(id));
    if (!o.seen && $('#olist')) load();
  };

  const oid = () => { const b = $('[data-oid]'); return b ? b.dataset.oid : null; };
  const keepScroll = async (fn) => { const b = $('.drawer__body'); const top = b ? b.scrollTop : 0; await fn(); const b2 = $('.drawer__body'); if (b2) b2.scrollTop = top; };
  /* ---------- which branch fills it (only when branches are on) ---------- */
  async function drawBranch(o) {
    const box = $('#obranch'); if (!box || PA.state.admin.scoped) return; let b; try { b = await PA.get(`/orders/${encodeURIComponent(o.id)}/branch`); } catch (e) { return; } if (!b.enabled || !b.assignment || !box.isConnected) return;
    const a = b.assignment; const held = a.state === 'held'; const open = o.status === 'pending' && b.canAssign; const able = b.options.filter((x) => !x.short.length);
    box.innerHTML = `<div class="card-in obranch ${held ? 'is-held' : ''}">${ic(held ? 'warn' : 'pin')}<div class="grow"><b>${held ? 'On hold: no branch yet' : esc(a.branch_name)}</b>${!held && a.distance_km != null ? ` <span class="muted small">${a.distance_km} km away</span>` : ''}<div class="small muted">${esc(a.reason)}${held && !b.canAssign ? ' The owner or a super admin can decide.' : ''}</div></div>
      ${open ? `<select id="obsel" class="inp" style="width:auto" aria-label="Choose a branch"><option value="">${held ? 'Choose a branch…' : 'Change branch…'}</option>${b.options.map((x) => `<option value="${x.id}" ${x.short.length || x.id === a.branch_id ? 'disabled' : ''}>${esc(x.name)}${x.km != null ? ` (${x.km} km)` : ''}${x.short.length ? ': short of ' + esc(x.short.join(', ').slice(0, 60)) : ''}</option>`).join('')}</select>${held ? '<button class="btn btn--ghost btn--sm" data-act="obagain">Check again</button>' : ''}` : ''}</div>${held && open && !able.length ? '<p class="small muted" style="margin:6px 2px 0">No branch has every item. Restock one and press “Check again”, or call the customer.</p>' : ''}`;
    const s2 = $('#obsel'); if (s2) s2.addEventListener('change', () => s2.value && setBranch({ branch_id: Number(s2.value) }));
  }
  const setBranch = async (body) => { try { const r = await PA.post(`/orders/${encodeURIComponent(oid())}/branch`, body); PA.toast(r.assignment.state === 'assigned' ? `Sent to ${r.assignment.branch_name}` : 'Still on hold: no branch can fill it'); reopen(); } catch (e) { if (e.data && e.data.needs_reason) { const m = PA.modal('Outside this shop’s area', `<p>${esc(e.message)}</p><div class="field" style="margin-top:12px"><label for="bwhy">Why</label><input id="bwhy" maxlength="200"></div>`, { foot: '<button class="btn btn--ghost" data-act="close-modal">Cancel</button><button class="btn" id="bgo">Give it to this shop</button>' }); $('#bgo', m).onclick = () => { const why = $('#bwhy', m).value.trim(); PA.closeModal(); setBranch({ ...body, reason: why }); }; return; } PA.toast(e.message, { type: 'err' }); } };
  PA.acts.obagain = () => setBranch({ again: true });
  const reopen = () => keepScroll(() => PA.openOrder(oid()));
  PA.reopenOrder = () => { reopen(); if ($('#olist')) load(); };
  async function patch(body, ok) {
    const id = encodeURIComponent(oid()); try { await PA.patch('/orders/' + id, body); PA.toast(ok || 'Saved'); await reopen(); if ($('#olist')) load(); } catch (e) { PA.toast(e.message, { type: 'err' }); }
  }
  PA.acts.ostatus = async (b) => {
    const s = b.dataset.s; const d = $('.drawer')._order;
    if (['packed', 'ready', 'shipped', 'delivered'].includes(s) && !d.prep.done && FLOW.indexOf(d.order.status) < FLOW.indexOf('packed')) {
      const left = d.prep.total - d.prep.prepared;
      if (!(await PA.confirm({ title: 'Some items aren’t ticked yet', text: `${plural(left, 'item')} on the checklist ${left === 1 ? 'is' : 'are'} not marked prepared. Continuing marks every item as prepared and moves the order to “${STATUS[s]}”.`, ok: `Mark all & ${STATUS[s].toLowerCase()}` }))) { const j = $('#ojump'); if (j) j.value = ''; return; }
    }
    const note = ($('#onote') || {}).value || ''; await patch({ status: s, note }, `Order marked ${(STATUS[s] || s).toLowerCase()}`);
  };
  PA.acts.ocancel = async () => {
    const d = $('.drawer')._order;
    if (!(await PA.confirm({ title: 'Cancel this order?', text: `Any stock taken for this order goes back on the shelf. This can’t be undone.${d.order.payment_status === 'paid' ? ' The order is paid — record the refund in Payment once you return the money.' : ''}`, ok: 'Cancel order', danger: true }))) return;
    const note = ($('#onote') || {}).value || ''; await patch({ status: 'cancelled', note }, 'Order cancelled');
  };
  PA.acts.oship = () => patch({ courier: $('#ocourier').value, tracking_id: $('#otrack').value }, 'Tracking saved');
  PA.acts.onotesave = () => patch({ admin_note: $('#oadmin').value }, 'Note saved');

  /* preparation */
  PA.acts.oprep = async (cb, e) => {
    const want = cb.checked; // the click has already toggled the box
    cb.disabled = true;
    try { await PA.patch(`/orders/${encodeURIComponent(oid())}/items/${encodeURIComponent(cb.dataset.item)}`, { prepared: want }); await reopen(); if ($('#olist')) load(); }
    catch (err) { PA.toast(err.message, { type: 'err' }); cb.checked = !want; cb.disabled = false; }
  };
  PA.acts.oprepall = async (b) => PA.busy(b, async () => { try { await PA.post(`/orders/${encodeURIComponent(oid())}/prepare-all`); PA.toast('All items marked prepared'); await reopen(); if ($('#olist')) load(); } catch (e) { PA.toast(e.message, { type: 'err' }); } });
  PA.acts.omoves = async (b, e) => {
    e.preventDefault(); e.stopPropagation();
    let r; try { r = await PA.get(`/stock-moves/${encodeURIComponent(b.dataset.p)}/${encodeURIComponent(b.dataset.v)}`); } catch (err) { return PA.toast(err.message, { type: 'err' }); }
    const R = { order_deducted: 'Taken for order', order_reserved: 'Reserved for order', order_released: 'Returned (order cancelled)', manual_set: 'Stock set', manual_adjust: 'Stock adjusted', catalogue_import: 'Catalogue import' };
    PA.modal(`Stock log — ${b.dataset.n}`, r.rows.length ? `<ul class="lines">${r.rows.map((m) => `<li><div class="grow"><div class="t">${esc(R[m.reason] || m.reason)}${m.number ? ' · ' + esc(m.number) : ''}</div><div class="s">${fmtDT(m.at)}${m.by ? ' · ' + esc(m.by) : ''}${m.note ? ' · ' + esc(m.note) : ''}</div></div><div class="right"><b style="color:${m.delta < 0 ? 'var(--danger)' : 'var(--ink-deep)'}">${m.delta > 0 ? '+' : ''}${m.delta}</b><div class="muted small">→ ${m.stock_after == null ? 'untracked' : m.stock_after}</div></div></li>`).join('')}</ul>` : '<p class="muted">No stock changes have been recorded for this size yet. Changes are logged from this update onwards.</p>');
  };

  /* payment */
  const nowLocal = () => { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
  PA.acts.opayrec = () => {
    const o = $('.drawer')._order.order;
    PA.modal('Record payment', `<form data-form="opay" novalidate>
      <div class="notice info" style="margin-bottom:16px">${ic('info')}<span>Only record a payment you can see in your bank or UPI app. Copy the transaction ID / UTR exactly as it appears there.</span></div>
      <div class="grid2"><div class="field" data-f="via"><label for="pvia">Received via</label><select id="pvia" name="via">${Object.entries(VIA).map(([k, l]) => `<option value="${k}" ${k === (o.payment_method === 'upi' ? 'upi' : '') ? 'selected' : ''}>${l}</option>`).join('')}</select><div class="err"></div></div>
      <div class="field" data-f="amount"><label for="pamt">Amount received (₹)</label><input id="pamt" name="amount" inputmode="decimal" value="${esc(o.total)}"><span class="hint">Order total ${money(o.total)}${o.delivery_known ? '' : ' + delivery'}</span><div class="err"></div></div></div>
      <div class="field" data-f="ref"><label for="pref">Transaction ID / UTR</label><input id="pref" name="ref" autocomplete="off" autocapitalize="characters" placeholder="e.g. 412345678901"><span class="hint">Required for UPI, card and net banking. Optional for cash.</span><div class="err"></div></div>
      <div class="field" data-f="paid_at"><label for="pat">Payment date &amp; time</label><input id="pat" name="paid_at" type="datetime-local" value="${nowLocal()}" max="${nowLocal()}"><div class="err"></div></div>
      <div class="notice bad" id="payerr" hidden></div>
      <div class="row" style="justify-content:flex-end;margin-top:6px"><button type="button" class="btn btn--ghost" data-act="close-modal">Cancel</button><button class="btn" type="submit">Mark as paid</button></div></form>`);
  };
  PA.forms.opay = (f) => PA.busy($('button[type=submit]', f), async () => {
    const er = $('#payerr'); er.hidden = true; const at = f.elements.paid_at.value;
    try {
      await PA.post(`/orders/${encodeURIComponent(oid())}/payment`, { action: 'record', via: f.elements.via.value, ref: f.elements.ref.value.trim(), amount: f.elements.amount.value.trim(), paid_at: at ? new Date(at).toISOString() : '' });
      PA.closeModal(); PA.toast('Payment recorded'); await reopen(); if ($('#olist')) load();
    } catch (e) { er.textContent = e.message; er.hidden = false; }
  });
  PA.acts.opayst = (b) => {
    const s = b.dataset.s; const needReason = s === 'failed' || (s === 'unpaid');
    const title = { processing: 'Mark payment as processing?', failed: 'Mark payment as failed', cancelled: 'Mark payment as cancelled?', refunded: 'Mark as refunded?', unpaid: 'Reset payment to pending' }[s];
    const text = { processing: 'Use this when the customer says they paid but you haven’t checked your bank or UPI app yet. The order stays unpaid until you record the transaction ID.', failed: 'What went wrong?', cancelled: 'The customer won’t pay for this order (for example they cancelled the payment).', refunded: 'Only do this after you have actually returned the money to the customer. The original payment details are kept.', unpaid: 'This removes the recorded payment details. Add a reason — it is kept in the payment log.' }[s];
    PA.modal(title, `<form data-form="opayst" data-s="${s}" novalidate><p class="muted" style="margin-bottom:12px">${esc(text)}</p>
      <div class="field"><label for="preason">${needReason ? 'Reason' : 'Note (optional)'}</label><input id="preason" name="reason" maxlength="200" placeholder="${s === 'failed' ? 'e.g. UPI app showed “failed”, amount not received' : ''}"></div>
      <div class="notice bad" id="payerr" hidden></div>
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn btn--ghost" data-act="close-modal">Cancel</button><button class="btn ${['failed', 'cancelled', 'unpaid'].includes(s) ? 'btn--danger' : ''}" type="submit">Confirm</button></div></form>`);
  };
  PA.forms.opayst = (f) => PA.busy($('button[type=submit]', f), async () => {
    const er = $('#payerr'); er.hidden = true;
    try { await PA.post(`/orders/${encodeURIComponent(oid())}/payment`, { status: f.dataset.s, reason: f.elements.reason.value.trim() }); PA.closeModal(); PA.toast('Payment updated'); await reopen(); if ($('#olist')) load(); }
    catch (e) { er.textContent = e.message; er.hidden = false; }
  });

  /* WhatsApp order sheet: we prepare the message, the admin presses Send inside WhatsApp */
  PA.acts.owa = async (b) => PA.busy(b, async () => {
    let w; try { w = await PA.get(`/orders/${encodeURIComponent(oid())}/whatsapp`); } catch (e) { return PA.toast(e.message, { type: 'err' }); }
    const src = { env: 'set on the server (BUSINESS_WHATSAPP_NUMBER)', settings: 'from Settings → Business WhatsApp number', shop: 'the shop WhatsApp number — set a separate business number in Settings if order sheets should go elsewhere' }[w.source] || '';
    const num = w.number ? `+${w.number.slice(0, w.number.length - 10)} ${w.number.slice(-10, -5)} ${w.number.slice(-5)}` : '';
    PA.modal('Send order to WhatsApp', `${w.number ? `<p style="margin-bottom:10px">Opens a chat with <b>${esc(num)}</b> <span class="muted small">(${esc(src)})</span> with this message filled in:</p>` : `<div class="notice bad" style="margin-bottom:12px">${ic('warn')}<span>No business WhatsApp number is set. Add it in <a class="link" href="#/settings" data-act="go-close">Settings → Business WhatsApp number</a> (international format, e.g. 91 followed by the 10-digit number), or set <b>BUSINESS_WHATSAPP_NUMBER</b> on the server.</span></div>`}
      <textarea class="wa-preview" readonly rows="14" aria-label="Message preview">${esc(w.message)}</textarea>
      <div class="notice info" style="margin-top:12px">${ic('info')}<span>WhatsApp opens with the message ready — <b>review it and press Send yourself</b>. This can’t send the message or attach the PDF for you: download the PDF first, then attach it in the chat.</span></div>`,
    { wide: true, foot: `<button class="btn btn--ghost" data-act="owacopy">${ic('copy')} Copy message</button>${w.number ? `<a class="btn btn--ghost" href="${esc(w.webUrl)}" target="_blank" rel="noopener" data-native="1" data-act="owaopen" data-via="web">WhatsApp Web</a><a class="btn" href="${esc(w.url)}" target="_blank" rel="noopener" data-native="1" data-act="owaopen" data-via="link">${ic('wa')} Open WhatsApp</a>` : ''}` });
    $('.modal')._wa = w;
  });
  const logAct = (kind, extra) => { const id = oid(); if (id) PA.post(`/orders/${encodeURIComponent(id)}/activity`, { kind, ...extra }).catch(() => {}); };
  PA.acts.owaopen = (a) => { logAct('whatsapp_opened', { via: a.dataset.via }); PA.toast('WhatsApp opened — review the message and press Send there'); setTimeout(reopen, 800); };
  PA.acts.owacopy = () => { const m = $('.modal'); if (!m || !m._wa) return; PA.copy(m._wa.message, 'Order message copied'); logAct('whatsapp_copied'); };

  /* PDF */
  PA.acts.opdf = () => { PA.toast('Creating the PDF — it will download in a moment'); setTimeout(reopen, 1500); };
  PA.acts.opdfview = () => { setTimeout(reopen, 1500); };

  PA.acts.oprint = () => {
    const d = $('.drawer')._order; const o = d.order; const w = window.open('', '_blank'); if (!w) return PA.toast('Allow pop-ups to print the slip.', { type: 'err' });
    w.document.write(`<!doctype html><title>${esc(o.number)}</title><style>body{font:14px/1.5 Inter,Arial,sans-serif;padding:28px;max-width:720px;margin:auto;color:#111}h1{margin:0 0 4px;font-size:22px}table{width:100%;border-collapse:collapse;margin:16px 0}th,td{text-align:left;border-bottom:1px solid #ddd;padding:8px 6px}td:last-child,th:last-child{text-align:right}.box{border:1px solid #ccc;border-radius:8px;padding:12px;margin:12px 0}</style>
      <h1>${esc(PA.brand.name)} — packing slip</h1><div>${esc(o.number)} · ${fmtDT(o.created_at)}</div>
      <div class="box"><b>${o.pickup ? 'Store pickup for' : 'Deliver to'}</b><br>${esc(o.name)} · ${esc(o.phone)}${o.pickup ? '' : `<br>${esc([o.flat, o.address, o.area].filter(Boolean).join(', '))}<br>${esc(o.city)}, ${esc(o.state)} – ${esc(o.pin)}`}${o.instructions ? '<br><i>Note: ' + esc(o.instructions) + '</i>' : ''}</div>
      <table><tr><th>Item</th><th>Size</th><th>Qty</th><th>Amount</th></tr>${d.items.map((it) => `<tr><td>${esc(shortName(it.name))}</td><td>${esc(it.variant_label)}</td><td>${it.qty}</td><td>${money(it.unit_price * it.qty)}</td></tr>`).join('')}</table>
      <div style="text-align:right">Subtotal ${money(o.subtotal)}${o.discount ? `<br>Discount (${esc(o.coupon_code)}) − ${money(o.discount)}` : ''}<br>Delivery ${o.delivery == null ? 'TBC' : o.delivery === 0 ? 'Free' : money(o.delivery)}<br><b style="font-size:17px">Total ${money(o.total)}</b><br>Payment: ${esc(PAY[o.payment_status] || o.payment_status)}</div>
      <script>window.onload=function(){window.print()}<\/script>`);
    w.document.close();
  };
})();
