'use strict';
/* Turns the text of a catalogue into products. Rules only: no network, no database, no AI, and nothing found in a file is ever run or followed,
 * it is only compared with the word lists below. The same file always gives the same result.
 *
 * In:  units, in order. A unit is one sheet part { kind:'rows', sheet, rows:[{ n, cells:[text…], img }] } or one page { kind:'page', n, lines:[…], images:[…], ocr }.
 * Out: records (one per size found) → products (one per product, with all its sizes).
 */
const clean = (v, n = 300) => String(v == null ? '' : v).normalize('NFKC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = (s) => clean(s, 400).toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/* ---------- sizes: what is in the packet. Never the number of packets in the shop. ---------- */
const UNITS = { ml: ['ml', 1, 'ml'], mls: ['ml', 1, 'ml'], millilitre: ['ml', 1, 'ml'], milliliter: ['ml', 1, 'ml'], cl: ['ml', 10, 'cl'], l: ['ml', 1000, 'L'], lt: ['ml', 1000, 'L'], ltr: ['ml', 1000, 'L'], ltrs: ['ml', 1000, 'L'], litre: ['ml', 1000, 'L'], litres: ['ml', 1000, 'L'], liter: ['ml', 1000, 'L'], liters: ['ml', 1000, 'L'],
  g: ['g', 1, 'g'], gm: ['g', 1, 'g'], gms: ['g', 1, 'g'], gram: ['g', 1, 'g'], grams: ['g', 1, 'g'], kg: ['g', 1000, 'kg'], kgs: ['g', 1000, 'kg'], kilo: ['g', 1000, 'kg'], kilogram: ['g', 1000, 'kg'], mg: ['g', 0.001, 'mg'], oz: ['oz', 1, 'oz'], lb: ['lb', 1, 'lb'], lbs: ['lb', 1, 'lb'],
  tablet: ['tab', 1, 'tablets'], tablets: ['tab', 1, 'tablets'], tabs: ['tab', 1, 'tablets'], capsule: ['cap', 1, 'capsules'], capsules: ['cap', 1, 'capsules'], caps: ['cap', 1, 'capsules'], sachet: ['sac', 1, 'sachets'], sachets: ['sac', 1, 'sachets'], pc: ['pc', 1, 'pcs'], pcs: ['pc', 1, 'pcs'], piece: ['pc', 1, 'pcs'], pieces: ['pc', 1, 'pcs'] };
const U = Object.keys(UNITS).sort((a, b) => b.length - a.length).join('|');
const SIZE_SRC = `(?<![\\p{L}\\d.,])(?:(\\d{1,3})\\s*[x×*]\\s*)?(\\d{1,5}(?:[.,]\\d{1,3})?)\\s*-?\\s*(${U})(?![\\p{L}\\d])(?:\\s*[x×*]\\s*(\\d{1,3})(?![\\d\\p{L}.]))?`;
const sizeRe = () => new RegExp(SIZE_SRC, 'giu');
function sizesIn(text) {
  const out = []; for (const m of clean(text, 600).matchAll(sizeRe())) {
    const [base, k, show] = UNITS[m[3].toLowerCase()]; const n = Number(m[2].replace(',', '.')); if (!(n > 0)) continue; const times = Number(m[1] || m[4] || 1);
    out.push({ label: `${times > 1 ? times + ' x ' : ''}${n} ${show}`, key: `${times}*${base}:${+(n * k).toFixed(4)}`, at: m.index, end: m.index + m[0].length });
  } return out;
}
// "500-ml", "0.5 L" and "500 ML" are the same size; "Family pack" is a size too, just not a measured one
const sizeKey = (label) => { const s = sizesIn(label); return s.length === 1 && norm(label).length <= s[0].label.length + 6 ? s[0].key : 't:' + norm(label); };

/* ---------- numbers ---------- */
const EMPTY = /^(?:|-+|–|—|n\/?a|nil|none|tbd|tba|on request|por|poa|\.)$/i;
function money(v) { // null = nothing there, NaN = something that isn't a price
  let s = clean(v, 60); if (EMPTY.test(s)) return null; s = s.replace(/^(?:mrp|price|rate|sp|only)\b[\s:.-]*/i, '').replace(/(?:₹|\brs\.?|\binr\b|\brupees?\b)/gi, '').replace(/\/-|\/=|\bonly\b/gi, '').replace(/\(?incl.*$/i, '').trim();
  if (!/^\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2}\d*)?$|^\d+(?:\.\d+)?$/.test(s)) return NaN; return Math.round(Number(s.replace(/,/g, '')) * 100) / 100;
}
function count(v) { const s = clean(v, 40); if (EMPTY.test(s)) return null; const m = s.replace(/,/g, '').match(/^(\d{1,7})(?:\.0+)?\s*(?:nos?\.?|units?|pcs?|pieces?|bottles?|packs?|in stock)?$/i); return m ? Number(m[1]) : NaN; }
const barcode = (v) => { const d = clean(v, 40).replace(/[\s-]/g, ''); if (!/^\d{8}$|^\d{12,14}$/.test(d)) return ''; let s = 0; const a = d.split('').reverse().map(Number); for (let i = 1; i < a.length; i++) s += a[i] * (i % 2 ? 3 : 1); return (10 - (s % 10)) % 10 === a[0] ? d : ''; };

/* ---------- column headings ---------- */
const HEAD = {
  name: ['product name', 'name of product', 'name of the product', 'item name', 'product title', 'name', 'product', 'products', 'item', 'items', 'particulars', 'particular', 'title', 'product description', 'item description', 'description of goods', 'product details'],
  brand: ['brand', 'brand name', 'make', 'manufacturer', 'company', 'company name'], category: ['category', 'product category', 'category name', 'product type', 'type', 'group', 'product group', 'range', 'segment', 'department', 'sub category', 'subcategory'],
  description: ['description', 'details', 'about', 'long description', 'short description', 'features', 'benefits', 'benefit'],
  sku: ['sku', 'sku code', 'sku no', 'sku id', 'item code', 'item no', 'product code', 'product id', 'code', 'article', 'article no', 'article code', 'part no', 'model', 'model no', 'cat no', 'ref', 'ref no'],
  barcode: ['barcode', 'bar code', 'ean', 'ean code', 'ean 13', 'ean13', 'upc', 'gtin'],
  size: ['size', 'sizes', 'variant', 'variants', 'weight', 'volume', 'net weight', 'net wt', 'net qty', 'net quantity', 'net content', 'net contents', 'pack size', 'packsize', 'unit size', 'grammage', 'capacity', 'uom', 'unit', 'packing size'],
  mrp: ['mrp', 'm r p', 'mrp rs', 'mrp inr', 'mrp in rs', 'maximum retail price', 'max retail price', 'list price'],
  price: ['price', 'selling price', 'sale price', 'sales price', 'sell price', 'sp', 'rate', 'our price', 'offer price', 'unit price', 'retail price', 'price rs', 'price inr', 'price in rs', 'rate rs', 'customer price', 'online price', 'discounted price', 'net price'],
  stock: ['stock', 'stock qty', 'stock quantity', 'current stock', 'inventory', 'in stock', 'qty in stock', 'quantity in stock', 'opening stock', 'closing stock', 'available stock', 'on hand', 'qty on hand', 'balance', 'balance qty', 'units in stock', 'stock units', 'new stock'],
  qty: ['qty', 'quantity', 'available quantity', 'available qty', 'quantities'],
  packaging: ['packaging', 'packing', 'pack', 'pack type', 'packaging type', 'container', 'case qty', 'case pack', 'case size', 'qty per case', 'units per case', 'pcs per case', 'pcs per carton', 'carton qty', 'carton', 'box qty', 'pcs per box', 'master pack', 'inner pack', 'moq'],
  image: ['image', 'image url', 'image link', 'images', 'photo', 'photo url', 'picture', 'product image'],
  skip: ['cost', 'cost price', 'purchase price', 'purchase rate', 'dealer price', 'dealer rate', 'distributor price', 'distributor rate', 'wholesale price', 'wholesale rate', 'trade price', 'trade rate', 'landing price', 'landing cost', 'ptr', 'pts', 'dp', 's no', 'sno', 'sr no', 'srno', 'sl no', 'slno', 'serial no', 'no', 'hsn', 'hsn code', 'gst', 'gst rate', 'tax', 'discount', 'margin', 'total', 'value', 'amount', 'remarks', 'nutrition', 'shelf life', 'expiry']
};
const HEAD_OF = new Map(); for (const [f, a] of Object.entries(HEAD)) for (const t of a) if (!HEAD_OF.has(t)) HEAD_OF.set(t, f);
function heading(text) { // one column heading → { f, size? } or null
  const t = norm(text); if (!t || t.length > 44) return null; if (HEAD_OF.has(t)) return { f: HEAD_OF.get(t) };
  const s = sizesIn(text); if (s.length === 1) { const rest = norm(clean(text).slice(0, s[0].at) + ' ' + clean(text).slice(s[0].end)); const f = rest === '' ? 'price' : HEAD_OF.get(rest); if (['price', 'mrp', 'stock', 'sku', 'barcode'].includes(f)) return { f, size: s[0] }; if (f === 'qty') return { f: 'stock', size: s[0] }; }
  const short = t.replace(/\b(in|inr|rs|rupees|incl|inclusive|of|all|taxes|tax|gst|with|per|unit|units|nos|the|approx|pcs|ml|gm|kg)\b/g, ' ').replace(/\s+/g, ' ').trim(); return short !== t && HEAD_OF.has(short) ? { f: HEAD_OF.get(short) } : null;
}
function headerOf(cells) { // a row of headings, or null
  const map = cells.map((c) => (clean(c) ? heading(c) : null)); const filled = cells.filter((c) => clean(c)).length; const hit = map.filter(Boolean); if (hit.length < 2 || hit.length < filled * 0.5) return null;
  const has = (f) => hit.some((h) => h.f === f); const kinds = new Set(hit.filter((h) => h.f !== 'skip').map((h) => h.f + (h.size ? '*' : ''))); const useful = kinds.size;
  if (!has('name') && has('description')) { const m = map.find((h) => h && h.f === 'description'); m.f = 'name'; }
  if (useful < 2 || !(hit.some((h) => ['name', 'sku', 'barcode'].includes(h.f)) || (hit.some((h) => h.f === 'size') && hit.some((h) => ['price', 'mrp', 'stock'].includes(h.f))))) return null;
  const seen = new Set(); return map.map((h) => { if (!h) return null; const k = h.f + '|' + (h.size ? h.size.key : ''); if (h.f !== 'skip' && seen.has(k)) return null; seen.add(k); return h; }); // the first of two equal headings counts
}

/* ---------- headings between products: a brand or a category? ---------- */
const JUNK = /^(?:page\b|catalogue?s?\b|product catalogue?|price ?list|rate list|contents?$|index$|contact\b|email\b|e-mail|phone\b|mobile\b|tel\b|whats ?app|www\.|https?:|gstin?\b|address\b|terms\b|note\b|notes\b|\*|all prices|prices? (?:are|incl)|thank you|effective|w\.?e\.?f|date\b|total\b|grand total|sub ?total|continued|available (?:in|sizes)|new arrivals?$|our products$|products$|sheet ?\d+$)|@|\bwww\.|\.com\b|\b\d{10}\b|^\d+$/i;
const CATEGORY_WORDS = /\b(oils?|ghee|flours?|atta|rice|dals?|pulses|grains?|cereals|millets?|spices?|masalas?|honey|sweeteners?|jaggery|sugar|teas?|coffee|beverages?|juices?|drinks?|snacks?|namkeen|biscuits|cookies|pickles?|sauces?|chutneys?|dairy|milk|nuts|dry ?fruits|seeds|hair|skin|face|body|baby|oral|personal|beauty|cosmetics?|care|soaps?|shampoos?|creams?|lotions?|supplements?|vitamins?|medicines?|herbal|ayurvedic|cleaners?|cleaning|detergents?|household|home|kitchen|pooja|puja|incense|candles?|stationery|gifts?|hampers?|combo|accessories|essential|edible|cold ?pressed|vinegars?|salts?)\b/i;
function headingKind(raw, ctx) {
  const labelled = clean(raw, 120).match(/^(brand|brand name|make|company|category|range|group)\s*[:\-–]\s*(.+)$/i); let t = labelled ? labelled[2] : clean(raw, 120); t = t.replace(/^[\W_]+|[\W_]+$/g, '').trim(); const k = norm(t); if (!k || k.length < 2) return null;
  if (labelled) return /brand|make|company/i.test(labelled[1]) ? { brand: t, sure: true } : { category: t, sure: true }; if (JUNK.test(clean(raw)) || t.split(' ').length > 6 || t.length > 60 || /\d{4,}/.test(t)) return null;
  if (ctx.brands.has(k)) return { brand: ctx.brands.get(k), sure: true }; if (ctx.categories.has(k)) return { category: ctx.categories.get(k), sure: true }; if (CATEGORY_WORDS.test(t)) return { category: t, sure: false }; return { brand: t, sure: false };
}
const tidyCase = (s) => (s.length > 3 && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s(/&-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s);

/* ---------- the reader: walks through the file, remembering which brand, category, table and product it is in ---------- */
class Reader {
  constructor({ brands = [], categories = [] } = {}) { this.brands = new Map(brands.filter(Boolean).map((b) => [norm(b), clean(b, 80)])); this.categories = new Map(categories.map((c) => [norm(c), clean(c, 60)])); this.out = []; this.table = null; this.reset(); }
  reset() { this.brand = ''; this.brandSure = false; this.category = ''; this.last = null; this.table = null; }
  ctx() { return { brands: this.brands, categories: this.categories }; }
  head(raw) { const h = headingKind(raw, this.ctx()); if (!h) return false; if (h.brand) { this.brand = tidyCase(h.brand); this.brandSure = h.sure; this.category = ''; if (h.sure) this.brands.set(norm(h.brand), this.brand); } else this.category = tidyCase(h.category); this.last = null; return true; }
  push(r) { r.brandFrom = r.brand ? 'given' : ''; if (!r.brand && this.brand) { r.brand = this.brand; r.brandFrom = this.brandSure ? 'heading' : 'guess'; } if (!r.category) r.category = this.category; this.out.push(r); return r; }

  /* one row of a table (a spreadsheet, or a table found on a page) */
  row(cells, map, at) {
    const got = {}; const wide = []; cells.forEach((c, i) => { const h = map[i]; const v = clean(c, 2000); if (!h || h.f === 'skip' || !v) return; if (h.size) wide.push({ size: h.size, f: h.f, v }); else if (got[h.f] === undefined) got[h.f] = v; });
    const filled = cells.filter((c) => clean(c)); if (!filled.length) return; const notes = [];
    if (filled.length === 1 && !(got.name && map.findIndex((h) => h && h.f === 'name') > 0) && !got.sku && !got.barcode && (!got.name || !wide.length) && !(got.price || got.mrp || got.size || got.stock || got.image) && sizesIn(filled[0]).length === 0) { this.head(filled[0]) ; return; } // a row with one cell is a heading between products
    let name = got.name || ''; let carried = false; if (!name && this.last && (got.size || got.sku || got.barcode || got.price || got.mrp || wide.length)) { name = this.last.fullName; carried = true; } if (!name && !got.sku && !got.barcode) return;
    if (/^(?:grand )?total\b/i.test(name)) return; const inName = sizesIn(name); let size = got.size || ''; let stock = got.stock; let packaging = got.packaging || '';
    if (got.qty !== undefined) { if (sizesIn(got.qty).length) { if (!size) size = got.qty; } else if (stock === undefined && !Number.isNaN(count(got.qty))) { stock = got.qty; notes.push('qty'); } } // "Quantity" can mean the size or the stock: the unit decides
    if (size && !sizesIn(size).length && /^\d+(?:\.\d+)?$/.test(size)) { notes.push('unitless'); } if (packaging && !size && !inName.length && sizesIn(packaging).length === 1) size = packaging;
    const base = { fullName: name, name: stripSizes(name, inName, !carried || inName.length), brand: got.brand || (carried && this.last ? this.last.givenBrand : ''), givenBrand: got.brand || (carried && this.last ? this.last.givenBrand : ''), category: got.category || (carried && this.last ? this.last.category : ''), description: got.description || '', packaging, image: got.image || '', at, notes, how: at.page ? 'pdf-table' : 'table' };
    if (got.brand) this.brands.set(norm(got.brand), clean(got.brand, 80)); this.last = base;
    if (wide.length) { const by = new Map(); for (const w of wide) { if (!by.has(w.size.key)) by.set(w.size.key, { size: w.size.label }); by.get(w.size.key)[w.f] = w.v; } let any = false; for (const v of by.values()) if (!Object.entries(v).every(([k, x]) => k === 'size' || EMPTY.test(x))) { this.push({ ...base, notes: [...notes], sku: v.sku || '', barcode: v.barcode || '', size: v.size, mrp: v.mrp, price: v.price, stock: v.stock }); any = true; } if (any) return; }
    const many = sizesIn(size); const list = (v) => (v == null ? [] : String(v).split(/\s*[\/|;\n]\s*|\s*,\s+/).filter(Boolean)); // "25 / 50 / 100 ml" in one cell, prices in the same order
    if (many.length > 1) { const p = list(got.price); const m = list(got.mrp); const s = list(stock); const k = list(got.sku); const pick = (a, i) => (a.length === many.length ? a[i] : a.length === 1 && many.length === 1 ? a[0] : ''); if ((p.length && p.length !== many.length) || (m.length && m.length !== many.length)) notes.push('uneven'); many.forEach((z, i) => this.push({ ...base, notes: [...notes], sku: pick(k, i), barcode: '', size: z.label, price: pick(p, i), mrp: pick(m, i), stock: pick(s, i) })); return; }
    this.push({ ...base, sku: got.sku || '', barcode: got.barcode || '', size: size ? (many.length === 1 && sizeKey(size)[0] !== 't' ? many[0].label : size) : inName.length === 1 ? inName[0].label : '', price: got.price, mrp: got.mrp, stock });
  }
  rows(unit) {
    if (unit.first) { this.reset(); const h = clean(unit.sheet, 60); if (h && !/^(sheet|page|table)\s*\d*$/i.test(h)) this.head(h); } let since = 0;
    for (const r of unit.rows) { const h = headerOf(r.cells); if (h) { this.table = { map: h }; since = 0; this.last = null; continue; }
      if (!this.table) { const only = r.cells.filter((c) => clean(c)); if (only.length === 1) this.head(only[0]); else if (only.length > 1 && ++since === 25) { this.table = { map: guessColumns(unit.rows, r) }; this.guessed = true; } continue; }
      const n = this.out.length; this.row(r.cells, this.table.map, { sheet: unit.sheet, row: r.n }); if (this.out.length > n && r.img && this.out[n]) this.out[n].imageId = r.img; }
  }

  /* one page of a PDF or a scan */
  page(p) {
    if (p.ocr != null) p = { ...p, lines: p.lines.map((l) => ({ ...l, cells: l.cells.map((c) => ({ ...c, t: scanSlips(c.t) })) })) };
    const start = this.out.length; const lines = p.lines.filter((l) => clean(l.cells.map((c) => c.t).join(' '))); const sizes = lines.flatMap((l) => l.cells.flatMap((c) => Array(Math.max(1, Math.round(c.t.length / 8))).fill(l.size))).sort((a, b) => a - b); const body = sizes[Math.floor(sizes.length / 2)] || 10; let free = []; let prev = null;
    if (this.table && this.table.sheet) this.table = null; if (p.ocr != null && !this.table) { this.brand = ''; this.category = ''; } /* a scan can miss a heading: better no brand than the previous page's */ const flush = () => { if (free.length) { this.free(free, body, p); free = []; } };
    for (const l of lines) {
      const text = l.cells.map((c) => c.t).join(' '); if (/^(?:page\s*)?\d+(?:\s*(?:\/|of)\s*\d+)?$/i.test(clean(text)) || (l.cells.length <= 2 && JUNK.test(clean(text)))) continue; const h = l.cells.length > 1 ? headerOf(l.cells.map((c) => c.t)) : null;
      if (h) { flush(); const map = h; const cols = l.cells.map((c) => [c.x, c.x + c.w]); if (p.ocr != null && this.scanned) this.scanned.map.forEach((o, i) => { const [a, b] = this.scanned.cols[i]; if (o && !map.some((m) => m && m.f === o.f) && !cols.some(([x, y]) => x < b + 4 && y > a - 4)) { map.push(o); cols.push([a, b]); } }); /* a heading the scan missed, known from the table before */ this.table = { map, cols, page: p.n }; if (p.ocr != null) this.scanned = this.table; this.last = null; prev = l; continue; }
      if (this.table) {
        const row = this.table.cols.map(() => ''); let fits = 0; for (const c of l.cells) { const i = nearest(this.table.cols, c); if (i >= 0) { row[i] = row[i] ? row[i] + ' ' + c.t : c.t; fits++; } }
        const f = row.map((c, i) => (c && this.table.map[i] ? this.table.map[i].f : null)).filter(Boolean); const money_ = f.some((x) => ['price', 'mrp', 'size', 'stock', 'sku', 'barcode', 'qty'].includes(x));
        if (fits && money_) { const n = this.out.length; if (p.ocr != null) this.table.map.forEach((h, i) => { if (h && h.f === 'size' && /^\d{2,3}9$/.test(row[i])) row[i] = row[i].slice(0, -1) + ' g'; }); this.row(row, this.table.map, { page: p.n, y: l.y, x: l.cells[0].x }); if (this.out.length > n) { this.out[n].pos = { x: l.cells[0].x, y: l.y }; prev = l; } continue; }
        const isName = f.length && f.every((x) => ['name', 'description', 'brand', 'category'].includes(x)); const near = prev && l.y - prev.y < Math.max(prev.size, l.size) * 1.5 && Math.abs(l.size - prev.size) < 0.6 && !l.bold;
        if (isName && near && this.last && this.out.length > start) { for (const i of row.keys()) if (row[i] && this.table.map[i]) { const k = this.table.map[i].f; if (k === 'name') { const same = this.last.fullName; for (let j = this.out.length - 1; j >= start && this.out[j].fullName === same; j--) { this.out[j].name = clean(`${this.out[j].name} ${stripSizes(row[i], sizesIn(row[i]), true)}`, 140); this.out[j].fullName = clean(`${same} ${row[i]}`, 200); if (!this.out[j].size && sizesIn(row[i]).length === 1) this.out[j].size = sizesIn(row[i])[0].label; } this.last.fullName = clean(`${same} ${row[i]}`, 200); } else if (k === 'description') this.out[this.out.length - 1].description = clean(`${this.out[this.out.length - 1].description} ${row[i]}`, 2000); } prev = l; continue; } // the name ran on to a second line
        if (l.cells.length === 1 && this.head(text)) { prev = l; continue; } if (JUNK.test(clean(text)) || l.cells.length === 1) continue; this.table = null; // the table has ended
      }
      free.push(l);
    }
    flush(); const mine = this.out.slice(start); for (const r of mine) { r.at.page = p.n; if (p.ocr != null) r.ocr = p.ocr; } this.pictures(p, mine);
  }
  /* a page without a table: product cards, or lists like "Coconut Oil 500 ml ₹240" */
  free(lines, body, p) {
    const bands = []; let band = []; for (const l of lines) { const text = l.cells.map((c) => c.t).join(' '); const big = l.size >= body * 1.3 && l.cells.length === 1 && !tokens(text).length && letters(text) >= 3; if (big) { if (band.length) bands.push(band); bands.push([l]); band = []; } else band.push(l); } if (band.length) bands.push(band);
    let pending = null; bands.forEach((b, i) => { if (b.length === 1 && b[0].size >= body * 1.3 && b[0].cells.length === 1) { const t = b[0].cells[0].t; const next = bands[i + 1]; const label = labelled(t); const showsPrice = next && next[0].size < body * 1.3 && (() => { const first = next.slice(0, 5); const n = first.findIndex((x) => x.cells.some((c) => tokens(c.t).length)); const names = first.slice(0, n < 0 ? 5 : n).flatMap((x) => x.cells.map((c) => c.t)).filter((x) => letters(x) >= 3 && x.split(' ').length <= 7 && !/[.!,;]$/.test(x) && !labelled(x).length); return n >= 0 && names.length === 0; })(); if (label.length || !showsPrice || JUNK.test(clean(t))) { this.head(t); pending = null; } else pending = b[0]; return; }
      this.columns(pending ? [pending, ...b] : b, body, p); pending = null; });
  }
  columns(lines, body, p) { // cards side by side are read one column at a time
    const segs = lines.flatMap((l) => l.cells.map((c) => ({ ...c, y: l.y, size: l.size, bold: l.bold }))); const w = p.w || 600; const edges = [];
    const narrow = segs.filter((s) => s.w < w * 0.55); const step = 4; const n = Math.ceil(w / step); const used = new Array(n).fill(0); for (const s of narrow) for (let i = Math.max(0, Math.floor(s.x / step)); i <= Math.min(n - 1, Math.floor((s.x + s.w) / step)); i++) used[i]++;
    let run = 0; for (let i = 0; i < n; i++) { if (!used[i]) run++; else { if (run * step >= 12 && i - run > 0) edges.push((i - run / 2) * step); run = 0; } } let cuts = edges; const split = (cs) => { const g = Array.from({ length: cs.length + 1 }, () => []); for (const s of segs) g[cs.filter((c) => s.x >= c).length].push(s); return g; }; // every column must have product names of its own, or it is only a column of prices
    const good = (g) => g.filter((s) => letters(s.t) >= 4 && !/^[\d\s₹.,/-]+$/.test(s.t) && letters(leftover(s.t)) >= 4).length >= 1; for (let i = 0; i < cuts.length;) { const g = split(cuts); if (good(g[i + 1]) && good(g[i])) i++; else cuts = cuts.filter((_, j) => j !== i); }
    for (const g of split(cuts)) { const rows = new Map(); for (const s of g) { const k = [...rows.keys()].find((y) => Math.abs(y - s.y) < 3) ?? s.y; if (!rows.has(k)) rows.set(k, []); rows.get(k).push(s); } this.card([...rows.entries()].sort((a, b) => a[0] - b[0]).map(([y, ss]) => ({ y, x: Math.min(...ss.map((s) => s.x)), size: Math.max(...ss.map((s) => s.size)), bold: ss.some((s) => s.bold), t: ss.sort((a, b) => a.x - b.x).map((s) => s.t).join('  ') })), p); }
  }
  card(lines, p) {
    let cur = null; const done = () => { if (cur) { const { items, ...base } = cur; if (items.length || cur.sku || cur.barcode) { const list = items.length ? items : [{}]; for (const it of list) this.push({ ...base, sku: it.sku || (list.length === 1 ? cur.sku : ''), barcode: it.barcode || (list.length === 1 ? cur.barcode : ''), notes: [...base.notes], size: it.size || '', price: it.price, mrp: it.mrp, stock: it.stock }); } else if (cur.alone) this.head(cur.fullName); } cur = null; };
    const start = (t, l, sizes) => { done(); cur = { fullName: t, name: stripSizes(t, sizesIn(t), true), brand: '', category: '', description: '', packaging: '', sku: '', barcode: '', image: '', at: { page: p.n }, pos: { x: l.x, y: l.y }, font: l.size, lastY: l.y, notes: [], how: 'pdf', items: [], alone: !sizes }; };
    const last = () => cur.items[cur.items.length - 1];
    for (const l of lines) {
      const raw = clean(l.t, 600); if (!raw) continue; const kv = labelled(raw); const rest = kv.length ? clean(kv.rest) : raw; const toks = tokens(rest); const left = leftover(rest);
      if (kv.length) { const b = kv.find((x) => x.f === 'brand' || x.f === 'category'); if (b && (!cur || !cur.items.length) && !cur) { this.head(`${b.f}: ${b.v}`); if (kv.length === 1 && !letters(left)) continue; } }
      if (letters(left) >= 3 && !JUNK.test(rest)) {
        const own = toks.length > 0; const words = left.split(' ').length; const smaller = cur && l.size < cur.font - 0.6; const complete = cur && cur.items.length > 0;
        if (cur && !own && !kv.length && (smaller || words > 9 || /[.!]$/.test(rest)) && l.y - cur.lastY < l.size * 6) { cur.description = clean(`${cur.description} ${rest}`, 2000); cur.lastY = l.y; continue; }
        if (cur && !own && !complete && !cur.description && l.y - cur.lastY < l.size * 1.7 && Math.abs(l.size - cur.font) < 0.6 && Boolean(l.bold) === Boolean(cur.bold)) { cur.fullName = clean(`${cur.fullName} ${rest}`, 200); cur.name = stripSizes(cur.fullName, sizesIn(cur.fullName), true); cur.alone = true; cur.lastY = l.y; continue; }
        if (!(own && cur && /^(?:pack(?:ing)?|size|net|available|in|of|only|per|each|bottle|jar|pouch|tin|box|weight|wt|qty|volume|off|save|incl.*|taxes)(?:\s+(?:of|in|size|sizes|weight|wt|qty|bottle|jar|only))*$/i.test(left))) { start(left, l, own); cur.bold = l.bold; }
      }
      if (!cur) continue; cur.lastY = l.y; const sizes = toks.filter((t) => t.k === 'size'); const prices = toks.filter((t) => t.k === 'price'); const mrps = toks.filter((t) => t.k === 'mrp');
      if (sizes.length > 1 && prices.length && prices.length === sizes.length) sizes.forEach((s, i) => cur.items.push({ size: s.v, price: prices[i].v, mrp: mrps.length === sizes.length ? mrps[i].v : undefined }));
      else if (sizes.length) { sizes.forEach((s) => cur.items.push({ size: s.v })); if (sizes.length === 1) { if (prices[0]) last().price = prices[0].v; if (mrps[0]) last().mrp = mrps[0].v; } else if (prices.length || mrps.length) cur.notes.push('uneven'); cur.row = sizes.length; }
      else if (prices.length || mrps.length) { const open = cur.items.filter((i) => i.price === undefined && i.mrp === undefined); if (prices.length > 1 && open.length === prices.length) prices.forEach((x, i) => { open[i].price = x.v; }); else { if (!cur.items.length) cur.items.push({}); if (cur.items.length > 1 && open.length > 1) cur.notes.push('uneven'); else { if (prices[0]) last().price = prices[0].v; if (mrps[0]) last().mrp = mrps[0].v; } } }
      for (const x of kv) { if (x.f === 'sku' || x.f === 'barcode') { cur[x.f] = x.v; if (cur.items.length) last()[x.f] = x.v; } else if (x.f === 'stock') { if (!cur.items.length) cur.items.push({}); last().stock = x.v; } else if (['brand', 'category', 'description', 'packaging'].includes(x.f)) { if (!cur[x.f]) cur[x.f] = x.v; if (x.f === 'brand') this.brands.set(norm(x.v), x.v); } }
    }
    done();
  }
  pictures(p, mine) { // each picture goes to the closest product, each product gets one picture
    if (!p.images || !p.images.length) return; const pairs = []; const firsts = mine.filter((r, i) => r.pos && (i === 0 || mine[i - 1].fullName !== r.fullName));
    for (const im of p.images) for (const r of firsts) { const table = r.how === 'pdf-table'; const dy = table ? Math.abs(im.y + im.h / 2 - r.pos.y) : r.pos.y >= im.y + im.h * 0.6 ? Math.max(0, r.pos.y - im.y - im.h) : r.pos.y < im.y ? (im.y - r.pos.y) * 2.5 : 0; const dx = table ? 0 : r.pos.x >= im.x - 20 && r.pos.x <= im.x + im.w ? 0 : Math.min(Math.abs(r.pos.x - im.x - im.w), Math.abs(r.pos.x - im.x)); const d = dy + dx * 1.5; if (d < (table ? Math.max(im.h * 0.7, 14) : 140)) pairs.push([d, im, r]); }
    const usedI = new Set(); for (const [, im, r] of pairs.sort((a, b) => a[0] - b[0])) if (!usedI.has(im.id) && !r.imageId) { r.imageId = im.id; usedI.add(im.id); }
  }
}
const scanSlips = (t) => t.replace(/(\d)\s?(?:mi|m1|rnl|mI|mL)\b/g, '$1 ml').replace(/(\d)\s?(?:kq|Kq)\b/g, '$1 kg').replace(/\bRs[,;:]\s?/g, 'Rs. '); // what a scan most often gets wrong; scanned products are always sent for checking
const letters = (s) => (String(s).match(/\p{L}/gu) || []).length;
const nearest = (cols, c) => { let best = -1; let d = 1e9; cols.forEach(([a, b], i) => { const mid = c.x + c.w / 2; const o = Math.min(b, c.x + c.w) - Math.max(a, c.x); const x = o > 0 ? -o : Math.min(Math.abs(mid - (a + b) / 2), Math.abs(c.x - a)); if (x < d) { d = x; best = i; } }); return best; };
function stripSizes(name, sizes, on) { let s = clean(name, 200); if (on && sizes.length) for (const z of [...sizes].reverse()) s = s.slice(0, z.at) + ' ' + s.slice(z.end); return clean(s.replace(/\(\s*\)|\[\s*\]/g, ' ').replace(/\s*[-–|,:/]+\s*$/g, '').replace(/^\s*[-–|,:•*]+\s*/g, '').replace(/^\d{1,4}[.)]\s+/, ''), 140) || clean(name, 140); }
const PRICE_SRC = '(mrp|m\\.r\\.p\\.?|price|rate|offer|sp|only|now|@)?\\s*[:\\-]?\\s*(?:(₹|rs\\.?|inr)\\s*(\\d[\\d,]*(?:\\.\\d{1,2})?)|(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s*\\/[-=])(?:\\s*\\/[-=])?';
function tokens(text) { // the sizes and prices in a line, in order
  const t = clean(text, 600); const out = sizesIn(t).map((s) => ({ k: 'size', v: s.label, at: s.at, end: s.end })); const taken = (a, b) => out.some((x) => a < x.end && b > x.at);
  for (const m of t.matchAll(new RegExp(PRICE_SRC, 'gi'))) if (!taken(m.index + m[0].length - 1, m.index + m[0].length)) out.push({ k: /^m/i.test(m[1] || '') ? 'mrp' : 'price', v: m[3] || m[4], at: m.index, end: m.index + m[0].length });
  for (const m of t.matchAll(/\b(mrp|m\.r\.p\.?|price|rate|sp)\b\s*[:\-]?\s*(\d[\d,]*(?:\.\d{1,2})?)(?![\d\p{L}])/giu)) if (!taken(m.index, m.index + m[0].length)) out.push({ k: /^m/i.test(m[1]) ? 'mrp' : 'price', v: m[2], at: m.index, end: m.index + m[0].length });
  if (out.some((x) => x.k === 'size') && !out.some((x) => x.k !== 'size')) { const m = t.match(/(?:^|\s)(\d{2,6}(?:,\d{3})*(?:\.\d{1,2})?)\s*$/); if (m && !taken(t.length - m[1].length, t.length)) out.push({ k: 'price', v: m[1], at: t.length - m[1].length, end: t.length }); } // "500 ml ........ 240"
  return out.sort((a, b) => a.at - b.at);
}
const leftover = (text) => { let s = clean(text, 600); for (const x of tokens(s).reverse()) s = s.slice(0, x.at) + ' ' + s.slice(x.end); return clean(s.replace(/[.·…_]{2,}/g, ' ').replace(/\b(?:mrp|rs|inr|price|rate)\b\.?:?/gi, ' ').replace(/[₹|/•*:=–-]+(?=\s|$)|(?:^|\s)[₹|/•*:=–-]+/g, ' ')); };
function labelled(text) { // "SKU: AB-12 | Barcode: 890…"
  const t = clean(text, 600); const out = []; let rest = t; const re = /\b(brand|category|sku|sku code|item code|product code|code|barcode|bar code|ean|stock|in stock|available stock|description|packaging|packing)\s*[:#]\s*([^|•]+?)(?=\s{2,}|\s*[|•]|\s+\b(?:brand|category|sku|item code|product code|code|barcode|ean|stock|mrp|price|size|packing)\s*[:#]|$)/gi;
  for (const m of t.matchAll(re)) { out.push({ f: HEAD_OF.get(norm(m[1])) || 'sku', v: clean(m[2], 300) }); rest = rest.replace(m[0], '  '); } out.rest = rest.replace(/[|•]/g, ' '); return out;
}
function guessColumns(rows, sample) { // a sheet without headings: look at what is in each column
  const w = Math.max(...rows.slice(0, 200).map((r) => r.cells.length), sample.cells.length); const map = []; let name = -1; let best = 0;
  for (let i = 0; i < w; i++) { const v = rows.slice(0, 200).map((r) => clean(r.cells[i])).filter(Boolean); const share = (f) => v.filter(f).length / (v.length || 1); if (v.length < 3) { map.push(null); continue; } if (share((x) => barcode(x)) > 0.7) map.push({ f: 'barcode' }); else if (share((x) => sizeKey(x)[0] !== 't') > 0.7) map.push({ f: 'size' }); else { map.push(null); const l = v.reduce((s, x) => s + letters(x), 0) / v.length; if (l > best && share((x) => letters(x) > 2) > 0.8) { best = l; name = i; } } }
  if (name >= 0) map[name] = { f: 'name' }; return map; // prices aren't guessed: a wrong price is worse than a missing one
}

/* ---------- brands ---------- */
function settleBrands(records, known) {
  const list = [...known.entries()].filter(([k]) => k.length > 1).sort((a, b) => b[0].length - a[0].length); // the longest name wins: "Green Valley Gold" before "Green Valley"
  for (const r of records) {
    const n = norm(r.name); if (r.brand) { const k = norm(r.brand); r.brand = known.get(k) || clean(r.brand, 80); } const hit = list.find(([k]) => n === k || n.startsWith(k + ' ')); if (hit && (!r.brand || r.brandFrom === 'guess')) { r.brand = hit[1]; r.brandFrom = 'name'; }
    const b = norm(r.brand); r.short = r.name; if (b && n.startsWith(b + ' ')) { const words = b.split(' ').length; let i = 0; let seen = 0; const s = r.name; while (i < s.length && seen < words) { while (i < s.length && !/[\p{L}\p{N}]/u.test(s[i])) i++; while (i < s.length && /[\p{L}\p{N}]/u.test(s[i])) i++; seen++; } const cut = clean(s.slice(i).replace(/^['’]s\b/, '').replace(/^[\W_]+/, '')); if (norm(s.slice(0, i)) === b && letters(cut) >= 2) r.short = cut; }
  } return records;
}

/* ---------- one product, many sizes ---------- */
const BASE = { table: 96, 'pdf-table': 90, pdf: 78 };
function group(records) {
  const by = new Map(); const list = [];
  for (const r of records) {
    const key = `${norm(r.brand)}|${norm(r.short || r.name)}`; let p = by.get(key); if (!p) { p = { name: r.short || r.name || r.sku || r.barcode, brand: r.brand || '', brandFrom: r.brandFrom || '', category: r.category || '', description: '', packaging: '', image: '', imageId: '', source: r.at, how: r.how, ocr: r.ocr ?? null, notes: new Set(), variants: [] }; by.set(key, p); list.push(p); }
    if (!p.category && r.category) p.category = r.category; if (r.description && r.description.length > p.description.length) p.description = clean(r.description, 2000); if (!p.packaging && r.packaging) p.packaging = clean(r.packaging, 120); if (!p.image && /^https:\/\/[^\s"'<>]+$/.test(r.image || '')) p.image = r.image.slice(0, 500); if (!p.imageId && r.imageId) p.imageId = r.imageId; if (r.ocr != null) p.ocr = Math.min(p.ocr ?? 100, r.ocr); (r.notes || []).forEach((n) => p.notes.add(n));
    const v = { label: clean(r.size, 60), sku: clean(r.sku, 60), barcode: clean(r.barcode, 40).replace(/[\s-]/g, ''), price: money(r.price), mrp: money(r.mrp), stock: count(r.stock) }; for (const f of ['price', 'mrp', 'stock']) if (Number.isNaN(v[f])) { v[f] = null; (v.unread = v.unread || {})[f] = clean(r[f], 40); }
    if (!v.label) { v.label = 'Standard pack'; p.notes.add('nosize'); } const same = p.variants.find((x) => sizeKey(x.label) === sizeKey(v.label)); if (!same) { p.variants.push(v); continue; }
    const clash = ['price', 'mrp', 'sku', 'barcode', 'stock'].some((f) => same[f] && v[f] && same[f] !== v[f]); if (clash) { v.twice = true; p.variants.push(v); } else for (const f of ['price', 'mrp', 'sku', 'barcode', 'stock']) if (same[f] == null || same[f] === '') same[f] = v[f]; // the same line printed twice
  }
  return list.map((p) => { const { notes, ...x } = p; return { ...x, notes: [...notes], confidence: confidence(p) }; });
}
function confidence(p) {
  let c = BASE[p.how] || 78; if (p.ocr != null) c = Math.min(c - 6, Math.round(p.ocr) - 4); if (!p.brand) c -= 20; else if (p.brandFrom === 'guess') c -= 16; if (p.notes.has('nosize')) c -= 10; if (p.notes.has('qty')) c -= 8; if (p.notes.has('unitless')) c -= 8; if (p.notes.has('uneven')) c -= 22; if (p.variants.some((v) => v.twice || v.unread)) c -= 18; if (p.variants.every((v) => v.price == null && v.mrp == null)) c -= 14; if (letters(p.name) < 4 || p.name.length > 110) c -= 20; return Math.max(5, Math.min(99, c));
}

/* Everything together, for callers that have the whole text at hand. */
function read(units, known = {}) { const r = new Reader(known); for (const u of units) if (u.kind === 'rows') r.rows(u); else r.page(u); return { records: r.out, brands: r.brands }; }
const toProducts = (units, known) => { const { records, brands } = read(units, known); return group(settleBrands(records, brands)); };
module.exports = { clean, norm, sizesIn, sizeKey, money, count, barcode, heading, headerOf, headingKind, Reader, read, settleBrands, group, toProducts, tokens, labelled };
