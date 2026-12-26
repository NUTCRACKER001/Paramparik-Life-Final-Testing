'use strict';
/* Who may do what. This is the only place roles are given meaning; every route and every order rule asks can(admin, permission).
 *
 *   owner        everything, including staff accounts, ownership and maintenance access
 *   super_admin  what an admin can do, plus only the extra permissions the owner has ticked for them
 *   admin        day-to-day orders, stock and products (this is what "admin" has always been)
 *   staff        see orders and prepare them; no prices to change, no customers list, no settings. Once separate shops are switched on (or a shop is
 *                chosen for them) they are kept to their shops, and may only do what is ticked
 *   manager      one or more shops, and only what is ticked; kept to their own shops by server/shop-access.js
 *   rider        a delivery person: only the orders given to them, only while they carry them (server/dispatch.js)
 *   developer    look at system health, and only while the owner has switched maintenance access on
 */
const PERMISSIONS = {
  'orders.view': 'See orders', 'orders.prepare': 'Prepare and pack confirmed orders', 'orders.status': 'Confirm, dispatch, deliver and cancel orders', 'orders.export': 'Download orders as a file',
  'orders.override': 'Move unpaid UPI orders on, cancel after dispatch, undo payments', 'orders.assign': 'Choose the branch for an order', 'payments.view': 'See the Payments page', 'payments.verify': 'Record and verify payments',
  'products.edit': 'Edit products and stock', 'products.delete': 'Delete products', 'customers.view': 'See the customers list', 'settings.view': 'See settings', 'settings.edit': 'Change business settings',
  'settings.payments': 'Change UPI, tax and payment settings', 'settings.integrations': 'Change email, WhatsApp and notification settings', 'branches.manage': 'Add branches and change their stock',
  'audit.view': 'See the activity history', 'system.view': 'See system health and backups', 'admins.manage': 'Add, change and remove staff accounts', 'ownership.manage': 'Handover, ownership and maintenance access',
  'delivery.manage': 'Delivery zones, charges and order assignment', 'pricing.view': 'See what delivery costs now', 'pricing.approve': 'Approve emergency and severe-weather charges',
  'team.manage': 'Add and change shop managers, staff and delivery people', 'dispatch.view': 'See deliveries and where they are', 'dispatch.assign': 'Give orders to delivery people', 'dispatch.move': 'Move a delivery to someone else, or call it off',
  'shop.team': 'Add and change their shop’s staff', 'shop.trips': 'Deliver the orders given to them',
  'shop.stock.view': 'See their shop’s stock', 'shop.stock.edit': 'Change their shop’s stock', 'shop.products': 'Turn products on or off in their shop', 'shop.delivery.view': 'See their shop’s delivery area and charges', 'shop.delivery.edit': 'Change their shop’s charges and opening', 'shop.reports': 'See their shop’s report', 'shop.pricing': 'Add extra delivery charges in their shop'
};
/* What can be ticked for a shop manager, and which ordinary permissions each tick stands for. Without a tick there is nothing. */
const MANAGER = { 'shop.orders': ['See their shop’s orders', ['orders.view']], 'shop.status': ['Prepare orders and change their status', ['orders.view', 'orders.prepare', 'orders.status']], 'shop.stock.view': ['See their shop’s stock', ['shop.stock.view']], 'shop.stock.edit': ['Change their shop’s stock', ['shop.stock.view', 'shop.stock.edit']], 'shop.products': ['Turn products on or off in their shop', ['shop.stock.view', 'shop.products']], 'shop.delivery.view': ['See their delivery area and charges', ['shop.delivery.view']], 'shop.delivery.edit': ['Change their charges, times and closing', ['shop.delivery.view', 'shop.delivery.edit']], 'shop.pricing': ['Add extra charges in their shop (rain, traffic, peak hours)', ['shop.delivery.view', 'shop.pricing']], 'shop.reports': ['See their shop’s report', ['shop.reports']],
  'shop.dispatch.view': ['See deliveries and where they are', ['orders.view', 'dispatch.view']], 'shop.dispatch': ['Give orders to delivery people', ['orders.view', 'dispatch.view', 'dispatch.assign']], 'shop.dispatch.move': ['Move a delivery to someone else, or call it off', ['orders.view', 'dispatch.view', 'dispatch.move']], 'shop.team': ['Add and change their shop’s staff', ['shop.team']] };
const STAFF = { 'shop.orders': ['See their shop’s orders', ['orders.view']], 'shop.prepare': ['Prepare and pack orders, and mark them ready', ['orders.view', 'orders.prepare']], 'shop.stock.view': MANAGER['shop.stock.view'], 'shop.delivery.view': MANAGER['shop.delivery.view'], 'shop.dispatch.view': MANAGER['shop.dispatch.view'], 'shop.dispatch': MANAGER['shop.dispatch'] };
const TICKS = { manager: MANAGER, staff: STAFF };
// What a new account starts with, until the owner chooses other defaults (portal.role_permissions).
const START = { manager: ['shop.orders', 'shop.status', 'shop.stock.view', 'shop.dispatch', 'shop.dispatch.move', 'shop.reports'], staff: ['shop.orders', 'shop.prepare', 'shop.stock.view'] };
const DISPATCH = ['dispatch.view', 'dispatch.assign', 'dispatch.move']; const ADMIN = ['orders.view', 'orders.prepare', 'orders.status', 'orders.export', 'payments.view', 'products.edit', 'customers.view', 'settings.view', 'pricing.view', ...DISPATCH];
const ROLES = {
  owner: { label: 'Owner', perms: Object.keys(PERMISSIONS).filter((p) => !p.startsWith('shop.')) },
  super_admin: { label: 'Super admin', perms: [...ADMIN, 'team.manage', 'delivery.manage', 'pricing.approve', 'orders.assign'] },
  admin: { label: 'Admin', perms: ADMIN },
  staff: { label: 'Staff', perms: ['orders.view', 'orders.prepare', 'dispatch.view', 'pricing.view'] },
  developer: { label: 'Developer', perms: ['system.view'] },
  manager: { label: 'Shop manager', perms: [] },
  rider: { label: 'Delivery person', perms: ['shop.trips'] }
};
// The extras an owner can tick for a super admin. Staff accounts and ownership can never be given away like this.
const GRANTABLE = ['orders.override', 'orders.assign', 'payments.verify', 'products.delete', 'settings.edit', 'settings.payments', 'settings.integrations', 'branches.manage', 'delivery.manage', 'audit.view', 'system.view'];

const listOf = (v) => { if (Array.isArray(v)) return v; try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
function permsOf(a) {
  if (!a || !ROLES[a.role]) return []; const own = a.role === 'manager' || (a.role === 'staff' && a.scoped); const s = new Set(own ? [] : ROLES[a.role].perms);
  if (own) { const T = TICKS[a.role]; for (const p of listOf(a.permissions)) if (Object.hasOwn(T, p)) T[p][1].forEach((x) => s.add(x)); return [...s]; }
  if (a.role === 'super_admin') for (const p of listOf(a.permissions)) if (GRANTABLE.includes(p)) s.add(p);
  if (['admin', 'super_admin'].includes(a.role) && Number(a.can_verify_payments) === 1) s.add('payments.verify');
  return [...s];
}
const can = (a, p) => { if (!(p in PERMISSIONS)) throw new Error(`Unknown permission: ${p}`); return permsOf(a).includes(p); };
const need = (p) => { if (!(p in PERMISSIONS)) throw new Error(`Unknown permission: ${p}`); return (req, res, next) => (can(req.admin, p) ? next() : res.status(403).json({ error: `You don’t have permission for this (${PERMISSIONS[p].toLowerCase()}). Ask the owner.`, code: 'forbidden' })); };
module.exports = { PERMISSIONS, ROLES, GRANTABLE, MANAGER, TICKS, START, permsOf, can, need, listOf };
