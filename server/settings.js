'use strict';
/* Every business setting, in one list. The Settings screens, their checks, who may change them, what the shop is allowed to
 * read and what the order sheet uses all come from here. To add a setting, add a line.
 *
 * col    kept in the shop's own store_settings table (so the shop's current code uses it straight away)
 * shop   kept in portal.settings and also read by the shop (backend/business.py): never put anything private in these
 * neither: kept in portal.settings, used only by this portal
 * now    a switch that saves the moment it is pressed, without a Save button
 * Passwords and keys are never settings: they stay in the host's environment variables (server/config.js).
 */
const BRAND = require('../brand.json');
const wa = (v) => { const d = String(v); return /^[1-9]\d{9,14}$/.test(d) && (!d.startsWith('91') || /^91[6-9]\d{9}$/.test(d)); };
const R = {
  wa: (v) => (wa(v) ? '' : 'Use digits only with country code, like 919876543210.'),
  email: (v) => (/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(v) ? '' : 'Enter a valid email.'),
  link: (v) => (/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])[^\s"'<>]+$/.test(v) ? '' : 'Start the link with https://'),
  upi: (v) => (/^[\w.\-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(v) ? '' : 'That doesn’t look like a UPI ID (name@bank).'),
  money: (max) => (v) => (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) <= max ? '' : `Enter an amount in ₹, up to ${max.toLocaleString('en-IN')}.`),
  whole: (a, b) => (v) => (/^\d{1,6}$/.test(v) && Number(v) >= a && Number(v) <= b ? '' : `Enter a whole number from ${a} to ${b}.`),
  color: (v) => (/^#[0-9a-fA-F]{6}$/.test(v) ? '' : 'Pick a colour like #168A38.'),
  date: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? '' : 'Choose a date.'),
  gst: (v) => (/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v) ? '' : 'A GSTIN has 15 characters, like 27ABCDE1234F1Z5.'),
  rate: (v) => (/^\d{1,2}(\.\d{1,2})?$/.test(v) && Number(v) <= 50 ? '' : 'Enter a percentage from 0 to 50.'),
  mcc: (v) => (/^\d{4}$/.test(v) ? '' : 'The merchant code has 4 digits.')
};
// k: key · l: label · t: type (text, area, bool, number, money, color, date, email, link, image) · h: hint · d: default · need: can't be empty
const SECTIONS = [
  { id: 'business', title: 'Business profile', perm: 'settings.edit', about: 'The name and contact details customers and staff see.', fields: [
    { k: 'business_name', l: 'Business name', d: BRAND.name, need: 1, max: 60, shop: 1 }, { k: 'legal_name', l: 'Registered name', h: 'Printed on order sheets if it differs from the business name.', max: 100 },
    { k: 'contact_phone', l: 'Phone', col: 'contact_phone', max: 30 }, { k: 'contact_email', l: 'Email', t: 'email', col: 'contact_email', rule: R.email, max: 120 }, { k: 'contact_address', l: 'Address', t: 'area', col: 'store_address', max: 300 },
    { k: 'contact_hours', l: 'Opening hours', col: 'store_hours', max: 120, h: 'For example: Mon–Sat, 9 am – 7 pm' },
    { k: 'social_instagram', l: 'Instagram link', t: 'link', col: 'social_instagram', rule: R.link }, { k: 'social_facebook', l: 'Facebook link', t: 'link', col: 'social_facebook', rule: R.link }, { k: 'social_youtube', l: 'YouTube link', t: 'link', col: 'social_youtube', rule: R.link }] },
  { id: 'branding', title: 'Branding', perm: 'settings.edit', about: 'Logo and colours for the shop, this portal and order sheets. Leave the logo empty to use the built-in one.', fields: [
    { k: 'brand_logo', l: 'Logo', t: 'image', shop: 1, rule: R.link, max: 500 }, { k: 'brand_tagline', l: 'Tagline', d: BRAND.tagline, max: 80, shop: 1 }, { k: 'brand_color', l: 'Main colour', t: 'color', d: BRAND.color, need: 1, rule: R.color, shop: 1, h: 'Buttons and links. White text must be readable on it.' }, { k: 'brand_accent', l: 'Accent colour', t: 'color', d: BRAND.accent, need: 1, rule: R.color, shop: 1 },
    { k: 'name_prefix', l: 'Leave this out of product names', d: BRAND.namePrefix, max: 60, h: 'Products are stored as “Brand Product”. This part is left out in lists.' }] },
  { id: 'signin', title: 'Sign-in page', perm: 'settings.edit', about: 'What everyone sees when they open this portal, before they sign in.', fields: [
    { k: 'login_intro', l: 'Login Introduction Animation', t: 'bool', d: '1', now: 1, h: 'Show the traditional Paramparik Life oil-making animation on the login screen.' }] },
  { id: 'stores', title: 'Stores and branches', perm: 'branches.manage', about: 'Your branches, what each one has in stock, and how orders are sent to them.', panel: 'stores', fields: [] },
  { id: 'orders', title: 'Order management', perm: 'settings.edit', about: 'When and how customers can order.', fields: [
    { k: 'accepting_orders', l: 'Take new orders', t: 'bool', d: '1', shop: 1, h: 'Switch off for a holiday or stock-taking. Customers can still look around.' }, { k: 'pause_message', l: 'Message while orders are off', t: 'area', d: 'We’re not taking orders right now. Please check back soon.', need: 1, max: 200, shop: 1 },
    { k: 'min_order', l: 'Smallest order (₹)', t: 'money', shop: 1, rule: R.money(100000), h: 'Before delivery. Leave empty for no minimum.' }, { k: 'pickup_enabled', l: 'Allow store pickup', t: 'bool', d: '1', col: 'pickup_enabled' }, { k: 'pickup_note', l: 'Pickup note', t: 'area', col: 'pickup_note', max: 300 },
    { k: 'require_gps_pin', l: 'Ask for an exact map pin on delivery orders', t: 'bool', col: 'require_gps_pin', h: 'Needed for sending orders to the nearest branch when you have more than one.' }, { k: 'order_note', l: 'Closing line on order messages', d: 'Please prepare the above order.', max: 160 }] },
  { id: 'inventory', title: 'Inventory', perm: 'settings.edit', about: 'Stock warnings. Stock numbers are changed in Products & stock.', fields: [
    { k: 'low_stock_threshold', l: 'Low-stock warning at', t: 'number', d: '5', need: 1, rule: R.whole(0, 9999), h: 'Sizes with this many or fewer left show as “Needs restocking”.' }, { k: 'loyal_orders', l: 'Loyal customer after', t: 'number', d: '3', need: 1, rule: R.whole(1, 99), h: 'Number of orders.' }] },
  { id: 'payments', title: 'Payment settings', perm: 'settings.payments', about: 'Where customers pay. Payments are confirmed by a person who checks the bank or UPI statement.', fields: [
    { k: 'upi_vpa', l: 'UPI ID', col: 'upi_vpa', rule: R.upi, h: 'Money goes straight here. Send ₹1 to check it after changing it.', confirm: 1 }, { k: 'upi_payee', l: 'Name shown on payment', col: 'upi_payee_name', d: BRAND.name, need: 1, max: 80 }, { k: 'upi_merchant_code', l: 'Merchant code', col: 'upi_merchant_code', rule: R.mcc, h: 'Only if your bank gave you one.' },
    { k: 'pay_upi_enabled', l: 'Offer UPI at checkout', t: 'bool', d: '1', shop: 1 }, { k: 'pay_later_enabled', l: 'Offer “pay later” at checkout', t: 'bool', d: '1', shop: 1 }, { k: 'payment_note', l: 'Payment instructions for customers', t: 'area', max: 300, shop: 1 }] },
  { id: 'email', title: 'Email and SMTP', perm: 'settings.integrations', about: 'What emails say. The mail server and its password are set on the hosting account, not here.', panel: 'email', fields: [{ k: 'mail_signature', l: 'Signature on emails', t: 'area', max: 200 }] },
  { id: 'whatsapp', title: 'WhatsApp', perm: 'settings.integrations', about: 'Numbers used by the WhatsApp buttons. Messages open ready to send; a person presses Send.', fields: [
    { k: 'whatsapp_number', l: 'Shop number (customers)', col: 'whatsapp_number', rule: R.wa, phone: 1, h: 'Digits only, with country code: 919876543210. Customers’ orders open a chat with this number.' }, { k: 'business_whatsapp_number', l: 'Number for order sheets', col: 'business_whatsapp_number', rule: R.wa, phone: 1, h: 'Where “Send Order to WhatsApp” opens. Leave empty to use the shop number.' }] },
  { id: 'notifications', title: 'Notifications and pop-up', perm: 'settings.integrations', about: 'Emails to the business, and an announcement customers see in the shop.', fields: [
    { k: 'notify_email', l: 'Send business emails to', t: 'email', rule: R.email, max: 120 }, { k: 'notify_new_order', l: 'Email about each new order', t: 'bool' }, { k: 'notify_held_order', l: 'Email when no branch can fill an order', t: 'bool', d: '1' },
    { k: 'popup_enabled', l: 'Show a pop-up in the shop', t: 'bool', shop: 1 }, { k: 'popup_title', l: 'Pop-up title', max: 60, shop: 1 }, { k: 'popup_text', l: 'Pop-up text', t: 'area', max: 300, shop: 1 }, { k: 'popup_link', l: 'Pop-up link', t: 'link', rule: R.link, shop: 1, max: 300 }, { k: 'popup_from', l: 'From', t: 'date', rule: R.date, shop: 1 }, { k: 'popup_until', l: 'Until (last day)', t: 'date', rule: R.date, shop: 1 }] },
  { id: 'delivery', title: 'Delivery', perm: 'settings.edit', about: 'What customers pay for delivery.', fields: [
    { k: 'delivery_charge', l: 'Delivery charge (₹)', t: 'money', col: 'delivery_charge', rule: R.money(10000), h: 'Leave empty to agree it on WhatsApp.' }, { k: 'delivery_free_above', l: 'Free delivery from (₹)', t: 'money', col: 'free_delivery_above', rule: R.money(100000), h: 'Leave empty for no free delivery.' }, { k: 'delivery_note', l: 'Delivery note', t: 'area', col: 'delivery_note', max: 300 },
    { k: 'delivery_otp', l: 'Ask for the customer’s code at the door', t: 'bool', h: 'Every order gets a 4-digit code. The shop sends it to the customer on WhatsApp, and the delivery person must enter it to finish.' }, { k: 'delivery_photo', l: 'Ask for a photo at the door', t: 'bool' }, { k: 'delivery_late_min', l: 'Warn when a trip takes longer than (minutes)', t: 'number', d: '90', need: 1, rule: R.whole(10, 1440) }] },
  { id: 'tax', title: 'Tax and billing', perm: 'settings.payments', about: 'Shown on order sheets. Prices always include tax. The currency is the Indian rupee, because UPI only works in rupees. Ask your accountant what applies.', fields: [
    { k: 'tax_enabled', l: 'Show tax on order sheets', t: 'bool' }, { k: 'tax_label', l: 'Tax name', d: 'GST', need: 1, max: 12 }, { k: 'tax_rate', l: 'Rate (%)', t: 'number', rule: R.rate, h: 'One rate for everything. If your products have different rates, leave this off and bill from your accounting software.' }, { k: 'tax_number', l: 'GSTIN', rule: R.gst, upper: 1 }, { k: 'bill_note', l: 'Note at the end of order sheets', t: 'area', max: 200 }] },
  { id: 'security', title: 'Security', perm: 'admins.manage', about: 'Who is signed in, and the rules that protect accounts.', panel: 'security', fields: [] },
  { id: 'backup', title: 'Backup and recovery', perm: 'system.view', edit: 'ownership.manage', about: 'When the last good backup was made and tested.', panel: 'backup', fields: [{ k: 'backup_max_hours', l: 'Warn if the newest backup is older than (hours)', t: 'number', d: '48', need: 1, rule: R.whole(1, 720) }] },
  { id: 'developer', title: 'Developer maintenance', perm: 'system.view', about: 'System health, and access for a developer. Access is off unless the owner switches it on, and always ends by itself.', panel: 'developer', fields: [] },
  { id: 'handover', title: 'Ownership and handover', perm: 'ownership.manage', about: 'Track what has been moved to the new owner’s own accounts.', panel: 'handover', fields: [] }
];
const FIELDS = SECTIONS.flatMap((s) => s.fields.map((f) => ({ ...f, section: s.id })));
const BY_KEY = Object.fromEntries(FIELDS.map((f) => [f.k, f]));
const DEFAULTS = Object.fromEntries(FIELDS.map((f) => [f.k, f.d || '']));

// Cleans one value and says what is wrong with it. Returns { value } or { error }.
function parse(f, raw) {
  if (f.t === 'bool') return { value: raw === true || raw === 1 || /^(1|true|on|yes)$/i.test(String(raw)) ? '1' : '' };
  let v = String(raw == null ? '' : raw).replace(f.t === 'area' ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ').trim(); if (f.t !== 'area') v = v.replace(/\s+/g, ' ');
  if (f.phone) v = v.replace(/[\s+\-()]/g, ''); if (f.upper) v = v.toUpperCase().replace(/\s/g, '');
  if (v.length > (f.max || 300)) return { error: `Keep this under ${f.max || 300} characters.` };
  if (!v) return f.need ? { error: 'This can’t be empty.' } : { value: '' };
  const m = f.rule ? f.rule(v) : ''; return m ? { error: m } : { value: v };
}
// Checks that involve more than one field.
function checkTogether(st) {
  const e = {};
  if (st.pay_upi_enabled !== '1' && st.pay_later_enabled !== '1') e.pay_later_enabled = 'Keep at least one way to pay switched on.';
  if (st.popup_enabled === '1' && !st.popup_title && !st.popup_text) e.popup_title = 'Add a title or some text for the pop-up.';
  if (st.popup_from && st.popup_until && st.popup_until < st.popup_from) e.popup_until = 'This is before the start date.';
  if (st.tax_enabled === '1' && !st.tax_rate) e.tax_rate = 'Enter the rate, or switch tax off.';
  if (st.notify_new_order === '1' && !st.notify_email) e.notify_email = 'Enter the address to send to.';
  return e;
}
const shortName = (name, prefix) => { const s = String(name || ''); const p = String(prefix || '').trim(); return p && s.toLowerCase().startsWith(p.toLowerCase() + ' ') ? s.slice(p.length + 1) : s; };
module.exports = { SECTIONS, FIELDS, BY_KEY, DEFAULTS, BRAND, parse, checkTogether, shortName, validWaNumber: wa };
