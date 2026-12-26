'use strict';
/* Makes catalogues to test with. Every brand, product and price here is invented. */
const PDFDocument = require('pdfkit'); const X = require('xlsx'); const { createCanvas } = require('@napi-rs/canvas');
const done = (d) => new Promise((r) => { const b = []; d.on('data', (x) => b.push(x)); d.on('end', () => r(Buffer.concat(b))); d.end(); });
const BRANDS = { 'Green Valley': [['Cold Pressed Coconut Oil', 'Edible Oils', [['25 ml', 40, 35], ['50 ml', 75, 65], ['100 ml', 140, 125], ['500 ml', 620, 560], ['1 L', 1180, 1050]]], ['Virgin Olive Oil', 'Edible Oils', [['250 ml', 420, 399], ['500 ml', 790, 745]]], ['Raw Forest Honey', 'Honey', [['250 g', 260, 240], ['500 g', 480, 450]]]],
  'Nature Roots': [['Neem Face Wash', 'Skin Care', [['100 ml', 180, 160], ['200 ml', 320, 290]]], ['Aloe Vera Gel', 'Skin Care', [['150 g', 210, 189]]], ['Cold Pressed Coconut Oil', 'Edible Oils', [['500 ml', 600, 545]]]],
  'Himalaya Harvest': [['Pink Rock Salt', 'Salts', [['1 kg', 120, 99], ['5 kg', 520, 470]]], ['Darjeeling Green Tea', 'Tea', [['100 g', 350, 320], ['250 g', 800, 749]]]] };
const flat = () => Object.entries(BRANDS).flatMap(([b, ps]) => ps.map(([name, category, variants]) => ({ brand: b, name, category, variants })));
const code = (b, n, s) => `${b.split(' ').map((w) => w[0]).join('')}-${n.split(' ').map((w) => w[0]).join('')}-${s.replace(/\s/g, '').toUpperCase()}`;

const HEAD = ['SKU', 'Product Name', 'Pack Size', 'MRP', 'Selling Price', 'Stock Qty']; const XS = [40, 130, 320, 390, 450, 520];
async function tablePdf(list = Object.entries(BRANDS), { perPage = 24 } = {}) { // a heading per brand, a table under it, names that wrap, page numbers
  const d = new PDFDocument({ size: 'A4', margin: 40 }); let y = 0; let n = 0; let page = 1; const foot = () => d.fontSize(8).font('Helvetica').text(`Page ${page}`, 280, 790, { lineBreak: false }); const head = () => { d.fontSize(9).font('Helvetica-Bold'); HEAD.forEach((h, i) => d.text(h, XS[i], y, { lineBreak: false })); y += 18; };
  d.fontSize(20).font('Helvetica-Bold').text('PRODUCT CATALOGUE 2026', 40, 50); d.fontSize(9).font('Helvetica').text('Contact: 9876543210 | www.example.com', 40, 78); y = 110;
  for (const [b, ps] of list) { if (y > 700) { foot(); d.addPage(); page++; y = 50; n = 0; } d.fontSize(15).font('Helvetica-Bold').text(b.toUpperCase(), 40, y, { lineBreak: false }); y += 24; head();
    for (const [name, , vs] of ps) for (const [s, mrp, price] of vs) { if (n >= perPage || y > 750) { foot(); d.addPage(); page++; y = 50; n = 0; head(); } d.fontSize(9).font('Helvetica'); [code(b, name, s), name, s, String(mrp), `Rs. ${price.toFixed(2)}`, String(10 + n)].forEach((t, i) => d.text(t, XS[i], y, { lineBreak: false })); y += 18; n++; } y += 16; }
  foot(); return done(d);
}
const photo = (c) => { const k = createCanvas(160, 160); const g = k.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 160, 160); g.fillStyle = '#fff'; g.beginPath(); g.arc(80, 80, 45, 0, 7); g.fill(); return k.toBuffer('image/png'); };
async function brochurePdf() { // photo cards, two to a row, one brand to a page
  const d = new PDFDocument({ size: 'A4', margin: 40 }); let first = true; const tints = ['#c98b2b', '#2b8bc9', '#8bc92b', '#c92b8b'];
  for (const [b, ps] of Object.entries(BRANDS)) { if (!first) d.addPage(); first = false; d.fontSize(26).font('Helvetica-Bold').text(b, 40, 50, { lineBreak: false });
    ps.forEach(([name, , vs], i) => { const x = i % 2 ? 320 : 40; const y = 110 + Math.floor(i / 2) * 330; d.image(photo(tints[i % 4]), x, y, { width: 130 }); d.fontSize(13).font('Helvetica-Bold').text(name, x, y + 142, { width: 240, lineBreak: false }); d.fontSize(9).font('Helvetica').text('Made in small batches, with nothing added.', x, y + 162, { lineBreak: false }); vs.forEach(([s, mrp, price], j) => d.fontSize(10).text(`${s}   MRP Rs.${mrp}   Rs.${price}`, x, y + 182 + j * 16, { lineBreak: false })); }); }
  return done(d);
}
async function scanPdf(pdf) { // the same pages as pictures: no text inside at all
  const F = require('../../server/catalogue/files'); const L = await F.loadPdfjs(); const doc = await L.getDocument({ data: new Uint8Array(pdf), verbosity: 0, standardFontDataUrl: require('path').join(require('path').dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts/') }).promise; const d = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false });
  for (let i = 1; i <= doc.numPages; i++) { const p = await doc.getPage(i); const vp = p.getViewport({ scale: 2.4 }); const c = createCanvas(vp.width, vp.height); const g = c.getContext('2d'); g.fillStyle = '#fffdf6'; g.fillRect(0, 0, c.width, c.height); await p.render({ canvas: c, canvasContext: g, viewport: vp, background: '#fffdf6' }).promise; d.addPage({ size: 'A4', margin: 0 }); d.image(c.toBuffer('image/jpeg'), 0, 0, { width: 595.28, height: 841.89 }); } await doc.loadingTask.destroy(); return done(d);
}
const book = (rows, type = 'xlsx', name = 'Products') => { const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows), name); return X.write(wb, { type: 'buffer', bookType: type }); };
const longRows = () => [['Brand', 'Category', 'Product Name', 'Size', 'SKU', 'MRP', 'Selling Price', 'Stock'], ...flat().flatMap((p) => p.variants.map(([s, m, r], i) => [p.brand, p.category, p.name, s, code(p.brand, p.name, s), m, r, 12 + i]))];
const wideRows = () => [['Green Valley'], ['Product', '100 ml', '500 ml', '1 L'], ['Sesame Oil', 90, 410, 780], ['Mustard Oil', '', 240, 460], ['Nature Roots'], ['Neem Oil', 120, 540, '-']];
function manyRows(products, sizes = ['100 ml', '250 ml', '500 ml', '1 L']) { const rows = [['Brand', 'Category', 'Product Name', 'Size', 'SKU', 'MRP', 'Price', 'Stock']]; for (let i = 0; i < products; i++) sizes.forEach((s, j) => rows.push([`Brand ${String.fromCharCode(65 + (i % 12))}`, `Category ${i % 9}`, `Test Product ${i + 1}`, s, `T${i + 1}-${j}`, 100 * (j + 1) + 20, 100 * (j + 1), (i + j) % 40])); return rows; }
module.exports = { BRANDS, flat, code, tablePdf, brochurePdf, scanPdf, book, longRows, wideRows, manyRows, photo };
