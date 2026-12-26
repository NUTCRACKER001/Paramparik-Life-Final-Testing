/* Dashboard: orders received, best sellers (week / month), loyal customers, places, stock alerts. */
(function () {
  'use strict';
  const PA = window.PA; const { $, $$, esc, money, ic, fmtDT, ago, plural, pill, STATUS } = PA;
  PA._period = PA._period || '7d';
  const PLABEL = { today: 'today', '7d': 'the last 7 days', '30d': 'the last 30 days', all: 'all time' };
  const PREV = { today: 'yesterday', '7d': 'the 7 days before', '30d': 'the 30 days before' };

  const greeting = () => { const h = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false })); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
  const niceMax = (m) => { if (m <= 4) return 4; const p = Math.pow(10, Math.floor(Math.log10(m))); for (const k of [1, 2, 2.5, 5, 10]) if (m <= k * p) return k * p; return m; };
  const dayLabel = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });

  function chart(series) {
    const W = Math.max(300, Math.min(700, (window.innerWidth <= 900 ? window.innerWidth - 80 : window.innerWidth - 560))), H = 190, L = 30, B = 24, T = 10; const max = niceMax(Math.max(0, ...series.map((s) => s.orders)));
    const bw = (W - L) / series.length; const iw = Math.min(34, Math.max(5, bw * 0.62)); const ph = H - B - T;
    const grid = [0, 0.5, 1].map((f) => { const y = T + ph - ph * f; return `<line class="grid" x1="${L}" x2="${W}" y1="${y}" y2="${y}"/><text x="${L - 6}" y="${y + 4}" text-anchor="end">${Math.round(max * f)}</text>`; }).join('');
    const every = series.length > 20 ? (W < 500 ? 7 : 5) : series.length > 10 ? 2 : (W < 400 ? 1 : 1);
    const bars = series.map((s, i) => {
      const h = Math.max(s.orders ? 4 : 2, (s.orders / max) * ph); const x = L + i * bw + (bw - iw) / 2; const y = T + ph - h;
      const tip = `<b>${dayLabel(s.day)}</b><br>${plural(s.orders, 'order')}${s.revenue ? ' · ' + money(s.revenue) : ''}`;
      const lab = i % every === 0 || i === series.length - 1 ? `<text x="${x + iw / 2}" y="${H - 6}" text-anchor="middle">${series.length > 12 ? new Date(s.day + 'T00:00:00Z').getUTCDate() : new Date(s.day + 'T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short' })}</text>` : '';
      return `<g data-tip="${esc(tip)}"><rect x="${L + i * bw}" y="0" width="${bw}" height="${H - B}" fill="transparent"/><rect class="bar ${s.orders ? '' : 'zero'}" x="${x}" y="${y}" width="${iw}" height="${h}" rx="${Math.min(8, iw / 3)}"/></g>${lab}`;
    }).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Orders per day">${grid}${bars}</svg>`;
  }

  const rankList = (rows) => {
    if (!rows.length) return `<div class="empty" style="padding:22px 8px">${ic('trend')}<h3>No sales in this window yet</h3><p>Best sellers appear here as soon as orders come in.</p></div>`;
    const max = Math.max(...rows.map((r) => r.units));
    return `<ol class="rank" style="list-style:none">${rows.map((r, i) => `<li><span class="n">${i + 1}</span>${PA.thumb(r.image)}
      <div style="min-width:0"><div class="nm" title="${esc(r.name)}">${esc(PA.shortName(r.name))}</div><div class="bar-track"><i style="width:${Math.max(4, (r.units / max) * 100)}%"></i></div></div>
      <div class="u">${r.units} sold<small>${money(r.revenue)}</small></div></li>`).join('')}</ol>`;
  };

  PA.views.dashboard = async (host) => {
    const p = PA._period; const d = await PA.get('/dashboard?period=' + p);
    const c = d.cur; const prev = d.prev; const aov = c.orders - c.cancelled > 0 ? c.revenue / (c.orders - c.cancelled) : 0;
    let delta = '';
    if (prev) {
      if (prev.orders === 0 && c.orders === 0) delta = `<span class="delta flat">No orders ${PREV[p] ? 'in ' + PREV[p] : ''}</span>`;
      else if (prev.orders === 0) delta = `<span class="delta up">${ic('trend')} First orders compared with ${PREV[p]}</span>`;
      else { const pc = Math.round(((c.orders - prev.orders) / prev.orders) * 100); delta = `<span class="delta ${pc > 0 ? 'up' : pc < 0 ? 'down' : 'flat'}">${pc > 0 ? '▲' : pc < 0 ? '▼' : '='} ${Math.abs(pc)}% vs ${PREV[p]} (${prev.orders})</span>`; }
    }
    const total = d.status.reduce((n, s) => n + s.n, 0) || 1;
    const order = ['pending', 'confirmed', 'preparing', 'packed', 'ready', 'shipped', 'delivered', 'cancelled'];
    const sm = Object.fromEntries(d.status.map((s) => [s.status, s.n]));
    const maxPlace = Math.max(1, ...d.places.map((x) => x.orders));
    host.innerHTML = `<div class="page">
      <div class="hello"><div><h1>${greeting()}, ${esc(PA.state.admin.name.split(' ')[0])}</h1><p>Here’s how the shop is doing.</p></div>
        <div class="seg" role="group" aria-label="Time period">${[['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All time']].map(([k, l]) => `<button class="${p === k ? 'is-on' : ''}" data-act="period" data-p="${k}">${l}</button>`).join('')}</div></div>

      <div class="kpis">
        <section class="panel hero-stat"><div class="hero-stat__top"><div><div class="stat-note">Orders received ${PLABEL[p]}</div><div class="big" style="margin-top:6px">${c.orders}<small>${c.orders === 1 ? 'order' : 'orders'}</small></div>${delta}</div>
          <div style="text-align:right"><div class="stat-note">Revenue</div><div style="font-size:26px;font-weight:800;letter-spacing:-.02em;margin-top:6px">${money(c.revenue)}</div><div class="stat-note" style="margin-top:6px">${c.cancelled ? plural(c.cancelled, 'cancelled order') + ' not counted' : 'Cancelled orders aren’t counted'}</div></div></div>
          ${chart(d.series)}</section>
        <div class="mini-stats">
          <a class="panel mini" href="#/orders" data-act="orders-new" style="cursor:pointer"><span class="mini__ic gold">${ic('bell')}</span><div><b>${d.status.length ? (sm.pending || 0) : 0}</b><span>New orders to confirm${p === 'all' ? '' : ' (' + PLABEL[p] + ')'}</span></div></a>
          <div class="panel mini"><span class="mini__ic">${ic('orders')}</span><div><b>${money(aov)}</b><span>Average order value</span></div></div>
          <div class="panel mini"><span class="mini__ic">${ic('users')}</span><div><b>${c.customers}</b><span>${c.customers === 1 ? 'Customer' : 'Customers'} ordered ${PLABEL[p]}</span></div></div>
        </div></div>

      <div class="cols">
        <section class="panel"><div class="panel__h"><h2>Best sellers</h2><div class="seg" role="group" aria-label="Best sellers period"><button class="is-on" data-act="bs-tab" data-t="w">Last 7 days</button><button data-act="bs-tab" data-t="m">Last 30 days</button></div></div>
          <div id="bs-w">${rankList(d.best7)}</div><div id="bs-m" hidden>${rankList(d.best30)}</div></section>
        <section class="panel"><div class="panel__h"><h2>Loyal customers</h2><small>${d.loyalAt}+ orders = loyal</small></div>
          ${d.loyal.length ? `<ul class="lines">${d.loyal.map((u) => `<li><span class="avatar" style="background:${u.tier === 'loyal' ? 'var(--green)' : '#9DB09F'}">${esc(PA.initials(u.name))}</span>
            <div class="grow"><div class="t">${esc(u.name)}</div><div class="s">${plural(u.orders, 'order')} · ${money(u.spent)}${u.city ? ' · ' + esc(u.city) : ''}</div></div>
            ${pill(u.tier, u.tier === 'loyal' ? 'Loyal' : u.tier === 'returning' ? 'Returning' : 'New')}</li>`).join('')}</ul>`
          : `<div class="empty" style="padding:22px 8px">${ic('users')}<h3>No customers yet</h3><p>Your repeat buyers will show up here.</p></div>`}
          <p style="margin-top:12px"><a class="link-btn" href="#/customers" style="color:var(--ink-green);font-weight:600">See all customers →</a></p></section>
      </div>

      <div class="cols cols--even" style="margin-top:16px">
        <section class="panel"><div class="panel__h"><h2>Order status</h2><small>${plural(d.status.reduce((n, s) => n + s.n, 0), 'order')} ${PLABEL[p]}</small></div>
          <div class="stackbar" role="img" aria-label="Order status split">${order.map((k) => sm[k] ? `<i class="s-${k}" style="width:${(sm[k] / total) * 100}%" data-tip="${esc(STATUS[k] + ': ' + sm[k])}"></i>` : '').join('')}</div>
          <div class="legend">${order.map((k) => `<span><i class="s-${k}"></i>${STATUS[k]} <b>${sm[k] || 0}</b></span>`).join('')}</div>
          <h2 style="font-size:16px;margin:22px 0 12px">Where orders come from</h2>
          ${d.places.length ? `<ul class="lines">${d.places.map((x) => `<li><span class="mini__ic" style="width:36px;height:36px;border-radius:12px">${ic('pin', '')}</span><div class="grow"><div class="t">${esc(x.city || '—')}</div><div class="s">${esc(x.state || '')}</div><div class="bar-track" style="max-width:220px"><i style="width:${(x.orders / maxPlace) * 100}%"></i></div></div><div class="right"><b>${plural(x.orders, 'order')}</b><div class="s">${money(x.revenue)}</div></div></li>`).join('')}</ul>` : `<p class="muted">Cities appear here once orders arrive.</p>`}</section>
        <section class="panel"><div class="panel__h"><h2>Needs restocking</h2><small>${d.threshold ? `${d.threshold} or fewer left` : ''}</small></div>
          ${d.low.length ? `<ul class="lines">${d.low.map((x) => `<li><div class="grow"><div class="t">${esc(x.name)}</div><div class="s">${esc(x.label)} · ${x.stock === 0 ? '<b style="color:var(--danger)">Sold out</b>' : x.stock + ' left'}</div></div>
              <button class="btn btn--soft btn--sm" data-act="restock" data-pid="${esc(x.id)}" data-vid="${esc(x.vid)}" data-n="10">${ic('plus', '')} 10</button><button class="btn btn--ghost btn--sm" data-act="restock" data-pid="${esc(x.id)}" data-vid="${esc(x.vid)}" data-n="50">+50</button></li>`).join('')}</ul>`
          : d.tracked ? `<div class="empty" style="padding:22px 8px">${ic('check')}<h3>Everything is stocked</h3><p>Nothing is at or below ${d.threshold} units.</p></div>`
          : `<div class="empty" style="padding:22px 8px">${ic('box')}<h3>Stock isn’t tracked yet</h3><p>Enter stock numbers in Products &amp; stock and the shop will show “Sold out” automatically.</p><br><a class="btn btn--soft" href="#/products">Set up stock</a></div>`}
          <h2 style="font-size:16px;margin:22px 0 10px">Latest orders</h2>
          ${d.recent.length ? `<ul class="lines">${d.recent.map((o) => `<li style="cursor:pointer" data-act="open-order" data-id="${esc(o.id)}"><div class="grow"><div class="t">${o.seen ? '' : '<span class="dot-new"></span>'}${esc(o.number)} · ${esc(o.name)}</div><div class="s">${esc(o.city || '')} · ${ago(o.created_at)}</div></div><div class="right"><b>${money(o.total)}</b><div>${pill(o.status, STATUS[o.status])}</div></div></li>`).join('')}</ul>` : `<p class="muted">No orders yet. Share your shop link to get the first one.</p>`}
        </section>
      </div></div>`;
  };

  PA.acts.period = (b) => { PA._period = b.dataset.p; $$('[data-act=period]').forEach((x) => x.classList.toggle('is-on', x === b)); PA.refresh(); };
  PA.acts['bs-tab'] = (b) => { $$('[data-act=bs-tab]').forEach((x) => x.classList.toggle('is-on', x === b)); $('#bs-w').hidden = b.dataset.t !== 'w'; $('#bs-m').hidden = b.dataset.t !== 'm'; };
  PA.acts['orders-new'] = () => { PA.ordersFilter = { status: 'pending' }; PA.go('#/orders'); };
  PA.acts['open-order'] = (b) => PA.go('#/orders/' + encodeURIComponent(b.dataset.id));
  PA.acts.restock = (b) => PA.busy(b, async () => {
    try { await PA.patch(`/variants/${encodeURIComponent(b.dataset.pid)}/${encodeURIComponent(b.dataset.vid)}`, { delta: Number(b.dataset.n) }); PA.toast('Stock updated'); PA.refresh(); } catch (e) { PA.toast(e.message, { type: 'err' }); }
  });
})();
