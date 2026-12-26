# Security and access

## Roles in the portal

| | Owner | Super admin | Admin | Staff | Developer |
|---|---|---|---|---|---|
| See and prepare orders | yes | yes | yes | yes | no |
| Confirm, dispatch, cancel orders | yes | yes | yes | no | no |
| Products, stock, customers, Payments page | yes | yes | yes | no | no |
| Record payments | yes | if ticked | if allowed | no | no |
| Undo payments, cancel after dispatch, delete products | yes | if ticked | no | no | no |
| Business settings, branches, activity history | yes | if ticked | look only (settings) | no | no |
| System health | yes | if ticked | no | no | while access is on |
| Staff accounts, ownership, maintenance access | yes | **never** | no | no | no |

The rules are in `server/permissions.js` and are checked on the server for every request. A test calls every endpoint as every role.


- There must always be at least one active owner. Nobody can demote, turn off or delete themselves, or the last owner.
- Turning an account off signs that person out everywhere at once.
- No tool or migration here creates an admin account. The first owner is made by hand on a new database, with `SETUP_KEY`.

## Handing over the owner account

1. The current owner opens Admin users and adds the client's own email, with any role except Developer.
2. The client signs in with the temporary password and chooses their own.
3. The current owner opens Settings → Ownership and handover → **Hand over ownership**, picks the client, chooses what happens to their own account (super admin with no extras, or turned off) and types their password.
4. The client is now the owner, and the old owner is signed out at once. Only the client can change it back.
5. The client opens Admin users, checks who is there, and removes anyone who shouldn't be.
6. `npm run handover:check` shows one active owner: the client.

The activity history stays, including what the developer did.

**If the only owner loses access:** "Forgot password?", if email works. Otherwise someone with the database address runs
`APP_ENV=production DATABASE_URL=… PUBLIC_URL=… npm run reset-password -- owner@example.com`. It prints a link that works once, for 30 minutes.

## Developer access after the sale

In the portal, a developer gets a **Developer** account. It can't sign in at all until the owner opens Settings → Developer maintenance and allows it, for 4 hours, 1 day or 3 days, with a reason. Even then it shows only system health: no orders, customers or settings. Access ends by itself, or at once when the owner presses "End now". Granting, ending and each visit are recorded. There is no other way in: no hidden account, no master password.

For the hosting, database and code accounts:

- By invitation from the client's accounts, with the smallest role that works, and never with shared passwords.
- Named in the maintenance agreement, reviewed every three months, and removed on the last day of the agreement.
- To the live database: normally none. For a specific job, use a separate Neon role with its own password, and delete the role afterwards.

## Secrets to replace at handover

The developer has seen these. Replace each one after everything works, one at a time, checking the sites after each.

| Secret | How | Then |
|---|---|---|
| Database password | Neon → Roles → reset password | set `DATABASE_URL` in **both** projects and `.env.backup`, then redeploy both. The sites can't reach the database until this is done, so choose a quiet moment |
| `SMTP_PASS` | new one at the provider, delete the old | portal, redeploy |
| `ADMIN_ID`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET` | `python3 scripts/hash_password.py --secret` in the shop repo | shop, redeploy. Everyone is signed out of the shop's admin page |
| `SETUP_KEY` | delete it once an owner exists | portal, redeploy |
| `STORAGE_*` keys | new key at the provider, delete the old | portal and `.env.backup` |
| `BACKUP_ENCRYPTION_KEY` | a new key for new backups | **keep the old key** as long as backups made with it exist |
| Tokens at Vercel, Neon and GitHub | each account's settings → revoke | |

## Extra doors to close

- [ ] The Neon Function "kirana api": a second live copy of the shop's API, with its own admin sign-in. Confirm nothing uses it, then delete it (Neon console → Functions).
- [ ] `paramparik-life-admin.vercel.app`: another copy of the shop's API, on another Vercel account. Whoever owns that account should delete it. Changing the database password cuts it off in any case, if it uses this database.
- [ ] Old Vercel projects and test databases.
- [ ] The tables `admins` and `admin_sessions` in `public`: old accounts that the current apps don't use. Find out what made them.
- [ ] The shop's own admin page (`/#/admin`) is a second way to manage the same orders. If staff only use the portal, remove its three settings to switch it off.

## Protections already in place

- Passwords are hashed with bcrypt. Accounts lock for 15 minutes after 5 wrong tries, and sign-in requests are limited.
- The session cookie can't be read by scripts and isn't sent from other sites. It ends after 2 hours idle, or 7 days with Remember me.
- Database traffic is encrypted. Email refuses to send without encryption.
- Development and preview copies refuse a remote database.
- Logs name missing settings but never show values. Email addresses are shortened in them, and database addresses are removed.
- Upload checks, a strict content policy, and an activity history of admin actions.
- Settings keep a history: who changed what, from what, to what.
- Nobody can change their own role or permissions, and extras are dropped whenever a role changes.
- The mail password, database address and keys can't be seen in the portal by anyone, including the owner.
