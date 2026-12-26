# Maintenance and monitoring

What someone must do after the sale to keep the sites healthy. Use it to agree who does what. It isn't a legal contract.

## Agree in writing

- [ ] Who does each task below, and who does it when they are away
- [ ] Hours of cover, and how fast to respond when the sites are down, orders fail, or something small is wrong
- [ ] The monthly fee and what it includes. New features are quoted separately
- [ ] The client pays Vercel, Neon, the domain and email directly, in their own accounts
- [ ] What access the developer has, and that it ends with the agreement
- [ ] That the developer keeps customer data private and deletes local copies
- [ ] How either side can end it, and what is handed back

## Always on (set up once)

| Watch | How |
|---|---|
| Are the sites up, and is the database answering? | An uptime service that opens `https://www.your-domain/api/health` and `https://admin.your-domain/api/health` every 5 minutes and alerts two people. `200` with `"ok":true` is healthy; `503` means the database or a setting is wrong, and the answer says which |
| Did a deployment fail? | Vercel → notification settings → deployment failures, to email |
| Is spending unusual? | Vercel spend management and Neon spending notifications, with a limit agreed by the client |
| Is the domain or card about to expire? | auto-renew on, with a reminder a month before |

## The health page

Portal → Settings → Developer maintenance shows, in one place: database and email connections, server settings, database updates, branch stock, the newest reported backup, the version that is live, and unexpected errors with nothing private in them. Write down what you did under "Maintenance history".

## Every week (10 minutes)

- [ ] Open the health page. Nothing says "Problem".
- [ ] Vercel → each project → Logs → filter by Error. Lines starting `[config]`, `[mail error]`, `[migrate]` or `[error]` need attention. A notice about "SSL modes" is only information.
- [ ] `npm run backup -- list` shows a backup for every day.
- [ ] Neon's dashboard: storage and compute are within the plan.

## Every month (1 hour)

- [ ] The restore test in [DATABASE_BACKUP_RESTORE.md](DATABASE_BACKUP_RESTORE.md)
- [ ] `npm run handover:check` and `npm run photos`
- [ ] Security updates: `npm audit` in the portal, and `pip list --outdated` in the shop. Update on a branch, run the tests, check the preview, then merge
- [ ] Admin users: turn off anyone who has left

## Releasing a change

1. Work on a branch. Run `npm test` (portal) and the tests in `tests/` (shop).
2. Push it and check the preview.
3. If it has a database update, make a backup first: `npm run backup`.
4. Follow [PRODUCTION_RELEASE_CHECKLIST.md](PRODUCTION_RELEASE_CHECKLIST.md), section 7. Merge into `main` only with the owner's approval.
5. Afterwards, open the health page and place one test order.

## Every three months

- [ ] Review who has access to Vercel, Neon, GitHub and email
- [ ] Larger package updates, one at a time. Read the notes for `express`, `pg`, `nodemailer` and `helmet` first
- [ ] Check that the Node.js version in Vercel is still supported
- [ ] Practise the first two rows of the table below

## When something breaks

| Sign | First thing to do |
|---|---|
| A site is down right after a deployment | Vercel → Deployments → last good one → Instant Rollback |
| Both sites say the database is unreachable | check Neon's status page, then whether the plan's limit was reached, then `DATABASE_URL` |
| `/api/health` says "not a connection string" | `DATABASE_URL` was pasted with quotes or extra words. Fix it and redeploy |
| `/api/health` says "database update waiting for approval" | [DATABASE_SETUP.md](DATABASE_SETUP.md) part A |
| Data is missing or wrong | pause both sites, then [DATABASE_BACKUP_RESTORE.md](DATABASE_BACKUP_RESTORE.md) |
| Someone may have got in | change the secrets in [SECURITY_GUIDE.md](SECURITY_GUIDE.md), starting with the database password. Turn off the account, read the activity history, and take a backup as evidence. If customer data was taken, the client should get advice on who must be told |

Afterwards, write down what happened, when, what fixed it, and what would stop it happening again. Never paste passwords, connection strings or customer details into notes or messages.
