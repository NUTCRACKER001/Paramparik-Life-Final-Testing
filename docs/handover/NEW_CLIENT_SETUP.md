# Setting up another client

How to reuse this system for a different business. Each client gets their **own** copies: two Vercel projects, one database, one pair of repos. Clients never share a database. This is one system per client, on purpose; it is not a multi-tenant service.

## What changes, and what doesn't

| Changes per client | Where |
|---|---|
| Name, contact, colours, logo, UPI, WhatsApp, delivery, branches | portal → Settings, or a settings file |
| Built-in name and colours before anything is set | `brand.json` (portal), `js/config.js` (shop) |
| Built-in logo | `public/assets/brand/logo.png` (portal), `assets/brand/logo.png` (shop) |
| Products, sizes, prices | the catalogue sheet, then the portal |
| Words on the shop's front page: headline, About text, page title and description, footer | `index.html` (shop) |
| Pictures on the front page and product photos | `assets/` (shop) |
| The sign-in page's oil-factory scene | `admin/auth.js`. It is drawn for this brand; replace or remove it for another |

Everything else (orders, stock, payments, branches, roles, backups) stays the same.

**Not covered by settings yet:** the front page's words and pictures, the sign-in scene, and Indian rules in the checkout (states, PIN codes, phone numbers, rupees, UPI). Selling outside India needs a developer.

## Steps (about a day, without photos)

1. **Accounts.** The client creates Vercel, Neon and GitHub accounts ([CLIENT_OWNERSHIP_TRANSFER.md](CLIENT_OWNERSHIP_TRANSFER.md)).
2. **Code.** Copy both repos into the client's GitHub. Edit `brand.json`, the shop's `js/config.js`, both logos and the shop's `index.html`.
3. **Catalogue.** Fill in the shop's `data/` sheet and run `python3 scripts/build_catalogue.py`. **Put real stock counts in it**; don't launch with starter numbers.
4. **Database.** Create an empty Neon project. Nothing is copied from another client.
5. **Try it on your computer** with a local Postgres database:
   - start the shop once on the empty database. It creates its tables and the catalogue
   - start the portal on the same database, with a `SETUP_KEY`. It creates its own tables and asks for the first owner
6. **Settings.** Copy `client-settings.example.json`, fill it in with the client, then:
   ```
   npm run settings -- check client.json
   npm run settings -- import client.json            # shows what would change
   npm run settings -- import client.json --apply
   ```
   Or type them into the portal. The file never holds passwords or keys.
7. **Hosting.** [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md): the shop first, then the portal, both with the new `DATABASE_URL`.
8. **First owner.** The client opens the portal and creates their own account with the `SETUP_KEY`. Then delete `SETUP_KEY`.
9. **Branches, email, backups:** [ADMIN_USER_GUIDE.md](ADMIN_USER_GUIDE.md), [SMTP_CONFIGURATION.md](SMTP_CONFIGURATION.md), [DATABASE_BACKUP_RESTORE.md](DATABASE_BACKUP_RESTORE.md).
10. **Launch:** [PRODUCTION_RELEASE_CHECKLIST.md](PRODUCTION_RELEASE_CHECKLIST.md).

## Before copying it for someone else

- Make sure the agreement with the first client allows the code to be reused.
- Never carry over a database, a backup, `.env*` files, uploaded photos, or another client's logo and product pictures.
- Fixes made for one client don't reach the others by themselves. Keep a list of who runs which version.
