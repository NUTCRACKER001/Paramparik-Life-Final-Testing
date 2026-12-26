# Project architecture

What the system is made of, how the parts depend on each other, who should own each one, and what it costs. Start here if you have never seen this project. Facts and prices were checked on 22 December 2026; check prices again before quoting them.

## The parts

| Part | What it is | Where the code or data lives | Runs on |
|---|---|---|---|
| Customer shop | Website, checkout and its own small admin page (`/#/admin`) | GitHub repo `paramparik-life` (Python API, plain JavaScript pages) | Vercel |
| Admin portal | Orders, stock, payments, products, staff accounts | GitHub repo `Paramparik-Life-admin-Portal-` (Node.js) | Vercel, a separate project |
| Database | Products, stock, orders, customers, settings, admin accounts, uploaded photos | Neon Postgres, database `neondb` | Neon, Singapore region |
| Product photos | 31 product photos ship with the shop's code (`assets/products/`). Photos uploaded in the portal are kept in the database, or in a bucket if one is set up | see left | see left |
| Email | Password resets and staff invitations | nothing stored | any SMTP provider |
| WhatsApp, UPI | Links that open the customer's or owner's own app. No account, key or fee | numbers and UPI ID in Settings | none |

```
customers ──> customer shop (Vercel) ──┐
                                       ├──> Neon Postgres
staff ──────> admin portal (Vercel) ───┤
                                       └──> email provider (SMTP)
```

The two sites never call each other. They share one database, so **they must always be moved to a new database together**.

## How the two sites depend on each other

| What | Written by | Read by |
|---|---|---|
| Products, sizes, stock | portal (and the shop's own admin page) | both |
| Orders | the shop creates them; the portal moves them along | both |
| `store_settings` (contact, UPI, delivery, WhatsApp) | portal | both |
| `portal.settings` (name, colours, opening, minimum order, pop-up) | portal | both. The shop reads only the keys listed in its `backend/business.py` |
| Everything else in the `portal` schema (staff, branches, history, handover) | portal | portal |

The shop works on a database where the portal has never run. The portal needs the shop's tables to exist.

## Where each kind of code is

| Admin portal | |
|---|---|
| `server/config.js` | every environment variable (infrastructure and secrets) |
| `server/settings.js` | every business setting: one list drives the screens, the checks and who may change what |
| `server/permissions.js` | roles and what they may do |
| `server/lib.js` | order, stock and payment rules |
| `server/branches.js` | which branch fills an order, and branch stock |
| `server/ops.js` | health, maintenance access, handover list, business emails |
| `server/routes/` | the API. Every route names the permission it needs |
| `server/migrations/` | database changes, in order |
| `admin/` | the screens (plain JavaScript, no build step) |
| `brand.json` | the built-in name and colours, used until the owner sets their own |

| Shop | |
|---|---|
| `api/index.py` | the API's front door |
| `backend/service.py`, `orders.py` | catalogue, checkout, orders |
| `backend/settings.py`, `business.py` | environment checks; the portal's business settings |
| `js/`, `css/`, `index.html` | the pages |

## Five kinds of configuration

| Kind | Where | Changed by |
|---|---|---|
| Business (name, UPI ID, delivery, opening …) | portal → Settings | the owner, any time, no deployment |
| Application (roles, order steps, checks) | the code | a developer, reviewed and released |
| Infrastructure (addresses, storage, mail server) | environment variables | whoever runs the hosting |
| Secrets (database, mail password, keys) | environment variables, marked Sensitive | the owner or hosting person. Never in the portal, the code or a message |
| Maintenance (backups, moving) | `.env.backup` on one trusted computer | whoever looks after backups |

## The branch rule

1. An order comes in. The portal looks at every **active** branch.
2. It keeps the branches that have **every** item, in full, not counting units already promised to other orders.
3. The **nearest** of those gets the **whole** order. It is never split.
4. If none can, the order is **held**, and the owner (or a super admin they allow) is told and decides.

An order is also held when the nearest can't be known: no map pin on the order, no position on a branch, or a pickup that more than one branch could serve. Nobody, including the owner, can give an order to a branch that is short. Branches are off until the owner switches them on. Assignment happens when someone has the portal open, or when a scheduler calls `/api/cron/orders`.

## Where settings live

- All of them are environment variables. Each repo's `.env.example` lists every one with an explanation.
- The full reference is [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md). The admin portal reads them only in `server/config.js`; the shop reads its database settings in `backend/settings.py`.
- Business settings are in the portal's Settings screens, stored in the database, with a history of every change.

| To change | Set | Where |
|---|---|---|
| Database | `DATABASE_URL` | both projects |
| Portal's web address | `PUBLIC_URL` | admin portal |
| Shop's web address | `SHOP_URL` | admin portal |
| Email provider | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | admin portal |
| Photo storage | `STORAGE_PROVIDER` and `STORAGE_*` | admin portal |
| Backups | `BACKUP_*` in `.env.backup` | the computer that makes them |
| Hosting provider | see "Another host" in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) | |

## The three environments

| | Used for | Database |
|---|---|---|
| development | a developer's computer | a local one only. Remote databases are refused |
| staging | Vercel preview deployments | its own test database, allowed by exact host name in `ALLOW_REMOTE_DATABASE` |
| production | the live sites | the live one |

## Known issues to settle before the sale

1. **The live shop isn't built from GitHub's current code.** Its pages match a commit from 20 December 2026 (`4ce849b`), and the project isn't connected to GitHub. Decide which version the client is buying, then deploy that from GitHub.
2. **There are extra live copies.** A Neon Function called "kirana api" and one more Vercel address (`paramparik-life-admin.vercel.app`) also run a copy of the shop's API. The function sits beside the live database and has its own admin sign-in. Find out whether anything uses them, then remove them. See [SECURITY_GUIDE.md](SECURITY_GUIDE.md).
3. **Six tables in the live database aren't created by either app's current code:** `admins`, `admin_sessions`, `admin_audit`, `coupons`, `coupon_uses`, `order_events`. A backup or move copies them safely. Find out what made them before anyone removes them.
4. **Vercel's free Hobby plan is for personal or non-commercial use only** (Vercel's terms). A trading business needs a paid plan.
5. **Neon's Free plan has no automatic backups** and keeps 6 hours of history. See [DATABASE_BACKUP_RESTORE.md](DATABASE_BACKUP_RESTORE.md).

## Costs

**Development, paid by the developer:** nothing on the free plans, plus the developer's own time. Free plans are for building and testing.

**Production, paid by the client** in their own accounts:

| Item | Price | Notes |
|---|---|---|
| Vercel Pro | from $20 a month | includes $20 of usage. One plan covers both sites. Extra seats that can deploy cost $20 each |
| Neon Launch | pay for use, no minimum | $0.106 per compute-unit hour, $0.35 per GB a month, snapshots $0.09 per GB a month. 100 compute-unit hours (the Free plan's whole monthly allowance) would be about $10.60 |
| Domain name | yearly, set by the registrar | in the client's name |
| Business email | set by the provider | Gmail works to start with |
| Maintenance | by agreement | [MAINTENANCE_GUIDE.md](MAINTENANCE_GUIDE.md) |

Nothing in this project buys or upgrades anything by itself.
