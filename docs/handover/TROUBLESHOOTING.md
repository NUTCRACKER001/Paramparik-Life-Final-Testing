# Troubleshooting

Start with two pages: `https://<portal>/api/health`, and in the portal Settings → Developer maintenance. Then find the sign below.

## The site or sign-in

| Sign | Likely cause | What to do |
|---|---|---|
| Health says `not configured` | `DATABASE_URL` isn't set in this deployment | set it for Production, redeploy |
| Health says `DATABASE_URL is not a connection string` | pasted with quotes, `psql` or `DATABASE_URL=` in front | paste only the part from `postgresql://`, redeploy |
| Health says `unreachable` | wrong password or host, Neon paused or over its limit | check Neon's console, then the address |
| Health says `shop tables not found` | the address is of another database | use the same address as the shop |
| Health says `blocked: not production` | a preview or local copy was given a remote database | expected. Use a test database, see [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md) |
| Health says `database update waiting for approval` | a release changes existing data | [DATABASE_SETUP.md](DATABASE_SETUP.md), part A |
| The setup page appears on a working system | the portal is connected to a **new or empty** database | stop. Don't create an owner. Check `DATABASE_URL` |
| "Too many attempts" | 5 wrong passwords | wait 15 minutes, or reset the password |
| "Maintenance access is switched off" | a developer without current access | the owner allows it in Settings |
| Signed out while working | role changed, account turned off, or 2 hours idle | sign in again, or ask the owner |
| A changed setting on Vercel does nothing | settings apply from the next deployment | redeploy |

## Orders and stock

| Sign | Likely cause | What to do |
|---|---|---|
| An order is on hold | no branch has everything, or the nearest isn't known | read the reason on the order; [ADMIN_USER_GUIDE.md](ADMIN_USER_GUIDE.md) |
| "Not enough stock" when confirming | someone else took the last ones | restock, or call the customer |
| "Stock is kept per branch" | branches are on | change it in Settings → Stores and branches |
| "Some sizes don't add up" | stock was changed outside the portal | count those sizes and set them again per branch |
| The shop's own admin page says branches are on | expected | use the portal |
| "This UPI order isn't paid yet" | no payment recorded | record it, or the owner can override |
| Orders aren't given to branches at night | nobody has the portal open | set up a scheduler, [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) |
| Customers see "We're not taking orders" | orders are switched off | Settings → Order management |
| Customers are told the order is too small | a smallest order is set | the same page |

## Settings, email, photos

| Sign | Likely cause | What to do |
|---|---|---|
| A setting doesn't show in the shop | the shop's page was already open | reload it. If it still doesn't, the live shop may be older than this feature |
| "You don't have permission" | the role doesn't include it | the owner can tick it for a super admin |
| No email arrives | see the table in [SMTP_CONFIGURATION.md](SMTP_CONFIGURATION.md) | |
| Photos are missing | the portal or shop address changed | [STORAGE_MIGRATION.md](STORAGE_MIGRATION.md) |

## For developers

- **Tests are skipped:** set `TEST_PG_URL` to a Postgres server on your computer.
- **"This copy … isn't production":** that is the safety block. Use a local database.
- **`pg_dump … isn't installed`:** `brew install libpq`, or set `BACKUP_PG_BIN`.
- **The shop's order tests fail when run twice:** they need a fresh database each time, because its request limit and duplicate-payment check do their job.
- **Something unexpected:** the health page lists recent errors with the route and a cleaned message. The full trace is in Vercel's logs.

If data looks wrong, **pause both sites before fixing anything**, then see [DATABASE_BACKUP_RESTORE.md](DATABASE_BACKUP_RESTORE.md).
