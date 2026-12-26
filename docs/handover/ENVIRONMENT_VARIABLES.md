# Environment variables

Every setting that lives on the hosting account, not in the portal. The short version, ready to copy, is `.env.example` in each repo.

**Where to set them:** Vercel → the project → Settings → Environment Variables → tick only **Production** → mark secrets **Sensitive** → redeploy. A change does nothing until the next deployment.

**How to check them:** the project's Logs name anything missing or malformed as `[config] …`, the portal's health page repeats it, and `npm run handover:check` does the same from a computer. None of them ever shows a value.

## Admin portal

| Name | Kind | Production | Preview | Local | What it is | Changing it |
|---|---|---|---|---|---|---|
| `DATABASE_URL` | secret | required | a test database only | a local database | the Postgres address, starting `postgresql://` | reset the role's password in Neon, then update it in **both** projects and `.env.backup` |
| `ALLOW_REMOTE_DATABASE` | setting | not used | the test database's host | rarely | lets a non-production copy use one named remote database | |
| `PUBLIC_URL` | public | required | leave empty | leave empty | this portal's address | after a domain change, see [STORAGE_MIGRATION.md](STORAGE_MIGRATION.md) |
| `SHOP_URL` | public | required | the shop's address | optional | the shop's address | after a domain change |
| `SETUP_KEY` | secret | only for a new database | test value | optional | creates the first owner | delete it once an owner exists |
| `SMTP_HOST`, `SMTP_PORT` | setting | for email | leave empty | leave empty | the mail server | with the provider |
| `SMTP_USER` | secret | for email | leave empty | leave empty | mail sign-in | with the provider |
| `SMTP_PASS` | secret | for email | leave empty | leave empty | app password | make a new one, update, redeploy, delete the old |
| `SMTP_FROM`, `SMTP_SECURE` | setting | optional | | | sender; special ports | |
| `STORAGE_PROVIDER`, `STORAGE_BUCKET`, `STORAGE_ENDPOINT`, `STORAGE_REGION` | setting | optional | | | where uploaded photos go | see [STORAGE_MIGRATION.md](STORAGE_MIGRATION.md) |
| `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | secret | with a bucket | a test bucket | | bucket key | new key, update, redeploy, delete the old |
| `CRON_SECRET` | secret | optional | leave empty | leave empty | lets a scheduler call `/api/cron/orders` | set a new one in both places |
| `BUSINESS_WHATSAPP_NUMBER` | setting | optional | | | fixes the order-sheet number; wins over Settings | |
| `SHOP_API_KEY` | secret | when the customer shop uses delivery areas | a test value | optional | lets the shop's server reserve a delivery; 24 or more random characters | set a new one in both projects |
| `MAP_TILES_URL`, `MAP_CREDIT`, `MAP_SEARCH_URL` | setting | optional | | | the map provider; empty uses OpenStreetMap's free services | |
| `APP_ENV` | setting | not on Vercel | | | names the environment on other hosts, and for maintenance commands | |
| `PORT`, `TRUST_PROXY` | setting | other hosts only | | optional | | |
| `WEATHER_PROVIDER`, `WEATHER_URL` | setting | for weather charges | | optional | `openweather` or `open-meteo`. Empty: not connected | any time |
| `WEATHER_API_KEY` | secret | with the above | | optional | key of that service | make a new one there |
| `TRAFFIC_PROVIDER` | setting | for traffic charges | | optional | `tomtom` | any time |
| `TRAFFIC_API_KEY` | secret | with the above | | optional | key of that service | make a new one there |
| `ROUTING_PROVIDER`, `ROUTING_URL` | setting | for prices by distance | | optional | `tomtom`, or `osrm` with your own server's address | any time |
| `ROUTING_API_KEY` | secret | with the above | | optional | key of that service | make a new one there |
| `WEATHER_DAILY_LIMIT`, `TRAFFIC_DAILY_LIMIT`, `ROUTING_DAILY_LIMIT` | setting | optional | | optional | most questions a day | any time |

## Shop

| Name | Kind | Production | What it is | Changing it |
|---|---|---|---|---|
| `DATABASE_URL` | secret | required | the same address as the portal | together with the portal's |
| `ADMIN_ID` | secret | for the shop's own admin page | its sign-in name | any time |
| `ADMIN_PASSWORD_HASH` | secret | same | its password, scrambled | `python3 scripts/hash_password.py` |
| `SESSION_SECRET` | secret | same | signs its sessions | `python3 scripts/hash_password.py --secret`; signs everyone out |
| `ALLOW_CATALOG_RESET` | setting | leave unset | allows wiping the catalogue | |
| `ALLOW_REMOTE_DATABASE`, `APP_ENV` | setting | not used | as above | |

Remove the three admin settings to switch the shop's own admin page off, once staff use only the portal.

## Backups and moving

`BACKUP_*`, `RESTORE_DATABASE_URL`, `SOURCE_DATABASE_URL` and `TARGET_DATABASE_URL` belong in `.env.backup` on one trusted computer, never on Vercel. See [DATABASE_BACKUP_RESTORE.md](DATABASE_BACKUP_RESTORE.md).

## Rules

- **Secrets never go into the code, the pages, a chat, a screenshot or the portal.** Nothing a browser downloads contains one; a test checks this.
- **Previews never get production secrets.** Tick only Production. Even if someone slips, a preview refuses the live database.
- Rotate every secret at handover, when someone with access leaves, and whenever one may have been seen.
- Change one at a time, redeploy, and check `/api/health` before the next.
