# Handing everything to the client

The order to do it in. Each step says what "done" looks like and how to go back. Expect about half a day of work, plus waiting time for domain changes.

**Keep track in the portal:** Settings → Ownership and handover lists every item below with a status: Not started, In progress, Waiting for client, Ready for transfer, Completed, Verified. "Verified" means someone checked it after it was completed. The list only records progress; it never moves an account or a password.

**The rule:** the client creates every account with their own email and their own payment card. The developer never holds the client's passwords, and the client never needs the developer's.

## Before the day

- [ ] The client has accounts at Vercel (paid plan), Neon, GitHub, a domain registrar and an email provider. Two-step sign-in is on for all of them.
- [ ] The five "known issues" in [PROJECT_ARCHITECTURE.md](PROJECT_ARCHITECTURE.md) are settled.
- [ ] A backup has been made and test-restored **today**: `npm run backup`, then `npm run backup -- test-restore`.
- [ ] `npm run handover:check` shows no STOP lines. Run it with the live settings and `APP_ENV=production`; it only reads.
- [ ] A quiet hour is agreed. Orders may need to pause for a few minutes.

## Step 1: Code (GitHub)

In each repo: Settings → General → Danger Zone → **Transfer ownership** → the client's account or organisation. Old links redirect.
Afterwards the client invites the developer as a collaborator, if there is a maintenance agreement.

- Done when: both repos open under the client's account.
- Going back: the client transfers them back the same way.

## Step 2: Database (Neon)

**Recommended: hand over the whole project.** No data moves and the connection string stays the same, so both sites keep working.

1. On the project's Integrations page, remove any integrations.
2. Project Settings → General → **Transfer project** → **Create claim link**. The link lasts 24 hours.
3. Send it to the client privately. They sign in to Neon, open it and choose their organisation.
4. The client moves their organisation to a paid plan and sets the backup schedule: [DATABASE_BACKUP_RESTORE.md](DATABASE_BACKUP_RESTORE.md).

If they need a new database instead (another region or provider), follow [DATABASE_SETUP.md](DATABASE_SETUP.md).

- Done when: the project is in the client's organisation and both sites' `/api/health` say the database is connected.
- Going back: the client makes a claim link for the developer.

## Step 3: Hosting (Vercel)

Do this for **both** projects.

- *Same person can join both teams:* the client invites the developer to their team, then Project → Settings → General → **Transfer Project**.
- *Separate accounts:* make a transfer request through Vercel's API (`POST /projects/{id}/transfer-request`). It returns a code that lasts 24 hours. The client opens `https://vercel.com/claim-deployment?code=THE_CODE` and picks their team.

Vercel says there is no downtime. Deployments, environment variables and domains move. Integrations, logs and usage history don't.

- Done when: both projects are in the client's team, connected to the client's GitHub repos, and a fresh deployment works.
- Going back: transfer the project back.

## Step 4: Domain and email

[DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md), then [SMTP_CONFIGURATION.md](SMTP_CONFIGURATION.md).

## Step 5: The owner account in the portal

[SECURITY_GUIDE.md](SECURITY_GUIDE.md) → "Handing over the owner account".

## Step 6: Change every secret

The developer has seen the old ones, so replace them all: [SECURITY_GUIDE.md](SECURITY_GUIDE.md) → "Secrets to replace". Do this last, when everything else works.

## Step 7: Prove it

Go through [PRODUCTION_RELEASE_CHECKLIST.md](PRODUCTION_RELEASE_CHECKLIST.md) together. Then:

- [ ] The developer is removed from the client's Vercel, Neon, GitHub and email accounts, or has only the access in the maintenance agreement.
- [ ] The developer deletes local copies of live data and settings: `.env*` files and backups.
- [ ] The client has the backup encryption key, stored apart from the backups.

## Who owns what afterwards

| | Owner | Developer, only if there is an agreement |
|---|---|---|
| Vercel | client | Developer role |
| Neon | client | Editor or Viewer |
| GitHub | client | collaborator |
| Domain, email, payment cards | client | none |
| Portal | client is `owner` | a separate `admin` account, turned off when not needed |
