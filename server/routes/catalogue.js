'use strict';
/* Catalogue uploads. Everyone who may edit products may use them; the final import of stock with branches on also needs the branch permission. */
const express = require('express'); const { need, can } = require('../permissions'); const J = require('../catalogue/job'); const F = require('../catalogue/files'); const B = require('../branches'); const L = require('../lib'); const { D } = require('../db');
module.exports = function mount(r, wrap, baseUrl) {
  const edit = need('products.edit'); const w = (fn) => wrap(async (req, res) => { res.set('Cache-Control', 'no-store'); try { await fn(req, res); } catch (e) { if (e instanceof J.ImportError || e instanceof B.BranchError) return res.status(e.status || 400).json({ error: e.message }); throw e; } });
  r.get('/catalogues', edit, w(async (req, res) => res.json({ rows: await J.list(), maxBytes: F.LIMITS.bytes })));
  r.get('/catalogues/active', edit, w(async (req, res) => res.json({ rows: await J.active() })));
  r.post('/catalogues', edit, w(async (req, res) => { const s = await J.create(req.body || {}, req.admin, baseUrl(req)); await L.audit(req, 'catalogue_uploaded', `#${s.id} ${s.file_name}`); res.status(201).json(s); }));
  r.put('/catalogues/:id/parts/:n', edit, express.raw({ type: () => true, limit: F.LIMITS.chunk + 1024 }), w(async (req, res) => res.json(await J.putChunk(req.params.id, req.params.n, req.body))));
  r.post('/catalogues/:id/start', edit, w(async (req, res) => res.json(await J.start(req.params.id, (req.body || {}).mode))));
  r.post('/catalogues/:id/work', edit, w(async (req, res) => res.json(await J.work(req.params.id))));
  r.get('/catalogues/:id', edit, w(async (req, res) => res.json(await J.state(req.params.id, req.query.full === '1'))));
  r.get('/catalogues/:id/items', edit, w(async (req, res) => res.json(await J.items(req.params.id, req.query))));
  r.post('/catalogues/:id/items', edit, w(async (req, res) => res.status(201).json(await J.addItem(req.params.id, req.body || {}))));
  r.patch('/catalogues/:id/items/:item', edit, w(async (req, res) => res.json(await J.editItem(req.params.id, req.params.item, req.body || {}))));
  r.post('/catalogues/:id/bulk', edit, w(async (req, res) => res.json(await J.bulk(req.params.id, req.body || {}))));
  r.post('/catalogues/:id/options', edit, w(async (req, res) => res.json(await J.options(req.params.id, req.body || {}))));
  r.post('/catalogues/:id/import', edit, w(async (req, res) => {
    if ((await B.enabled()) && !can(req.admin, 'branches.manage') && (await D.one("SELECT 1 x FROM portal.import_items i, jsonb_array_elements(i.data->'variants') v WHERE i.import_id=? AND i.pick=1 AND i.errors=0 AND v->>'stock' IS NOT NULL LIMIT 1", [Number(req.params.id) || 0]))) return res.status(403).json({ error: 'Stock is kept per branch, and this catalogue changes stock. Ask the owner to import it.' });
    const s = await J.confirm(req.params.id, req.body || {}, req.admin); await L.audit(req, 'catalogue_confirmed', `#${s.id} ${s.file_name}: ${s.total} products`); res.json(s); }));
  r.post('/catalogues/:id/cancel', edit, w(async (req, res) => { const s = await J.cancel(req.params.id); await L.audit(req, 'catalogue_cancelled', `#${s.id} ${s.file_name} (${s.was})`); res.json(s); }));
  r.post('/catalogues/:id/retry', edit, w(async (req, res) => res.json(await J.retry(req.params.id))));
  r.post('/catalogues/:id/show', edit, w(async (req, res) => res.json(await J.publish(req.params.id, req.admin))));
  r.get('/catalogues/:id/changes', edit, w(async (req, res) => res.json({ rows: await J.changes(req.params.id, Number(req.query.page) || 1) })));
  r.get('/catalogues/:id/picture', edit, w(async (req, res) => { const p = await J.picture(req.params.id, req.query.ref || ''); if (!p) return res.status(404).end(); res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' }).send(p.data); }));
  r.get('/catalogues/:id/report.csv', edit, w(async (req, res) => {
    const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }; // a spreadsheet must never run something that came from a file
    const rows = await J.report(req.params.id); const say = (i) => (i.state === 'done' ? i.result : i.state === 'review' ? (i.pick ? 'Not reached (cancelled)' : 'Not selected') : `${i.state === 'failed' ? 'Failed' : 'Skipped'}: ${i.result}`); const out = [['Brand', 'Product', 'Size', 'SKU', 'Barcode', 'MRP', 'Price', 'Stock in file', 'Result', 'Notes', 'Product ID'].map(cell).join(',')];
    for (const i of rows) for (const v of i.data.variants.length ? i.data.variants : [{}]) out.push([i.brand, i.name, v.label, v.sku, v.barcode, v.mrp, v.price, v.stock, say(i), i.issues.filter((x) => x.l === 'error').map((x) => x.m).join(' '), i.product_id].map(cell).join(',')); res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="catalogue-${Number(req.params.id) || 0}-report.csv"` }).send('\ufeff' + out.join('\r\n')); }));
};
