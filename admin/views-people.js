/* Customers (loyalty), Admin users (owner only) and Settings. */
(function () {
  'use strict';
  const PA = window.PA; const { $, $$, esc, money, ic, fmtD, fmtDT, ago, plural, pill, STATUS, debounce } = PA;

  /* =============== CUSTOMERS =============== */
  const K = { q: '', tier: '', sort: 'orders' };
  PA.views.customers = async (host) => {
    host.innerHTML = `<div class="page"><div class="page__head"><div><h1>Customers</h1><p>See who keeps coming back, and thank them.</p></div></div>
      <div class="toolbar"><div class="search">${ic('search')}<input class="inp" id="kq" type="search" placeholder="Search name, phone or city" value="${esc(K.q)}" aria-label="Search customers"></div>
        <select class="inp" id="ksort" style="width:auto" aria-label="Sort"><option value="orders">Most orders</option><option value="spent">Highest spend</option><option value="recent">Most recent</option></select></div>
      <div class="hscroll" id="kchips"><span class="chip" aria-hidden="true">All</span></div>
      <section class="panel tbl-wrap"><div class="tbl cols-cust"><div class="th"><span>Customer</span><span class="k-loc">Location</span><span class="num">Orders</span><span class="num">Spent</span><span class="k-last">Last order</span><span>Level</span><span class="end">Message</span></div><div id="klist">${'<div class="tr tr--wait"><div class="skel"></div></div>'.repeat(8)}</div></div></section></div>`;
    $('#ksort').value = K.sort;
    $('#kq').addEventListener('input', debounce((e) => { K.q = e.target.value.trim(); load(); }, 250));
    $('#ksort').addEventListener('change', (e) => { K.sort = e.target.value; load(); });
    await load();
  };
  let asked = 0;
  async function load() {
    const mine = ++asked; const d = await PA.get(`/customers?q=${encodeURIComponent(K.q)}&sort=${K.sort}&tier=${K.tier}`); if (mine !== asked || !$('#klist')) return;
    const all = K.tier || K.q ? null : d.customers;
    if (all) K._counts = { '': all.length, loyal: all.filter((c) => c.tier === 'loyal').length, returning: all.filter((c) => c.tier === 'returning').length, new: all.filter((c) => c.tier === 'new').length };
    const cnt = K._counts || {};
    $('#kchips').innerHTML = [['', 'All'], ['loyal', `Loyal (${d.loyalAt}+ orders)`], ['returning', 'Returning'], ['new', 'First-time']].map(([k, l]) => `<button class="chip ${K.tier === k ? 'is-on' : ''}" data-act="ktier" data-t="${k}">${l}${cnt[k] != null ? ` <b>${cnt[k]}</b>` : ''}</button>`).join('');
    $('#klist').innerHTML = d.customers.length ? d.customers.map((c) => `<div class="tr" data-act="kopen" data-phone="${esc(c.phone)}" data-name="${esc(c.name)}">
      <div class="c-no"><div class="row"><span class="avatar" style="background:${c.tier === 'loyal' ? 'var(--green)' : '#9DB09F'};width:34px;height:34px;font-size:13px">${esc(PA.initials(c.name))}</span><div class="grow"><div class="nm cut">${esc(c.name)}</div><div class="sub">${esc(c.phone)}</div></div></div></div>
      <div class="c-hide k-loc">${esc(c.city || '—')}<div class="sub">${esc(c.state || '')}</div></div><div class="c-total num">${c.orders}<span class="sub c-unit"> ${c.orders === 1 ? 'order' : 'orders'}</span></div><div class="c-hide nm num">${money(c.spent)}</div><div class="c-hide sub k-last">${ago(c.last_order)}</div>
      <div class="c-status">${pill(c.tier, c.tier === 'loyal' ? 'Loyal' : c.tier === 'returning' ? 'Returning' : 'First-time')}</div>
      <div class="c-hide end"><a class="btn btn--soft btn--sm" data-native="1" target="_blank" rel="noopener" href="https://wa.me/91${esc(c.phone)}">${ic('wa')} WhatsApp</a></div></div>`).join('')
      : `<div class="empty">${ic('users')}<h3>${K.q || K.tier ? 'No customers match' : 'No customers yet'}</h3><p>${K.q || K.tier ? 'Try a different search or level.' : 'Customers appear here after their first order.'}</p></div>`;
  }
  PA.acts.ktier = (b) => { K.tier = b.dataset.t; $$('[data-act=ktier]').forEach((x) => x.classList.toggle('is-on', x === b)); load(); };
  PA.acts.kopen = async (b, e) => {
    if (e.target.closest('a')) return;
    const d = await PA.get('/customers/' + encodeURIComponent(b.dataset.phone)).catch((er) => PA.toast(er.message, { type: 'err' })); if (!d) return;
    PA.drawer(`<div class="drawer__head"><div class="grow"><h2>${esc(b.dataset.name)}</h2><div class="muted small">${esc(b.dataset.phone)}</div></div><button class="icon-btn" data-act="close-drawer" aria-label="Close">${ic('close')}</button></div>
      <div class="drawer__body"><div class="row wrapflex"><a class="btn btn--soft btn--sm" data-native="1" target="_blank" rel="noopener" href="https://wa.me/91${esc(b.dataset.phone)}">${ic('wa')} WhatsApp</a><a class="btn btn--soft btn--sm" data-native="1" href="tel:+91${esc(b.dataset.phone)}">${ic('phone')} Call</a></div>
        <div class="card-in"><h3>Favourites</h3>${d.favourites.length ? `<ul class="lines">${d.favourites.map((f) => `<li><div class="grow t">${esc(PA.shortName(f.name))}</div><b>${f.units} bought</b></li>`).join('')}</ul>` : '<p class="muted">Nothing yet.</p>'}</div>
        <div class="card-in"><h3>Orders</h3><ul class="lines">${d.orders.map((o) => `<li style="cursor:pointer" data-act="kgoto" data-id="${esc(o.id)}"><div class="grow"><div class="t">${esc(o.number)}</div><div class="s">${fmtDT(o.created_at)}</div></div><div class="right"><b>${money(o.total)}</b><div>${pill(o.status, STATUS[o.status])}</div></div></li>`).join('')}</ul></div></div>`);
  };
  PA.acts.kgoto = (b) => { PA.closeDrawer(true); PA.go('#/orders/' + encodeURIComponent(b.dataset.id)); };

  /* =============== ADMIN USERS =============== */
  const ACTION = { setup: 'created the owner account', login: 'signed in', logout: 'signed out', login_failed: 'failed sign-in', logout_all: 'signed out everywhere', password_changed: 'changed their password', password_reset: 'reset a password', reset_requested: 'asked for a password reset',
    reset_link_created: 'created a reset link for', admin_created: 'added admin', admin_updated: 'updated admin', admin_deleted: 'removed admin', order_status: 'changed order', order_payment: 'updated payment on', orders_exported: 'exported orders', product_created: 'added product', product_updated: 'edited product',
    product_deleted: 'deleted product', variant_updated: 'updated stock/price', sale_started: 'started a sale on', sale_ended: 'ended a sale on', coupon_created: 'created code', coupon_updated: 'updated code', coupon_deleted: 'deleted code', settings_updated: 'changed settings', image_uploaded: 'uploaded an image', branch_added: 'added branch', branch_updated: 'changed branch', branches_on: 'switched branches on', branches_off: 'switched branches off', branch_main: 'changed the main branch', branch_stock: 'set branch stock', order_branch: 'chose the branch for', order_prepared: 'prepared', payment_recorded: 'recorded a payment on', maintenance_granted: 'allowed maintenance access for', maintenance_ended: 'ended maintenance access for', maintenance_viewed: 'opened', maintenance_note: 'added to the maintenance history', mail_checked: 'tested email:', handover_updated: 'updated handover', ownership_transferred: 'handed over ownership', ownership_refused: 'could not hand over ownership:', staff_signed_out: 'signed staff out:', team_updated: 'changed', role_defaults: 'changed starting permissions:', delivery_assigned: 'gave out', delivery_edited: 'changed the delivery of', delivery_called_off: 'called off the delivery of', delivery_returned: 'took back', delivery_code: 'made a delivery code:', duty_on: 'went on duty', duty_off: 'went off duty', rider_accept: 'accepted', rider_reject: 'turned down', rider_pickup: 'picked up', rider_start: 'started the trip for', rider_arrived: 'arrived with', rider_issue: 'reported a problem with', rider_returned: 'brought back', rider_complete: 'delivered' };
  const PERM = { 'orders.override': 'Move unpaid orders on, cancel after dispatch, undo payments', 'orders.assign': 'Choose the branch for orders on hold', 'payments.verify': 'Record and verify payments', 'products.delete': 'Delete products', 'settings.edit': 'Change business, order, stock and delivery settings', 'settings.payments': 'Change UPI and tax settings', 'settings.integrations': 'Change email, WhatsApp and notifications', 'branches.manage': 'Manage branches and their stock', 'delivery.manage': 'Manage delivery zones, charges and who gets orders', 'audit.view': 'See the activity history', 'system.view': 'See system health and backups' };
  const ROLE = [['staff', 'Staff', 'prepares and packs orders'], ['admin', 'Admin', 'orders, stock and products'], ['super_admin', 'Super admin', 'an admin, plus what you tick'], ['owner', 'Owner', 'everything, including this page'], ['developer', 'Developer', 'system health only, when you allow it']]; // managers, shop staff and delivery people are added on the Team page
  PA.views.admins = async (host) => {
    const [a, log] = await Promise.all([PA.get('/admins'), PA.get('/audit')]); const me = PA.state.admin; PA.state.people = a.admins;
    host.innerHTML = `<div class="page"><div class="page__head"><div><h1>Admin users</h1><p>People who can sign in to this panel. Only owners can add or remove them.</p></div><button class="btn" data-act="aadd">${ic('plus')} Add admin</button></div>
      <section class="panel" style="padding:0;overflow:hidden"><div class="tbl cols-admins"><div class="th"><span>Admin</span><span>Role</span><span>Status</span><span class="a-last">Last sign-in</span><span class="end">Actions</span></div>
      ${a.admins.map((u) => `<div class="tr" style="cursor:default"><div class="c-full"><div class="row"><span class="avatar" style="background:var(--green);width:34px;height:34px;font-size:13px">${esc(PA.initials(u.name))}</span><div><div class="nm">${esc(u.name)}${u.id === me.id ? ' <span class="muted" style="font-weight:500">(you)</span>' : ''}</div><div class="sub">${esc(u.email)}</div></div></div></div>
        <div>${pill(u.role === 'owner' ? 'live' : u.role === 'developer' ? 'plain' : 'new', u.roleLabel)}${u.role === 'super_admin' ? `<div class="sub" style="margin-top:4px">${u.permissions.length} extra permission${u.permissions.length === 1 ? '' : 's'}</div>` : u.role === 'admin' ? `<div class="sub" style="margin-top:4px">${u.can_verify_payments ? 'Can verify payments' : 'Can’t verify payments'}</div>` : ''}</div><div>${u.active ? pill('live', u.must_change ? 'Invited' : 'Active') : pill('off', 'Turned off')}</div><div class="c-hide sub a-last">${u.last_login ? ago(u.last_login) : 'Never'}</div>
        <div class="row" style="gap:6px;justify-content:flex-end;flex-wrap:wrap">${u.id === me.id ? '' : `<button class="btn btn--ghost btn--sm" data-act="alink" data-id="${u.id}" data-name="${esc(u.name)}">Reset link</button>
          <button class="btn btn--ghost btn--sm" data-act="aactive" data-id="${u.id}" data-on="${u.active ? 1 : 0}">${u.active ? 'Turn off' : 'Turn on'}</button>
          ${u.role !== 'admin' ? '' : `<button class="btn btn--ghost btn--sm" data-act="apay" data-id="${u.id}" data-on="${u.can_verify_payments ? 1 : 0}" data-name="${esc(u.name)}">${u.can_verify_payments ? 'Stop payment verifying' : 'Allow payment verifying'}</button>`}
          ${['manager', 'staff', 'rider'].includes(u.role) ? '<a class="btn btn--ghost btn--sm" href="#/team" data-native="1">Team</a>' : ''}${['manager', 'rider'].includes(u.role) ? '' : `<button class="btn btn--ghost btn--sm" data-act="arole" data-id="${u.id}">Role</button>`}
          <button class="icon-btn" data-act="adel" data-id="${u.id}" data-name="${esc(u.name)}" aria-label="Delete">${ic('trash')}</button>`}</div></div>`).join('')}</div></section>
      ${a.mailConfigured ? '' : `<div class="notice" style="margin-top:16px">${ic('info')}<span>Email isn’t set up on this server, so invitations and reset links are shown here for you to share yourself. To send them automatically, add SMTP details to the server settings (see README).</span></div>`}
      <section class="panel" style="margin-top:16px"><div class="panel__h"><h2>Recent activity</h2><small>Last 200 actions</small></div>
        <ul class="lines">${log.rows.slice(0, 60).map((r) => `<li><div class="grow"><div class="t">${esc(r.admin_name || 'Someone')} <span style="font-weight:400">${esc(ACTION[r.action] || r.action)}</span> ${esc(r.detail || '')}</div><div class="s">${fmtDT(r.at)}${r.ip ? ' · ' + esc(r.ip) : ''}</div></div></li>`).join('') || '<li class="muted">Nothing yet.</li>'}</ul></section></div>`;
  };
  PA.acts.aadd = () => PA.modal('Add an admin', `<form data-form="adminadd" novalidate><p class="muted" style="margin-bottom:16px">They’ll get a temporary password and must choose their own the first time they sign in.</p>
    <div class="field"><label for="an">Name</label><input id="an" name="name" required></div><div class="field"><label for="ae">Email</label><input id="ae" name="email" type="email" required></div>
    <div class="field"><label for="ar">Role</label><select id="ar" name="role">${ROLE.map(([k, l, t]) => `<option value="${k}" ${k === 'admin' ? 'selected' : ''}>${l}: ${t}</option>`).join('')}</select></div>
    <div class="notice bad" id="aerr" hidden></div><div id="amade"></div><div class="modal__foot" style="padding:6px 0 0"><button type="button" class="btn btn--ghost" data-act="close-modal">Close</button><button class="btn" type="submit">Add admin</button></div></form>`);
  PA.forms.adminadd = (f) => PA.busy($('button[type=submit]', f), async () => {
    const e = $('#aerr'); e.hidden = true;
    try {
      const d = await PA.post('/admins', { name: f.elements.name.value, email: f.elements.email.value, role: f.elements.role.value });
      $('#amade').innerHTML = `<div class="notice ok">${ic('check')}<span>${d.emailed ? 'Admin added and emailed.' : 'Admin added.'} Share this temporary password privately — it’s shown only once.</span></div><div class="codebox"><b style="font-size:16px;letter-spacing:.02em">${esc(d.tempPassword)}</b><button type="button" class="icon-btn" data-act="copy" data-text="${esc(d.tempPassword)}" data-msg="Password copied" aria-label="Copy">${ic('copy')}</button></div>`;
      $('button[type=submit]', f).hidden = true; PA.refresh();
    } catch (er) { e.textContent = er.message; e.hidden = false; }
  });
  const aAct = async (fn, ok) => { try { await fn(); PA.toast(ok); PA.refresh(); } catch (e) { PA.toast(e.message, { type: 'err' }); } };
  PA.acts.apay = async (b) => {
    const on = b.dataset.on !== '1';
    if (await PA.confirm({ title: on ? `Let ${b.dataset.name} verify payments?` : `Stop ${b.dataset.name} verifying payments?`,
      text: on ? 'They’ll be able to mark UPI payments as verified (Paid) or rejected, and record payments. Only give this to people who can see the shop’s UPI or bank account.' : 'They can still manage orders, but can’t verify, reject or record payments.',
      ok: on ? 'Allow' : 'Stop' })) aAct(() => PA.patch('/admins/' + b.dataset.id, { can_verify_payments: on }), 'Permission updated');
  };
  PA.acts.aactive = (b) => aAct(() => PA.patch('/admins/' + b.dataset.id, { active: b.dataset.on !== '1' }), 'Updated');
  PA.acts.arole = (b) => { const u = PA.state.people.find((x) => String(x.id) === b.dataset.id); PA.modal(`Role of ${u.name}`, `<form data-form="arole" data-id="${u.id}" novalidate><div class="rolepick">${ROLE.map(([k, l, t]) => `<label class="check"><input type="radio" name="role" value="${k}" ${k === u.role ? 'checked' : ''}><span><b>${l}</b><br><small class="muted">${t}</small></span></label>`).join('')}</div>
    <fieldset class="extras" ${u.role === 'super_admin' ? '' : 'hidden'}><legend>This super admin may also</legend>${Object.entries(PERM).map(([k, t]) => `<label class="check"><input type="checkbox" name="perm" value="${k}" ${u.permissions.includes(k) ? 'checked' : ''}><span>${t}</span></label>`).join('')}</fieldset><p class="hint">Changing someone’s role signs them out. Staff accounts and ownership always stay with the owner.</p><div class="modal__foot" style="padding:14px 0 0"><button type="button" class="btn btn--ghost" data-act="close-modal">Cancel</button><button class="btn" type="submit">Save</button></div></form>`); $$('input[name=role]').forEach((i) => i.addEventListener('change', () => { $('.extras').hidden = i.value !== 'super_admin'; })); };
  PA.forms.arole = async (f) => { const role = f.querySelector('input[name=role]:checked').value; const u = PA.state.people.find((x) => String(x.id) === f.dataset.id); if (role === 'owner' && u.role !== 'owner') { const id = f.dataset.id; if (!(await PA.confirm({ title: `Make ${u.name} an owner?`, text: 'Owners can do everything, including removing you. To hand the business over, use Settings → Ownership and handover instead.', ok: 'Make owner', danger: true }))) return; return aAct(() => PA.patch('/admins/' + id, { role }), 'Role changed'); }
    const body = { role }; if (role === 'super_admin') body.permissions = $$('input[name=perm]:checked', f).map((i) => i.value); await aAct(() => PA.patch('/admins/' + f.dataset.id, body), 'Saved'); PA.closeModal(); };
  PA.acts.adel = async (b) => { if (await PA.confirm({ title: `Remove ${b.dataset.name}?`, text: 'They’ll be signed out and can’t sign in again. Their past activity stays in the log.', ok: 'Remove admin', danger: true })) aAct(() => PA.del('/admins/' + b.dataset.id), 'Admin removed'); };
  PA.acts.alink = async (b) => {
    try {
      const d = await PA.post(`/admins/${b.dataset.id}/reset-link`);
      PA.modal('Password reset link', `<p class="muted" style="margin-bottom:12px">${d.emailed ? `We emailed ${esc(b.dataset.name)} this link. ` : ''}It works once and expires in 30 minutes. Share it only with ${esc(b.dataset.name)}.</p><div class="codebox"><b style="font-size:13px;letter-spacing:0;font-weight:600">${esc(d.link)}</b><button class="icon-btn" data-act="copy" data-text="${esc(d.link)}" data-msg="Link copied" aria-label="Copy">${ic('copy')}</button></div>`);
    } catch (e) { PA.toast(e.message, { type: 'err' }); }
  };

  /* =============== YOUR ACCOUNT (the form is drawn by views-settings.js) =============== */
  PA.forms.chpw = (f) => PA.busy($('button[type=submit]', f), async () => {
    const er = $('#pwerr'); er.hidden = true;
    try { await PA.post('/auth/change-password', { current: f.elements.current.value, password: f.elements.password.value }); f.reset(); PA.toast('Password changed. Other devices were signed out.'); }
    catch (e) { er.textContent = e.message; er.hidden = false; }
  });
  PA.acts['logout-all'] = async () => { if (await PA.confirm({ title: 'Sign out everywhere?', text: 'You’ll be signed out on every device, including this one.', ok: 'Sign out everywhere' })) { try { await PA.post('/auth/logout-all'); } catch (e) { /* ignore */ } PA.state.admin = null; PA.stopPoll(); location.hash = '#/login'; $('#root').innerHTML = ''; PA.route(); } };
})();
