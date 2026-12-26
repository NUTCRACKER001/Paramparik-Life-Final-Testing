'use strict';
/* Order sheet PDF (A4), built from the database record of one order. Green / white / subtle gold, Inter font (bundled, OFL). */
const path = require('path');
// pdfkit is loaded on first use, so a problem with it can only break PDF downloads, never the whole admin.
let PDFDocument;
const L = require('./lib');
const SETTINGS = require('./settings');

const FONT = path.join(__dirname, 'fonts');
const LOGO = path.join(__dirname, '..', 'public', 'assets', 'brand', 'logo.png');
const C = { green: '#075B2B', deep: '#033A1A', mid: '#0E7A38', soft: '#EEF6EF', line: '#D8E6DA', gold: '#C9A13B', goldSoft: '#FBF4DF', text: '#16231A', muted: '#5F7064', red: '#B3261E', redSoft: '#FCECEA', amber: '#8A5A00', amberSoft: '#FFF4D6' };
const PAGE = { w: 595.28, h: 841.89, m: 40 };
const BOTTOM = PAGE.h - 64; // keep clear of the footer

const nameOf = (st) => (st && st.business_name) || SETTINGS.DEFAULTS.business_name;
const fileName = (o, st) => `${nameOf(st).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Shop'}-Order-${String(o.number).replace(/[^A-Za-z0-9-]/g, '')}.pdf`;

// logo: a Buffer (the uploaded logo) or nothing, for the built-in one
function orderPdf(d, st, logo) {
  const o = d.order; const wa = L.businessWhatsApp(st);
  PDFDocument = PDFDocument || require('pdfkit');
  const doc = new PDFDocument({ size: 'A4', margins: { top: PAGE.m, bottom: 20, left: PAGE.m, right: PAGE.m }, bufferPages: true,
    info: { Title: `${nameOf(st)} — Order ${o.number}`, Author: nameOf(st), Subject: 'Order sheet' } });
  doc.registerFont('R', path.join(FONT, 'Inter-Regular.woff'));
  doc.registerFont('S', path.join(FONT, 'Inter-SemiBold.woff'));
  doc.registerFont('B', path.join(FONT, 'Inter-Bold.woff'));
  const W = PAGE.w - PAGE.m * 2; const X = PAGE.m;
  let y = PAGE.m;
  const ensure = (h, onNew) => { if (y + h > BOTTOM) { doc.addPage(); y = PAGE.m; if (onNew) onNew(); } };
  const txt = (s, x, yy, o2 = {}) => doc.text(String(s == null ? '' : s), x, yy, { lineBreak: true, ...o2 });
  const heading = (t, need = 30) => { ensure(26 + need); doc.font('B').fontSize(11).fillColor(C.green).text(t.toUpperCase(), X, y, { characterSpacing: 0.8 }); y += 16; doc.moveTo(X, y).lineTo(X + 36, y).lineWidth(2).strokeColor(C.gold).stroke(); y += 10; };

  /* ---- header ---- */
  doc.rect(0, 0, PAGE.w, 6).fill(C.green); doc.rect(0, 6, PAGE.w, 2).fill(C.gold);
  y = 28;
  try { doc.image(logo || (nameOf(st) === SETTINGS.BRAND.name ? LOGO : ''), X, y, { height: 46 }); } catch (e) { doc.font('B').fontSize(18).fillColor(C.green).text(nameOf(st), X, y + 10, { width: W * 0.55 }); }
  doc.font('B').fontSize(20).fillColor(C.deep).text('ORDER SHEET', X, y + 2, { width: W, align: 'right' });
  doc.font('S').fontSize(11).fillColor(C.green).text(`#${o.number}`, X, y + 28, { width: W, align: 'right' });
  doc.font('R').fontSize(9).fillColor(C.muted).text(`Placed ${L.fmtIST(o.created_at)} (IST)`, X, y + 44, { width: W, align: 'right' });
  y += 70;
  // status strip
  const chips = [['Order status', L.STATUS_LABEL[o.status] || o.status], ['Payment', L.PAY_LABEL[o.payment_status] || o.payment_status],
    ['Prepared', `${d.prep.prepared} of ${d.prep.total} items`], ['Units', String(d.prep.units)]];
  const cw = W / chips.length;
  doc.roundedRect(X, y, W, 40, 8).fill(C.soft);
  chips.forEach(([k, v], i) => {
    const cx = X + i * cw + 12;
    doc.font('R').fontSize(7.5).fillColor(C.muted).text(k.toUpperCase(), cx, y + 8, { width: cw - 20, characterSpacing: 0.6 });
    const col = k === 'Payment' ? (o.payment_status === 'paid' ? C.green : ['failed', 'cancelled'].includes(o.payment_status) ? C.red : C.amber) : k === 'Order status' && o.status === 'cancelled' ? C.red : C.deep;
    doc.font('B').fontSize(10.5).fillColor(col).text(v, cx, y + 20, { width: cw - 20, lineBreak: false, ellipsis: true });
    if (i) doc.moveTo(X + i * cw, y + 8).lineTo(X + i * cw, y + 32).lineWidth(0.6).strokeColor(C.line).stroke();
  });
  y += 56;

  /* ---- customer + delivery ---- */
  const half = (W - 14) / 2;
  const addr1 = [o.flat, o.address].filter(Boolean).join(', '); const addr2 = [o.area, o.city].filter(Boolean).join(', '); const addr3 = [o.state, o.pin].filter(Boolean).join(' – ');
  const boxBody = (lines, w) => lines.reduce((h, [f, s, t]) => h + doc.font(f).fontSize(s).heightOfString(t || '—', { width: w - 24 }) + 3, 0);
  const custLines = [['B', 11, o.name], ['R', 9.5, `Phone: ${L.fmtPhone(o.phone)}`], ['R', 9.5, `WhatsApp: ${L.fmtPhone(o.phone)}`], ['R', 9.5, `Customer since: ${d.history.n} order${d.history.n === 1 ? '' : 's'}`]];
  const delLines = o.pickup ? [['S', 9.5, 'Store pickup'], ['R', 9.5, 'The customer collects this order from the store.']]
    : [['S', 9.5, addr1], ['R', 9.5, addr2], ['R', 9.5, addr3], ['R', 9.5, `City: ${o.city || '—'}   PIN: ${o.pin || '—'}`]];
  const bh = Math.max(boxBody(custLines, half), boxBody(delLines, half)) + 36;
  ensure(bh);
  [[X, 'Customer', custLines], [X + half + 14, o.pickup ? 'Pickup' : 'Deliver to', delLines]].forEach(([bx, t, lines]) => {
    doc.roundedRect(bx, y, half, bh, 8).lineWidth(0.8).strokeColor(C.line).stroke();
    doc.font('B').fontSize(8).fillColor(C.gold).text(t.toUpperCase(), bx + 12, y + 10, { characterSpacing: 0.8 });
    let yy = y + 24;
    lines.forEach(([f, s, tt]) => { doc.font(f).fontSize(s).fillColor(f === 'R' ? C.text : C.deep); txt(tt || '—', bx + 12, yy, { width: half - 24 }); yy = doc.y + 3; });
  });
  y += bh + 18;

  /* ---- items table ---- */
  heading('Products ordered', 22 + 30);
  const cols = [{ k: '#', w: 22, a: 'left' }, { k: 'Product', w: W - 22 - 44 - 76 - 86, a: 'left' }, { k: 'Qty', w: 44, a: 'center' }, { k: 'Unit price', w: 76, a: 'right' }, { k: 'Amount', w: 86, a: 'right' }];
  const head = () => {
    doc.rect(X, y, W, 22).fill(C.green);
    let cx = X; cols.forEach((c) => { doc.font('S').fontSize(8.5).fillColor('#fff').text(c.k, cx + 6, y + 7, { width: c.w - 12, align: c.a }); cx += c.w; });
    y += 22;
  };
  head();
  d.items.forEach((it, i) => {
    const pw = cols[1].w - 12;
    const hName = doc.font('S').fontSize(9.5).heightOfString(it.display_name, { width: pw });
    const sub = `${it.variant_label}  ·  SKU ${it.sku}`;
    const hSub = doc.font('R').fontSize(7.5).heightOfString(sub, { width: pw });
    const rh = Math.max(26, hName + hSub + 12);
    ensure(rh, head);
    if (i % 2) doc.rect(X, y, W, rh).fill('#F7FBF7');
    let cx = X;
    doc.font('R').fontSize(9).fillColor(C.muted).text(String(i + 1), cx + 6, y + 7, { width: cols[0].w - 8 }); cx += cols[0].w;
    doc.font('S').fontSize(9.5).fillColor(C.text).text(it.display_name, cx + 6, y + 6, { width: pw });
    doc.font('R').fontSize(7.5).fillColor(C.muted).text(sub, cx + 6, y + 6 + hName + 1, { width: pw }); cx += cols[1].w;
    doc.font('B').fontSize(10).fillColor(C.deep).text(String(it.qty), cx + 6, y + 7, { width: cols[2].w - 12, align: 'center' }); cx += cols[2].w;
    doc.font('R').fontSize(9).fillColor(C.text).text(L.inr(it.unit_price), cx + 6, y + 7, { width: cols[3].w - 12, align: 'right' }); cx += cols[3].w;
    doc.font('S').fontSize(9.5).fillColor(C.text).text(L.inr(it.line), cx + 6, y + 7, { width: cols[4].w - 12, align: 'right' });
    y += rh; doc.moveTo(X, y).lineTo(X + W, y).lineWidth(0.5).strokeColor(C.line).stroke();
  });
  y += 10;

  /* ---- totals ---- */
  const tw = 230; const tx = X + W - tw;
  const rows = [['Subtotal', L.inr(o.subtotal)]];
  rows.push([`Discount${o.coupon_code ? ` (${o.coupon_code})` : ''}`, o.discount ? '− ' + L.inr(o.discount) : L.inr(0)]);
  rows.push(['Delivery charges', o.delivery == null ? 'To be confirmed' : o.delivery === 0 ? 'Free' : L.inr(o.delivery)]);
  ensure(rows.length * 18 + 44);
  rows.forEach(([k, v]) => { doc.font('R').fontSize(9.5).fillColor(C.muted).text(k, tx, y, { width: tw / 2 }); doc.font('S').fillColor(C.text).text(v, tx + tw / 2, y, { width: tw / 2, align: 'right' }); y += 18; });
  doc.roundedRect(tx - 8, y + 2, tw + 8, 32, 6).fill(C.goldSoft); doc.rect(tx - 8, y + 2, 3, 32).fill(C.gold);
  doc.font('B').fontSize(11).fillColor(C.deep).text('Final amount', tx + 4, y + 12, { width: tw / 2 });
  doc.font('B').fontSize(13).fillColor(C.deep).text(L.inr(o.total), tx + tw / 2, y + 10, { width: tw / 2 - 6, align: 'right' });
  y += 40;
  if (st.tax_enabled === '1' && Number(st.tax_rate) > 0) { const rate = Number(st.tax_rate); doc.font('R').fontSize(8).fillColor(C.muted).text(`Product prices include ${st.tax_label} ${rate}%: ${L.inr(L.money((o.subtotal * rate) / (100 + rate)))}`, tx - 8, y, { width: tw + 8, align: 'right' }); y += 14; }
  if (!o.delivery_known) { doc.font('R').fontSize(8).fillColor(C.muted).text('Final amount excludes delivery, which is confirmed with the customer.', tx - 8, y, { width: tw + 8, align: 'right' }); y += 14; }
  y += 12;

  /* ---- payment + order info ---- */
  heading('Payment & order');
  const payRows = [
    ['Payment method', o.payment_status === 'paid' && o.paid_via ? L.PAID_VIA[o.paid_via] : (L.CHECKOUT_METHOD[o.payment_method] || o.payment_method)],
    ['Payment status', L.PAY_LABEL[o.payment_status] || o.payment_status],
    ['Transaction ID', o.payment_ref || '—'],
    ['Payment date', o.paid_at ? L.fmtIST(o.paid_at) : '—'],
    ...(o.payment_failure ? [['Failure reason', o.payment_failure]] : []),
    ['Order status', L.STATUS_LABEL[o.status] || o.status],
    ['Fulfilment', `${d.prep.prepared} of ${d.prep.total} items prepared${d.prep.done ? ' — ready to pack' : ''}`],
    ...(o.courier || o.tracking_id ? [['Courier / tracking', [o.courier, o.tracking_id].filter(Boolean).join(' · ')]] : [])
  ];
  payRows.forEach(([k, v]) => {
    const h = doc.font('R').fontSize(9.5).heightOfString(v, { width: W - 140 }); ensure(h + 6);
    doc.font('R').fontSize(9).fillColor(C.muted).text(k, X, y, { width: 130 });
    doc.font('S').fontSize(9.5).fillColor(k === 'Payment status' && o.payment_status !== 'paid' ? C.amber : C.text).text(v, X + 140, y, { width: W - 140 }); y = Math.max(y + 16, doc.y + 4);
  });
  y += 10;

  /* ---- preparation checklist ---- */
  heading('Preparation checklist', 34);
  d.items.forEach((it) => {
    const label = `${it.qty} × ${it.display_name} (${it.variant_label})`;
    const inv = it.inventory || {};
    const note = it.prepared_at ? `Prepared${it.prepared_by ? ' by ' + it.prepared_by : ''} · ${L.fmtIST(it.prepared_at)}`
      : inv.state === 'short' ? `Short by ${inv.short} — restock before packing` : inv.state === 'low' ? `Stock after this order: ${inv.after} — restock soon` : inv.state === 'ok' ? `On hand: ${inv.available}` : (inv.label || '');
    const h = doc.font('S').fontSize(9.5).heightOfString(label, { width: W - 30 }) + 14;
    ensure(h + 4);
    doc.roundedRect(X, y + 1, 12, 12, 2.5).lineWidth(1.2).strokeColor(it.prepared_at ? C.green : C.muted).stroke();
    if (it.prepared_at) { doc.roundedRect(X, y + 1, 12, 12, 2.5).fill(C.green); doc.moveTo(X + 3, y + 7.5).lineTo(X + 5.4, y + 10).lineTo(X + 9.4, y + 4.4).lineWidth(1.6).strokeColor('#fff').stroke(); }
    doc.font('S').fontSize(9.5).fillColor(C.text).text(label, X + 22, y, { width: W - 30 });
    doc.font('R').fontSize(8).fillColor(inv.state === 'short' ? C.red : inv.state === 'low' ? C.amber : C.muted).text(note, X + 22, doc.y + 1, { width: W - 30 });
    y = doc.y + 8;
  });
  y += 6;

  /* ---- notes ---- */
  if (o.instructions || o.admin_note) {
    const first = o.instructions || o.admin_note;
    heading('Notes', doc.font('R').fontSize(9.5).heightOfString(first, { width: W - 24 }) + 30);
    if (o.instructions) { const h = doc.font('R').fontSize(9.5).heightOfString(o.instructions, { width: W - 24 }) + 30; ensure(h); doc.roundedRect(X, y, W, h, 6).fill(C.amberSoft); doc.font('S').fontSize(8).fillColor(C.amber).text('CUSTOMER / DELIVERY INSTRUCTIONS', X + 12, y + 8); doc.font('R').fontSize(9.5).fillColor(C.text).text(o.instructions, X + 12, y + 20, { width: W - 24 }); y += h + 8; }
    if (o.admin_note) { const h = doc.font('R').fontSize(9.5).heightOfString(o.admin_note, { width: W - 24 }) + 30; ensure(h); doc.roundedRect(X, y, W, h, 6).fill(C.soft); doc.font('S').fontSize(8).fillColor(C.green).text('INTERNAL NOTE (NOT SHOWN TO CUSTOMER)', X + 12, y + 8); doc.font('R').fontSize(9.5).fillColor(C.text).text(o.admin_note, X + 12, y + 20, { width: W - 24 }); y += h + 8; }
  }

  if (st.bill_note) { const h = doc.font('R').fontSize(8.5).heightOfString(st.bill_note, { width: W }); ensure(h + 14); doc.fillColor(C.muted).text(st.bill_note, X, y, { width: W }); y += h + 10; }

  /* ---- footer on every page ---- */
  const contact = [st.tax_enabled === '1' && st.tax_number && `${st.tax_label === 'GST' ? 'GSTIN' : st.tax_label} ${st.tax_number}`, st.contact_phone && `Phone ${st.contact_phone}`, wa.number && `WhatsApp +${wa.number}`, st.contact_email, st.contact_address].filter(Boolean).join('   ·   ');
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i); doc.page.margins.bottom = 0; // footer sits in the bottom margin; don't let it spill onto a new page
    const fy = PAGE.h - 46;
    doc.moveTo(X, fy).lineTo(X + W, fy).lineWidth(0.6).strokeColor(C.gold).stroke();
    doc.font('S').fontSize(8).fillColor(C.green).text([st.legal_name || nameOf(st), st.brand_tagline].filter(Boolean).join(' — '), X, fy + 8, { width: W * 0.6, lineBreak: false });
    doc.font('R').fontSize(8).fillColor(C.muted).text(`Order ${o.number}  ·  Page ${i - range.start + 1} of ${range.count}`, X + W * 0.6, fy + 8, { width: W * 0.4, align: 'right', lineBreak: false });
    if (contact) doc.font('R').fontSize(7.5).fillColor(C.muted).text(contact, X, fy + 20, { width: W, lineBreak: false, ellipsis: true });
    doc.font('R').fontSize(7).fillColor('#9AA79D').text(`Generated ${L.fmtIST(Date.now())} IST · Confidential — contains customer details`, X, fy + (contact ? 31 : 20), { width: W, lineBreak: false });
  }
  doc.end();
  return doc;
}

module.exports = { orderPdf, fileName };
