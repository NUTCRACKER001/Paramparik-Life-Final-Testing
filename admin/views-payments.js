/* Payments: customers pay straight to the shop's UPI ID (or later, as agreed on WhatsApp). Nothing confirms those
   payments automatically, so an admin checks the UPI / bank account and records the transaction ID on the order. */
(function () {
  'use strict';
  const PA = window.PA; const { $$, esc, money, ic, fmtDT, ago, pill, STATUS, PAY } = PA;
  const TABS = [['awaiting', 'UPI — awaiting payment'], ['later', 'Pay later — not paid yet'], ['paid', 'Paid'], ['problem', 'Failed / refunded']];
  const VIA = { upi: 'UPI', credit_card: 'Credit card', debit_card: 'Debit card', netbanking: 'Net banking', cash: 'Cash', other: 'Other' };
  let tab = 'awaiting';

  const prodList = (ps) => (ps || []).map((p) => `<li>${p.qty} × ${esc(p.name)} <span class="muted">${esc(p.variant)}</span></li>`).join('');
  function card(o) {
    const paid = o.payment_status === 'paid' || o.payment_status === 'refunded';
    return `<article class="paycard ${tab === 'awaiting' ? 'is-open' : ''}">
      <div class="paycard__head">
        <div class="grow"><button class="linkbtn paycard__no" data-act="pay-order" data-id="${esc(o.id)}">${esc(o.number)}</button>
          <div class="muted small">${esc(o.name)} · <a class="link" href="tel:+91${esc(o.phone)}" data-native="1">+91 ${esc(o.phone)}</a></div></div>
        <div class="paycard__amt"><b>${money(paid && o.paid_amount != null ? o.paid_amount : o.total)}</b>${pill(o.payment_status, PAY[o.payment_status] || o.payment_status)}</div>
      </div>
      <div class="paycard__body">
        <dl class="kv kv--l">
          <dt>Placed</dt><dd>${fmtDT(o.created_at)} <span class="muted small">(${ago(o.created_at)})</span></dd>
          <dt>Customer chose</dt><dd>${o.payment_method === 'upi' ? 'UPI app' : 'Pay later'}${o.upi_reference ? ` · note <span class="mono">${esc(o.upi_reference)}</span>` : ''}</dd>
          <dt>Order</dt><dd>${pill(o.status, STATUS[o.status] || o.status)}</dd>
          ${paid ? `<dt>Received via</dt><dd>${esc(VIA[o.paid_via] || '—')}</dd><dt>Transaction ID</dt><dd>${o.payment_ref ? `<span class="mono">${esc(o.payment_ref)}</span>` : '—'}</dd>
            <dt>Paid at</dt><dd>${o.paid_at ? fmtDT(o.paid_at) : '—'}</dd><dt>Recorded by</dt><dd>${esc(o.payment_verified_by || '—')}</dd>` : ''}
          ${o.payment_note && !paid ? `<dt>Note</dt><dd>${esc(o.payment_note)}</dd>` : ''}
        </dl>
        <div class="paycard__items"><small class="muted">Products ordered</small><ul>${prodList(o.products)}</ul><div class="muted small">Order total ${money(o.total)}${o.delivery_known ? '' : ' + delivery'}</div></div>
      </div>
      <div class="row wrapflex paycard__acts">
        <button class="btn ${paid ? 'btn--ghost' : ''} btn--sm" data-act="pay-order" data-id="${esc(o.id)}">${paid ? ic('eye') + ' View order' : ic('check') + ' Open order to record payment'}</button>
        <button class="btn btn--ghost btn--sm" data-act="pay-history" data-id="${esc(o.id)}">${ic('clock')} Payment history</button>
      </div></article>`;
  }

  PA.views.payments = async (host) => {
    const d = await PA.get('/payments?status=' + tab);
    PA.state.verify = (d.counts || {}).awaiting || 0; PA.updateBadge();
    const c = d.counts || {};
    host.innerHTML = `<div class="page">
      <div class="page__head"><div><h1>Payments</h1><p>Customers pay straight to your UPI ID. Check each payment in your UPI or bank app, then record it on the order with its transaction ID.</p></div></div>
      ${d.upi.configured ? '' : `<div class="notice bad" style="margin-bottom:16px">${ic('warn')}<span>No UPI ID is set for the shop. Add it in <a class="link" href="#/settings">Settings → UPI ID</a>.</span></div>`}
      <div class="notice info" style="margin-bottom:16px">${ic('info')}<span><b>Nothing marks an order paid automatically.</b> Open the UPI app for <b class="mono">${esc(d.upi.vpa || '—')}</b>, find a credit of the exact amount, then open the order and press <b>Record payment</b> with the UTR / transaction ID from your statement. One transaction ID can only pay one order.${d.canVerify ? '' : ' <b>Your account can’t record payments</b> — ask the owner to turn it on.'}</span></div>
      <div class="hscroll">${TABS.map(([k, l]) => `<button class="chip ${tab === k ? 'is-on' : ''}" data-act="pay-tab" data-s="${k}">${l} <b>${c[k] || 0}</b></button>`).join('')}</div>
      <div class="paylist">${d.rows.length ? d.rows.map(card).join('')
        : `<div class="panel empty">${ic('rupee')}<h3>${tab === 'awaiting' ? 'No UPI orders waiting' : 'Nothing here yet'}</h3><p>${tab === 'awaiting' ? 'When a customer checks out with UPI, the order shows here until you record the payment.' : 'Orders appear here as their payment status changes.'}</p></div>`}</div></div>`;
  };
  PA.acts['pay-tab'] = (b) => { tab = b.dataset.s; $$('[data-act=pay-tab]').forEach((x) => x.classList.toggle('is-on', x === b)); PA.refresh(); };
  PA.acts['pay-order'] = (b) => PA.go('#/orders/' + encodeURIComponent(b.dataset.id));

  const KIND = { payment_recorded: 'Payment recorded', payment_status: 'Payment status changed' };
  PA.acts['pay-history'] = async (b) => {
    let h; try { h = await PA.get(`/orders/${encodeURIComponent(b.dataset.id)}/payments`); } catch (e) { return PA.toast(e.message, { type: 'err' }); }
    PA.modal(`Payment history — ${h.number}`, h.activity.length ? `<ul class="timeline">${h.activity.map((a) => `<li><div><b>${esc(KIND[a.kind] || a.kind)}</b>${a.detail ? ` — ${esc(a.detail)}` : ''}<small>${fmtDT(a.at)}${a.admin_name ? ' · ' + esc(a.admin_name) : ''}</small></div></li>`).join('')}</ul>` : '<p class="muted">No payment activity on this order yet.</p>');
  };
})();
