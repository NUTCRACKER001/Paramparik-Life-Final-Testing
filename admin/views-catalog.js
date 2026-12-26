/* Products & stock: the live shop's catalogue. Changes show on the shop straight away. */
(function () {
  'use strict';
  const PA = window.PA; const { $, $$, esc, money, ic, fmtD, plural, pill, debounce } = PA;
  const COLS = { bestsellers: 'Bestseller', popular: 'Popular', newArrivals: 'New arrival', recommended: 'Recommended' };
  const PAGE = 40; const P = { q: '', cat: '', brand: '', page: 1, f: '', sel: new Set(), data: null };
  const off = (v) => (v.mrp && v.price < v.mrp ? Math.round((1 - v.price / v.mrp) * 100) : 0);

  /* =============== PRODUCTS =============== */
  PA.views.products = async (host) => {
    P.data = await PA.get('/products'); P.sel.clear();
    host.innerHTML = `<div class="page"><div class="page__head"><div><h1>Products &amp; stock</h1><p>Whatever you change here updates the shop straight away.</p></div>
      <div class="row wrapflex"><a class="btn btn--soft" href="#/catalogues/new">${ic('plus')} Add catalogue</a><button class="btn" data-act="pedit" data-id="">${ic('plus')} Add product</button></div></div>
      <div class="toolbar"><div class="search">${ic('search')}<input class="inp" id="pq" type="search" placeholder="Search products" value="${esc(P.q)}" aria-label="Search products"></div>
        <select class="inp" id="pcat" style="width:auto" aria-label="Category"><option value="">All categories</option>${P.data.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select><select class="inp" id="pbrand" style="width:auto" aria-label="Brand"><option value="">All brands</option>${[...new Set(P.data.products.map((p) => p.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b)).map((b) => `<option>${esc(b)}</option>`).join('')}</select></div>
      <div class="hscroll" id="pchips"></div><section class="panel" style="padding:0;overflow:hidden" id="plist"></section></div>`;
    $('#pcat').value = P.cat; $('#pbrand').value = P.brand; if ($('#pbrand').value !== P.brand) P.brand = $('#pbrand').value = '';
    $('#pbrand').addEventListener('change', (e) => { P.brand = e.target.value; P.page = 1; drawList(); });
    $('#pq').addEventListener('input', debounce((e) => { P.q = e.target.value.trim().toLowerCase(); P.page = 1; drawList(); }, 200));
    $('#pcat').addEventListener('change', (e) => { P.cat = e.target.value; P.page = 1; drawList(); });
    drawList();
  };
  const flags = (p) => {
    const t = P.data.lowThreshold; const tr = p.variants.filter((v) => v.available);
    return { low: tr.some((v) => v.stock > 0 && v.stock <= t), out: tr.some((v) => v.stock === 0), hidden: !p.active || p.variants.some((v) => !v.available) };
  };
  function filtered() {
    return P.data.products.filter((p) => (!P.q || (p.display_name + ' ' + p.name + ' ' + p.brand + ' ' + p.variants.map((v) => `${v.sku || ''} ${v.barcode || ''}`).join(' ')).toLowerCase().includes(P.q)) && (!P.brand || p.brand === P.brand) && (!P.cat || p.category_id === P.cat) && (!P.f || flags(p)[P.f]));
  }
  function drawList() {
    const all = P.data.products; const fl = all.map(flags);
    const n = (k) => fl.filter((x) => x[k]).length;
    $('#pchips').innerHTML = [['', 'All', all.length], ['low', 'Low stock', n('low')], ['out', 'Sold out', n('out')], ['hidden', 'Hidden', n('hidden')]]
      .map(([k, l, c]) => `<button class="chip ${P.f === k ? 'is-on' : ''}" data-act="pfilter" data-f="${k}">${l} <b>${c}</b></button>`).join('');
    const found = filtered(); const pages = Math.max(1, Math.ceil(found.length / PAGE)); P.page = Math.min(P.page, pages); const rows = found.slice((P.page - 1) * PAGE, P.page * PAGE); const catName = Object.fromEntries(P.data.categories.map((c) => [c.id, c.name]));
    $('#plist').innerHTML = rows.length ? rows.map((p) => `<div class="prod" data-pid="${esc(p.id)}">
      <input type="checkbox" class="selbox" data-act="psel" data-id="${esc(p.id)}" ${P.sel.has(p.id) ? 'checked' : ''} aria-label="Select ${esc(p.display_name)}">${PA.thumb(p.image)}
      <div style="min-width:0"><div class="row wrapflex" style="gap:8px"><span class="prod__name">${esc(p.display_name)}</span>${!p.active ? pill('off', 'Hidden from shop') : ''}</div>
        <div class="prod__meta"><span class="muted small">${esc([p.brand, catName[p.category_id]].filter(Boolean).join(' · '))}</span>${p.collections.map((c) => `<span class="pill pill--plain" style="background:var(--grey-bg);height:20px;font-size:11.5px">${COLS[c]}</span>`).join('')}</div>
        <div class="vars">${p.variants.map((v) => varRow(p, v)).join('')}</div>
        <div class="prod__act"><button class="btn btn--soft btn--sm" data-act="pedit" data-id="${esc(p.id)}">${ic('edit')} Edit details</button><button class="btn btn--ghost btn--sm" data-act="ptoggle" data-id="${esc(p.id)}">${p.active ? 'Hide from shop' : 'Show on shop'}</button></div></div></div>`).join('') + (pages > 1 ? `<div class="pager"><button class="btn btn--ghost btn--sm" data-act="ppage" data-d="-1" ${P.page < 2 ? 'disabled' : ''}>Previous</button><span class="muted small">Page ${P.page} of ${pages} · ${plural(found.length, 'product')}</span><button class="btn btn--ghost btn--sm" data-act="ppage" data-d="1" ${P.page >= pages ? 'disabled' : ''}>Next</button></div>` : '')
      : `<div class="empty">${ic('box')}<h3>No products found</h3><p>Try another search or filter.</p></div>`;
  }
  function varRow(p, v) {
    const o = off(v); const noPrice = !v.price;
    return `<div class="var ${v.available ? '' : 'is-off'}" data-vid="${esc(v.id)}"><span class="lab">${esc(v.label)}${v.sku ? `<small class="muted mono" style="display:block;font-weight:400;font-size:11.5px">${esc(v.sku)}</small>` : ''}</span>
      <span class="pr">${noPrice ? '<span class="muted">No price yet</span>' : `<b>${money(v.price)}</b>${v.mrp && v.mrp > v.price ? `<s>${money(v.mrp)}</s><em>${o}% off</em>` : ''}`}</span>
      <span class="stockin" title="Units on the shelf. At 0 the shop shows this size as sold out."><button type="button" data-act="stk" data-d="-1" aria-label="One less">${ic('minus')}</button><input class="stk" type="number" min="0" inputmode="numeric" placeholder="0" value="${v.stock == null ? '' : v.stock}" data-pid="${esc(p.id)}" data-vid="${esc(v.id)}" aria-label="Stock for ${esc(p.display_name)} ${esc(v.label)}"><button type="button" data-act="stk" data-d="1" aria-label="One more">${ic('plus')}</button></span>
      <button class="switch sw" role="switch" aria-checked="${v.available ? 'true' : 'false'}" data-act="vtoggle" data-pid="${esc(p.id)}" data-vid="${esc(v.id)}" aria-label="${esc(v.label)} available on shop" title="${v.available ? 'Showing on shop' : 'Hidden on shop'}"></button></div>`;
  }
  const findV = (pid, vid) => { const p = P.data.products.find((x) => x.id === pid); return [p, p && p.variants.find((v) => v.id === vid)]; };
  async function saveVariant(pid, vid, body) {
    try { const d = await PA.patch(`/variants/${encodeURIComponent(pid)}/${encodeURIComponent(vid)}`, body); const [, v] = findV(pid, vid); Object.assign(v, d.variant); drawList(); return true; }
    catch (e) { PA.toast(e.message, { type: 'err' }); drawList(); return false; }
  }
  document.addEventListener('change', (e) => {
    const i = e.target; if (!i.classList || !i.classList.contains('stk')) return;
    const val = i.value.trim(); if (val === '') { PA.toast('Enter the stock as a number (0 means sold out).', { type: 'err' }); drawList(); return; }
    saveVariant(i.dataset.pid, i.dataset.vid, { stock: Number(val) }).then((ok) => ok && PA.toast('Stock set to ' + val));
  });
  PA.acts.stk = (b) => {
    const i = b.parentElement.querySelector('input'); const cur = i.value === '' ? 0 : Number(i.value);
    saveVariant(i.dataset.pid, i.dataset.vid, { stock: Math.max(0, cur + Number(b.dataset.d)) });
  };
  PA.acts.vtoggle = (b) => { const [, v] = findV(b.dataset.pid, b.dataset.vid); if (!v.price) return PA.toast('Add a price in Edit details before showing this size.', { type: 'err' }); saveVariant(b.dataset.pid, b.dataset.vid, { available: !v.available }); };
  PA.acts.pfilter = (b) => { P.f = b.dataset.f; P.page = 1; drawList(); };
  PA.acts.ppage = (b) => { P.page += Number(b.dataset.d); drawList(); $('#pchips').scrollIntoView({ block: 'start' }); };
  PA.acts.psel = (b) => { b.checked ? P.sel.add(b.dataset.id) : P.sel.delete(b.dataset.id); };
  PA.acts.ptoggle = async (b) => {
    const p = P.data.products.find((x) => x.id === b.dataset.id);
    try { await PA.patch('/products/' + encodeURIComponent(p.id), { active: !p.active }); p.active = p.active ? 0 : 1; drawList(); PA.toast(p.active ? 'Showing on shop' : 'Hidden from shop'); } catch (e) { PA.toast(e.message, { type: 'err' }); }
  };

  /* ----- product editor ----- */
  function shrink(file) {
    return new Promise((resolve) => {
      if (file.size < 350000 && /jpeg|webp/.test(file.type)) return resolve(file);
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => { const s = Math.min(1, 1200 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); c.toBlob((b) => resolve(b || file), 'image/jpeg', 0.86); };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file); }; img.src = url;
    });
  }
  const sizeRow = (v = {}) => `<div class="sz" data-vid="${esc(v.id || '')}"><input class="tbl-inp" data-k="label" placeholder="e.g. 500 ml" value="${esc(v.label || '')}" aria-label="Size"><input class="tbl-inp" data-k="mrp" type="number" min="0" step="any" placeholder="MRP" value="${v.mrp ?? ''}" aria-label="MRP"><input class="tbl-inp" data-k="price" type="number" min="0" step="any" placeholder="Price" value="${v.price || ''}" aria-label="Selling price"><input class="tbl-inp" data-k="stock" type="number" min="0" placeholder="0" value="${v.stock ?? ''}" aria-label="Stock" required>
    <label class="check" title="Show this size on the shop"><input type="checkbox" data-k="available" ${v.available === 0 ? '' : 'checked'}></label><button type="button" class="icon-btn" data-act="szdel" aria-label="Remove size">${ic('trash')}</button></div>`;
  PA.acts.pedit = async (b) => {
    let p = b.dataset.id ? P.data.products.find((x) => x.id === b.dataset.id) : null;
    if (p) { let ready = false; await PA.busy(b, async () => { try { p = { ...p, ...(await PA.get('/products/' + encodeURIComponent(p.id))) }; ready = true; } catch (e) { PA.toast(e.message, { type: 'err' }); } }); if (!ready || !$('#plist')) return; } // the long texts aren't in the list
    const d = p || { brand: PA.brand.name, name: '', display_name: '', category_id: '', image: '', intro: '', description: '', details: '', collections: [], active: 1, variants: [{}] };
    const m = PA.modal(p ? 'Edit product' : 'Add product', `<form data-form="product" data-id="${esc(p ? p.id : '')}" novalidate>
      <div class="imgbox" style="margin-bottom:16px"><span class="thumb" id="pimg">${d.image ? `<img src="${esc(PA.imgUrl(d.image))}" alt="">` : ic('leaf')}</span><div><input type="hidden" name="image" value="${esc(d.image || '')}"><label class="btn btn--soft btn--sm" for="pfile">${ic('plus')} ${d.image ? 'Change photo' : 'Upload photo'}</label><input id="pfile" type="file" accept="image/jpeg,image/png,image/webp" class="sr"><div class="muted small" style="margin-top:6px">JPG, PNG or WebP. Big photos are resized automatically.</div></div></div>
      <div class="field" data-f="name"><label for="pname">Product name</label><input id="pname" name="name" value="${esc(d.name)}" required><div class="err" role="alert"></div></div>
      <div class="grid2"><div class="field"><label for="pdn">Short name <span class="muted" style="font-weight:400">(shown on cards)</span></label><input id="pdn" name="display_name" value="${esc(d.display_name)}"></div>
        <div class="field" data-f="category_id"><label for="pcat2">Category</label><select id="pcat2" name="category_id" required><option value="">Choose…</option>${P.data.categories.map((c) => `<option value="${esc(c.id)}" ${c.id === d.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select><div class="err" role="alert"></div></div></div>
      <div class="field"><label for="pbr">Brand</label><input id="pbr" name="brand" maxlength="80" list="pbrs" value="${esc(d.brand || '')}"><datalist id="pbrs">${[...new Set(P.data.products.map((x) => x.brand).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
      <div class="field"><label for="pintro">Short introduction <span class="muted" style="font-weight:400">(one line on the product card)</span></label><input id="pintro" name="intro" maxlength="160" value="${esc(d.intro || '')}" placeholder="e.g. Cold-pressed in small batches for everyday cooking"></div>
      <div class="field"><label for="pdesc">Full description <span class="muted" style="font-weight:400">(product page)</span></label><textarea id="pdesc" name="description" rows="5" maxlength="2000">${esc(d.description)}</textarea></div>
      <div class="field"><label for="pdet">Ingredients &amp; product information <span class="muted" style="font-weight:400">(optional)</span></label><textarea id="pdet" name="details" rows="3" maxlength="1200" placeholder="Ingredients: …&#10;How to use: …&#10;Storage: …">${esc(d.details || '')}</textarea><span class="hint">One item per line as “Label: details”. Only add what you have confirmed.</span></div>
      <div class="field"><label>Shop sections</label><div class="chips">${Object.entries(COLS).map(([k, l]) => `<label class="check chip"><input type="checkbox" name="col" value="${k}" ${d.collections.includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
      <div class="field"><label>Sizes, prices &amp; stock</label><div class="sizes-ed" id="sizes"><div class="head"><span>Size</span><span>MRP ₹</span><span>Price ₹</span><span>Stock</span><span>Show</span><span></span></div>${d.variants.map(sizeRow).join('')}</div>
        <button type="button" class="btn btn--ghost btn--sm" data-act="szadd" style="margin-top:8px;align-self:start">${ic('plus')} Add a size</button><span class="hint">Enter the units you have for every size. At 0 the shop shows “Sold out” and won’t take orders for it.</span></div>
      <div class="field"><label>New category <span class="muted" style="font-weight:400">(optional — creates it when you save)</span></label><input name="newcat" maxlength="60" placeholder="e.g. Gift hampers"></div>
      <label class="check" style="margin-bottom:6px"><input type="checkbox" name="active" ${d.active ? 'checked' : ''}> Show this product on the shop</label>
      <div class="notice bad" id="perr" hidden></div>
      <div class="modal__foot" style="padding:12px 0 0">${p && PA.can('products.delete') ? `<button type="button" class="btn btn--danger" data-act="pdelete" style="margin-right:auto">${ic('trash')} Delete</button>` : ''}<button type="button" class="btn btn--ghost" data-act="close-modal">Cancel</button><button class="btn" type="submit">${p ? 'Save changes' : 'Add product'}</button></div></form>`, { wide: true });
    $('#pfile', m).addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return; const box = $('#pimg', m); box.innerHTML = '<span class="skel" style="width:100%;height:100%"></span>';
      try { const blob = await shrink(f); const r = await PA.api('POST', '/upload', blob); $('[name=image]', m).value = r.path; box.innerHTML = `<img src="${esc(PA.imgUrl(r.path))}" alt="">`; PA.toast('Photo uploaded'); }
      catch (err) { box.innerHTML = ic('leaf'); PA.toast(err.message, { type: 'err' }); }
    });
  };
  PA.acts.szadd = () => $('#sizes').insertAdjacentHTML('beforeend', sizeRow());
  PA.acts.szdel = (b) => { if ($$('#sizes .sz').length > 1) b.closest('.sz').remove(); else PA.toast('A product needs at least one size.', { type: 'err' }); };
  PA.forms.product = async (f) => {
    const err = $('#perr'); err.hidden = true;
    const rows = $$('#sizes .sz').map((r) => { const g = (k) => r.querySelector(`[data-k=${k}]`); return { id: r.dataset.vid || undefined, label: g('label').value, mrp: g('mrp').value, price: g('price').value, stock: g('stock').value, available: g('available').checked }; });
    const name = f.elements.name.value.trim(); PA.fieldErr(f, 'name', name ? '' : 'Enter a product name.');
    const cat = f.elements.category_id.value; const newcat = f.elements.newcat.value.trim(); PA.fieldErr(f, 'category_id', cat || newcat ? '' : 'Choose a category.');
    if (!name || !(cat || newcat)) return;
    PA.busy($('button[type=submit]', f), async () => {
      try {
        let category_id = cat; if (newcat) category_id = (await PA.post('/categories', { name: newcat })).id;
        const body = { name, brand: f.elements.brand.value.trim(), display_name: f.elements.display_name.value.trim() || name, category_id, image: f.elements.image.value || null, intro: f.elements.intro.value.trim(), description: f.elements.description.value, details: f.elements.details.value,
          collections: $$('[name=col]:checked', f).map((c) => c.value), active: f.elements.active.checked, variants: rows };
        if (f.dataset.id) await PA.put('/products/' + encodeURIComponent(f.dataset.id), body); else await PA.post('/products', body);
        PA.closeModal(); PA.toast(f.dataset.id ? 'Product saved' : 'Product added'); P.data = await PA.get('/products'); drawList();
      } catch (e) { err.textContent = e.message; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); }
    });
  };
  PA.acts.pdelete = async (b) => {
    const id = b.closest('form').dataset.id; const p = P.data.products.find((x) => x.id === id);
    if (!(await PA.confirm({ title: `Delete ${p.display_name}?`, text: 'It disappears from the shop for good. Past orders keep their details. If you might sell it again, choose “Hide from shop” instead.', ok: 'Delete product', danger: true }))) return;
    try { await PA.del('/products/' + encodeURIComponent(id)); PA.toast('Product deleted'); P.data = await PA.get('/products'); drawList(); } catch (e) { PA.toast(e.message, { type: 'err' }); }
  };

})();
