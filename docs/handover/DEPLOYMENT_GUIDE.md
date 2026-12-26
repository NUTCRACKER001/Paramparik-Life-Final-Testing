# Domain and hosting

Suggested addresses: the shop at `www.your-domain`, with `your-domain` redirecting to it, and the portal at `admin.your-domain`.

## 1. The projects in the client's Vercel account

Transfer both projects ([CLIENT_OWNERSHIP_TRANSFER.md](CLIENT_OWNERSHIP_TRANSFER.md), step 3), or import them fresh:

1. Vercel → Create New → Project → pick the GitHub repo. Framework: **Other**. The repo's `vercel.json` sets the rest.
2. Add the environment variables below for **Production**, then deploy.
3. In Settings → Git, make sure the production branch is `main`. From then on, every change merged into `main` goes live by itself.

### Admin portal

| Variable | |
|---|---|
| `DATABASE_URL` | required. Neon's pooled address, starting with `postgresql://`, without quotes |
| `PUBLIC_URL` | `https://admin.your-domain` |
| `SHOP_URL` | `https://www.your-domain` |
| `SETUP_KEY` | only for a brand-new database, to create the first owner |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | email |
| `STORAGE_PROVIDER` and `STORAGE_*` | only if photos go to a bucket |
| `BUSINESS_WHATSAPP_NUMBER` | optional |
| `CRON_SECRET` | optional, for a scheduler. See below |

### Shop

| Variable | |
|---|---|
| `DATABASE_URL` | the same value as the portal |
| `ADMIN_ID`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET` | the shop's own admin page. Make new ones with `python3 scripts/hash_password.py --secret` |
| `ALLOW_CATALOG_RESET` | leave unset |

A missing or malformed setting is named in the project's Logs as `[config] …`, never with its value.

### Sending orders to branches when nobody has the portal open

Orders are given to branches, and business emails are sent, whenever a staff member has the portal open. To do it at other times too, set `CRON_SECRET` and have a scheduler call `https://admin.your-domain/api/cron/orders` every few minutes, with the header `Authorization: Bearer <CRON_SECRET>`. Vercel Cron sends that header by itself; how often it may run depends on the Vercel plan. Without the right secret the address answers "Not found".

### Previews

Every branch pushed to GitHub gets a preview. Previews refuse any remote database unless `ALLOW_REMOTE_DATABASE` names it exactly, so they can't touch live data. For a preview you can sign in to, make a separate Neon branch or project for testing, and set its `DATABASE_URL` and `ALLOW_REMOTE_DATABASE` for **Preview** only.

### Keep the server next to the database

The portal's server code must run in the same part of the world as the database. Every screen asks the database several questions, and if each one has to cross an ocean, screens take seconds instead of a fraction of one. `regions` in the portal's `vercel.json` is set to `sin1` (Singapore) because the database is in `ap-southeast-1` (Singapore). If the database moves, for example to Mumbai (`ap-south-1`), change it to the matching Vercel region (`bom1`) in the same release. The region of the database is part of its host name.

## 2. The domain

1. In each Vercel project: Settings → Domains → add its address. Vercel shows the exact DNS records to create. Use those, not values from a guide.
2. At the domain registrar, create them: usually an `A` record for `your-domain`, and a `CNAME` for `www` and for `admin`. If the domain is in use on another Vercel account, a `TXT` record proves who owns it.
3. **Don't change the nameservers** unless you have copied every existing record first, especially `MX` and `TXT`. Losing them stops the business's email.
4. Wait until Vercel shows "Valid". This is usually minutes, but can take up to two days. Vercel then makes the SSL certificate and renews it by itself.

## 3. After the portal's address changes

1. Set `PUBLIC_URL` (and `SHOP_URL`, if the shop moved) and redeploy.
2. Photos uploaded in the portal are saved with its full address. Update them: [STORAGE_MIGRATION.md](STORAGE_MIGRATION.md) → "The portal's address changed".
3. Keep the old address working for a few weeks, so old links still open.

## 4. Check it

- [ ] `https://www.your-domain` opens with a padlock, and `http://` turns into `https://`.
- [ ] `https://www.your-domain/api/health` and `https://admin.your-domain/api/health` both say the database is connected.
- [ ] Certificate: `echo | openssl s_client -connect admin.your-domain:443 -servername admin.your-domain 2>/dev/null | openssl x509 -noout -issuer -dates`
- [ ] A test order on the shop appears in the portal within a minute.
- [ ] A password-reset email contains the new address.

## Going back

- **A bad deployment:** Vercel → Deployments → the last good one → Instant Rollback. The database isn't rolled back.
- **A bad DNS change:** put the old record back. Lower the record's TTL to 300 seconds a day before you change it, so that a fix is quick.

## Another host

The portal is an ordinary Node.js server: `npm ci`, then `node server/index.js` (Node 20.12 or newer) behind any HTTPS proxy. Set `APP_ENV=production`, `TRUST_PROXY=1`, `PORT` and the variables above. The shop's Python API is written for Vercel's functions; its `server.py` is for development only, so moving the shop to another host needs some development work.
