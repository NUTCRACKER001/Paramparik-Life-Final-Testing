'use strict';
/* Opens an uploaded catalogue safely and hands out its text a little at a time.
 *
 * What a file is, is decided by its contents, not its name. Nothing inside it is run: spreadsheet formulas and macros are ignored (only the saved
 * values are read), PDF scripts are off, links in it are never followed. Compressed files are measured before they are unpacked.
 * The PDF and OCR libraries are loaded only when a file needs them, so the rest of the portal starts as fast as before.
 */
const path = require('path'); const { pathToFileURL } = require('url'); const P = require('./parse');
class FileError extends Error { constructor(m) { super(m); this.file = true; } }
const MB = 1048576; const LIMITS = { bytes: 50 * MB, chunk: 3 * MB, unpacked: 400 * MB, entries: 6000, rows: 60000, columns: 80, pages: 1500, sheets: 60, picture: 420 }; const ROWS_PER_BATCH = 500;

function sniff(buf, name = '') {
  if (!buf || buf.length < 8) throw new FileError('This file is empty.'); const h = buf.subarray(0, 8).toString('hex');
  if (buf.subarray(0, 1024).includes('%PDF-')) return 'pdf'; if (h.startsWith('504b0304')) { zipCheck(buf); return 'xlsx'; } if (h === 'd0cf11e0a1b11ae1') return 'xls'; if (h.startsWith('ffd8ff')) return 'jpg'; if (h.startsWith('89504e47')) return 'png';
  if (/\.(csv|tsv|txt)$/i.test(name)) { const s = buf.subarray(0, 65536); const utf16 = h.startsWith('fffe') || h.startsWith('feff'); let odd = 0; if (!utf16) for (const b of s) if (b === 0 || (b < 32 && ![9, 10, 13].includes(b))) odd++; if (odd > 2) throw new FileError('This doesn’t look like a CSV file. Save it again as CSV and try once more.'); return 'csv'; }
  throw new FileError('This kind of file can’t be read. Upload a PDF, an Excel file (.xlsx or .xls), a CSV file, or a JPG or PNG of a page.');
}
function zipCheck(buf) { // reads the list of contents only: how many files, and how big they say they are
  let i = buf.length - 22; const min = Math.max(0, i - 65536); while (i >= min && buf.readUInt32LE(i) !== 0x06054b50) i--; if (i < min) throw new FileError('This Excel file is damaged. Save it again and try once more.');
  const n = buf.readUInt16LE(i + 10); let p = buf.readUInt32LE(i + 16); let total = 0; let sheet = false; if (n > LIMITS.entries) throw new FileError('This Excel file has too many parts to open safely.');
  for (let k = 0; k < n; k++) { if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new FileError('This Excel file is damaged. Save it again and try once more.'); total += buf.readUInt32LE(p + 24); const len = buf.readUInt16LE(p + 28); const name = buf.subarray(p + 46, p + 46 + len).toString('utf8'); if (/^xl\/workbook\.(xml|bin)$/i.test(name)) sheet = true; p += 46 + len + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32); }
  if (total > LIMITS.unpacked) throw new FileError('This Excel file unpacks to far more than its size. It can’t be opened safely.'); if (!sheet) throw new FileError('This isn’t an Excel workbook. Upload the .xlsx file itself, not a folder or another document.');
}

/* ---------- spreadsheets and CSV ---------- */
function openSheet(buf, kind) {
  const X = require('xlsx'); let wb; const opt = { cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false, sheetRows: LIMITS.rows + 1, dense: true };
  try { if (kind === 'csv') { let t; if (buf[0] === 0xff && buf[1] === 0xfe) t = buf.toString('utf16le'); else { try { t = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { t = new TextDecoder('windows-1252').decode(buf); } } wb = X.read(t.replace(/^\ufeff/, ''), { ...opt, type: 'string', raw: true }); } else wb = X.read(buf, { ...opt, type: 'buffer' }); } catch (e) { throw new FileError(/password|encrypt/i.test(e.message) ? 'This file is protected by a password. Save a copy without one and upload that.' : 'This spreadsheet couldn’t be opened. Open it in Excel, save it again, and try once more.'); }
  const hidden = (n) => { const s = ((wb.Workbook || {}).Sheets || []).find((x) => x.name === n); return s && s.Hidden; }; const names = wb.SheetNames.filter((n) => !hidden(n)).slice(0, LIMITS.sheets); const batches = []; let rowsTotal = 0;
  const cell = (c) => { if (!c || c.v == null || c.t === 'e') return ''; if (c.t === 'n') return c.w && /^0\d+$/.test(c.w) ? c.w : c.w && /[a-z%]/i.test(c.w) && !/e\+/i.test(c.w) && !/general/i.test(c.w) ? c.w : String(Math.round(c.v * 10000) / 10000); return String(c.v).slice(0, 2000); };
  names.forEach((name) => {
    const ws = wb.Sheets[name]; const data = ws['!data'] || []; if (!data.length) return; const pics = kind === 'xlsx' ? sheetPictures(X, buf, wb, name) : new Map(); const rows = [];
    for (const m of ws['!merges'] || []) if (m.e.r > m.s.r && m.e.r - m.s.r < 200 && data[m.s.r]) { const top = data[m.s.r][m.s.c]; if (top) for (let r = m.s.r + 1; r <= m.e.r; r++) { data[r] = data[r] || []; if (!data[r][m.s.c]) data[r][m.s.c] = top; } } // a name merged across its sizes belongs to each of them
    for (let i = 0; i < data.length; i++) { const cells = Array.from({ length: Math.min((data[i] || []).length, LIMITS.columns) }, (_, c) => P.clean(cell(data[i][c]), 2000)); if (cells.some(Boolean)) rows.push({ n: i + 1, cells, ...(pics.has(i) ? { pic: pics.get(i) } : {}) }); }
    rowsTotal += rows.length; if (rowsTotal > LIMITS.rows) throw new FileError(`This file has more than ${LIMITS.rows.toLocaleString('en-IN')} rows. Split it into smaller files.`); for (let i = 0; i < rows.length; i += ROWS_PER_BATCH) batches.push({ kind: 'rows', sheet: name, first: i === 0, rows: rows.slice(i, i + ROWS_PER_BATCH) });
  });
  if (!batches.length) throw new FileError('No rows were found in this file.');
  return { count: batches.length, what: 'rows', total: rowsTotal, async batch(i) { const b = batches[i]; const pictures = []; const rows = b.rows.map(({ pic, ...r }) => { if (!pic) return r; pictures.push({ id: pic.id, data: pic.data }); return { ...r, img: pic.id }; }); return { unit: { ...b, rows }, pictures: await shrinkAll(pictures) }; } };
}
const memo = new WeakMap();
function sheetPictures(X, buf, wb, name) { // pictures placed on a sheet, by the row they start in
  const out = new Map(); try {
    if (!memo.has(wb)) memo.set(wb, X.CFB.read(buf, { type: 'buffer' })); const z = memo.get(wb); const file = (p) => { const f = X.CFB.find(z, '/' + p.replace(/^\//, '')); return f && f.content ? Buffer.from(f.content) : null; }; const text = (p) => { const f = file(p); return f ? f.toString('utf8') : ''; };
    const rels = (p) => Object.fromEntries([...text(p).matchAll(/<Relationship\b[^>]*>/g)].map((m) => [(m[0].match(/\bId="([^"]+)"/) || [])[1], (m[0].match(/\bTarget="([^"]+)"/) || [])[1]])); const join = (base, t) => path.posix.normalize(t.startsWith('/') ? t.slice(1) : path.posix.join(path.posix.dirname(base), t));
    const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, '\''); const tag = [...text('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]).find((t) => unesc((t.match(/\bname="([^"]*)"/) || [])[1] || '') === name); if (!tag) return out;
    const sheet = join('xl/workbook.xml', rels('xl/_rels/workbook.xml.rels')[(tag.match(/r:id="([^"]+)"/) || [])[1]] || ''); const d = Object.values(rels(sheet.replace(/([^/]+)$/, '_rels/$1.rels'))).find((t) => /drawing\d*\.xml$/.test(t || '')); if (!d) return out; const dp = join(sheet, d); const dr = rels(dp.replace(/([^/]+)$/, '_rels/$1.rels'));
    for (const m of text(dp).matchAll(/<xdr:(?:twoCell|oneCell)Anchor\b[\s\S]*?<\/xdr:(?:twoCell|oneCell)Anchor>/g)) { const row = Number((m[0].match(/<xdr:from>[\s\S]*?<xdr:row>(\d+)<\/xdr:row>/) || [])[1]); const id = (m[0].match(/r:embed="([^"]+)"/) || [])[1]; const t = id && dr[id]; if (Number.isInteger(row) && t && !out.has(row) && out.size < 20000) { const p = join(dp, t); if (/\.(png|jpe?g|webp)$/i.test(p)) out.set(row, { id: `${path.posix.basename(p)}@${row}`, data: () => file(p) }); } }
  } catch (e) { /* pictures are a bonus: the products matter more */ } return out;
}

/* ---------- pictures: always redrawn, so whatever else was hidden in the file doesn't come along ---------- */
async function shrink(data) {
  const { loadImage, createCanvas } = require('@napi-rs/canvas'); const im = await loadImage(data); if (!(im.width >= 40 && im.height >= 40) || im.width * im.height > 60e6) return null; const k = Math.min(1, LIMITS.picture / Math.max(im.width, im.height)); const c = createCanvas(Math.round(im.width * k), Math.round(im.height * k)); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); return c.encode('webp', 80);
}
async function shrinkAll(list) { const out = []; for (const p of list) { try { const raw = typeof p.data === 'function' ? p.data() : p.data; const d = raw && raw.length < 20 * MB ? await shrink(raw) : null; if (d) out.push({ id: p.id, data: Buffer.from(d) }); } catch (e) { /* a damaged picture is left out */ } } return out; }

/* ---------- PDF ---------- */
let pdfjs = null; const root = () => path.dirname(require.resolve('pdfjs-dist/package.json'));
async function loadPdfjs() {
  if (pdfjs) return pdfjs; const C = require('@napi-rs/canvas'); for (const k of ['DOMMatrix', 'ImageData', 'Path2D']) if (!globalThis[k] && C[k]) globalThis[k] = C[k];
  pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(root(), 'legacy', 'build', 'pdf.worker.mjs')).href; return pdfjs;
}
async function openPdf(buf) {
  const L = await loadPdfjs(); const dir = (d) => path.join(root(), d) + path.sep; let doc;
  try { doc = await L.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, enableXfa: false, disableFontFace: true, useSystemFonts: false, stopAtErrors: false, verbosity: 0, cMapUrl: dir('cmaps'), cMapPacked: true, standardFontDataUrl: dir('standard_fonts'), wasmUrl: dir('wasm') }).promise; } catch (e) { throw new FileError(e && e.name === 'PasswordException' ? 'This PDF is protected by a password. Save a copy without one and upload that.' : 'This PDF is damaged and couldn’t be opened. Save it again and try once more.'); }
  if (doc.numPages > LIMITS.pages) { await doc.loadingTask.destroy(); throw new FileError(`This PDF has ${doc.numPages.toLocaleString('en-IN')} pages. The most that can be read at once is ${LIMITS.pages.toLocaleString('en-IN')}: split it into smaller files.`); }
  return { count: doc.numPages, what: 'pages', total: doc.numPages, batch: (i) => pdfPage(L, doc, i + 1), close: () => doc.loadingTask.destroy() };
}
async function pdfPage(L, doc, n) {
  const page = await doc.getPage(n); try {
    const vp = page.getViewport({ scale: 1 }); const tc = await page.getTextContent(); const segs = [];
    for (const it of tc.items) { if (!it.str || !it.str.trim()) continue; const m = L.Util.transform(vp.transform, it.transform); const size = Math.hypot(m[2], m[3]) || it.height || 10; if (Math.abs(m[1]) > Math.abs(m[0]) * 0.3) continue; const f = tc.styles[it.fontName] || {}; let name = ''; try { name = (page.commonObjs.has(it.fontName) && page.commonObjs.get(it.fontName).name) || ''; } catch (e) { /* not loaded */ } segs.push({ x: m[4], y: m[5], w: it.width, t: it.str, size, bold: /bold|black|heavy|semibold/i.test(name + (f.fontFamily || '')) }); } // text on its side is decoration
    const text = segs.reduce((s, x) => s + x.t.trim().length, 0); const pics = await placed(L, page, vp); const area = vp.width * vp.height; const covered = Math.max(0, ...pics.map((p) => (p.w * p.h) / area));
    if (text < 25 && (pics.length || text === 0)) { if (!pics.length && !(await hasInk(page))) return { unit: blank(n, vp), pictures: [] }; const k = Math.min(3, 2200 / Math.max(vp.width, vp.height)); const canvas = await draw(page, k); const o = await ocr(await canvas.encode('png')); return { unit: ocrUnit(o, n, k, vp), pictures: [], ocr: true }; }
    const want = pics.filter((p) => p.w >= 34 && p.h >= 34 && p.w * p.h < area * 0.45 && covered < 2).slice(0, 80); let pictures = [];
    if (want.length) { const k = Math.min(3, Math.max(1, 220 / Math.min(...want.map((p) => Math.max(p.w, p.h))))); const canvas = await draw(page, k); const { createCanvas } = require('@napi-rs/canvas'); for (const [i, p] of want.entries()) { p.id = `p${n}-${i}`; const c = createCanvas(Math.max(1, Math.round(p.w * k)), Math.max(1, Math.round(p.h * k))); c.getContext('2d').drawImage(canvas, p.x * k, p.y * k, p.w * k, p.h * k, 0, 0, c.width, c.height); pictures.push({ id: p.id, data: await c.encode('png') }); } pictures = await shrinkAll(pictures); }
    const have = new Set(pictures.map((p) => p.id)); return { unit: { kind: 'page', n, w: vp.width, h: vp.height, lines: toLines(segs), images: want.filter((p) => have.has(p.id)).map(({ id, x, y, w, h }) => ({ id, x, y, w, h })), ocr: null }, pictures };
  } finally { page.cleanup(); }
}
const blank = (n, vp) => ({ kind: 'page', n, w: vp.width, h: vp.height, lines: [], images: [], ocr: null });
async function draw(page, scale) { const { createCanvas } = require('@napi-rs/canvas'); const vp = page.getViewport({ scale }); const c = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height)); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); await page.render({ canvas: c, canvasContext: g, viewport: vp, annotationMode: 0 }).promise; return c; }
async function hasInk(page) { const c = await draw(page, 0.4); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 16) if (d[i] + d[i + 1] + d[i + 2] < 600) n++; return n > 40; }
async function placed(L, page, vp) { // where each picture sits on the page; pictures shared by many pages (logos) are left out
  const ops = await page.getOperatorList(); const O = L.OPS; const T = L.Util.transform; let m = vp.transform; const stack = []; const out = [];
  for (let i = 0; i < ops.fnArray.length; i++) { const f = ops.fnArray[i]; const a = ops.argsArray[i]; if (f === O.save) stack.push(m); else if (f === O.restore) m = stack.pop() || m; else if (f === O.transform) m = T(m, a); else if (f === O.paintFormXObjectBegin) { stack.push(m); if (a && a[0]) m = T(m, a[0]); } else if (f === O.paintFormXObjectEnd) m = stack.pop() || m;
    else if (f === O.paintImageXObject || f === O.paintInlineImageXObject) { const shared = f === O.paintImageXObject && /^g_/.test(String(a[0])); const xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]]; const ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]]; const x = Math.max(0, Math.min(...xs)); const y = Math.max(0, Math.min(...ys)); const w = Math.min(vp.width, Math.max(...xs)) - x; const h = Math.min(vp.height, Math.max(...ys)) - y; if (w > 4 && h > 4 && !(shared && w * h < vp.width * vp.height * 0.45)) out.push({ x, y, w, h }); } }
  return out;
}
function toLines(segs) { // pieces of text → lines → cells (a wide gap starts a new cell)
  const rows = []; for (const s of [...segs].sort((a, b) => a.y - b.y || a.x - b.x)) { const r = rows.find((q) => Math.abs(q.y - s.y) < Math.max(2, Math.min(q.size, s.size) * 0.38)); if (r) { r.segs.push(s); r.size = Math.max(r.size, s.size); } else rows.push({ y: s.y, size: s.size, segs: [s] }); if (rows.length > 60) { /* only nearby rows can match; the sort keeps them last */ } }
  return rows.sort((a, b) => a.y - b.y).map((r) => { const cells = []; for (const s of r.segs.sort((a, b) => a.x - b.x)) { const c = cells[cells.length - 1]; const gap = c ? s.x - (c.x + c.w) : 0; const e = s.size; if (!c || gap > e * 0.95) cells.push({ x: s.x, w: s.w, t: s.t }); else { c.t += (gap > e * 0.16 && !/\s$/.test(c.t) && !/^\s/.test(s.t) ? ' ' : '') + s.t; c.w = Math.max(c.w, s.x + s.w - c.x); } } return { y: +r.y.toFixed(1), size: +r.size.toFixed(1), bold: r.segs.some((s) => s.bold), cells: cells.map((c) => ({ x: +c.x.toFixed(1), w: +c.w.toFixed(1), t: P.clean(c.t, 1000) })).filter((c) => c.t) }; }).filter((l) => l.cells.length);
}

/* ---------- reading text from pictures (on this server; the page is not sent anywhere) ---------- */
let worker = null; let idle = null;
async function ocr(png) {
  clearTimeout(idle); if (!worker) worker = (async () => { const { createWorker } = require('tesseract.js'); return createWorker('eng', 1, { langPath: path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0'), gzip: true, cacheMethod: 'none', logger: () => {}, errorHandler: () => {} }); })().catch((e) => { worker = null; throw e; });
  const w = await worker; await w.setParameters({ tessedit_pageseg_mode: '3', user_defined_dpi: '250' }); const { data } = await w.recognize(png, {}, { blocks: true, text: false }); idle = setTimeout(closeOcr, 20000); if (idle.unref) idle.unref(); return data;
}
async function closeOcr() { const w = worker; worker = null; if (w) { try { await (await w).terminate(); } catch (e) { /* already gone */ } } }
function ocrUnit(data, n, k, vp) {
  const segs = []; const conf = []; for (const b of data.blocks || []) for (const q of b.paragraphs || []) for (const l of q.lines || []) { const words = (l.words || []).filter((w) => w.text.trim() && w.confidence > 25); if (!words.length) continue; const hs = words.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b); const h = (hs[Math.floor(hs.length * 0.7)] || 20) / k; const y = l.bbox.y1 / k; for (const w of words) { conf.push(w.confidence); segs.push({ x: w.bbox.x0 / k, y, w: (w.bbox.x1 - w.bbox.x0) / k, t: w.text.replace(/^[|\[\]{}]+$/, ''), size: h * 1.05, bold: false }); } }
  return { kind: 'page', n, w: vp.width, h: vp.height, lines: toLines(segs.filter((s) => s.t)), images: [], ocr: conf.length ? Math.round(conf.reduce((a, b) => a + b, 0) / conf.length) : 0 };
}
async function openPicture(buf) { const { loadImage, createCanvas } = require('@napi-rs/canvas'); let im; try { im = await loadImage(buf); } catch (e) { throw new FileError('This picture couldn’t be opened.'); } if (im.width * im.height > 60e6) throw new FileError('This picture is too large. Make it smaller and try again.'); const k = Math.min(2.5, 2400 / Math.max(im.width, im.height)); const c = createCanvas(Math.round(im.width * k), Math.round(im.height * k)); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); const png = await c.encode('png'); return { count: 1, what: 'pages', total: 1, async batch() { const s = Math.max(c.width, c.height) / 842; return { unit: ocrUnit(await ocr(png), 1, s, { width: c.width / s, height: c.height / s }), pictures: [], ocr: true }; } }; }

async function open(buf, name) { const kind = sniff(buf, name); const f = kind === 'pdf' ? await openPdf(buf) : ['jpg', 'png'].includes(kind) ? await openPicture(buf) : openSheet(buf, kind); return { kind, ...f }; }
module.exports = { FileError, LIMITS, sniff, open, closeOcr, shrink, loadPdfjs };
