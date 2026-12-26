# Backups and restoring

A business that takes orders needs two kinds of backup: one with the database provider, for a quick undo, and one somewhere else, in case the provider or the account is the problem.

| | Neon's own backups | Encrypted copies (`npm run backup`) |
|---|---|---|
| Good for | going back an hour or a day, quickly | losing the Neon account, moving provider, long-term records |
| Needs | a paid Neon plan | a computer that is on at that time |
| Includes uploaded photos | yes, while they are in the database | yes, also when they are in a bucket |

Photos that ship with the shop's code are safe in GitHub.

## 1. Neon's automatic backups (production)

The Free plan has none: it allows one manual snapshot and keeps 6 hours of history. On a paid plan, the client can set a daily snapshot, kept for 14 days:

```
neon snapshots schedule set --branch main --frequency daily --hour 20 --retention 1209600
```

Hour 20 should be 1:30 am in India if Neon counts in UTC. Its guide doesn't say, so check when the first one appears. The schedule can also be set in the Neon console: Backup & Restore → backup schedule. Also raise the project's history window to 7 days. Snapshots and history are billed; see [PROJECT_ARCHITECTURE.md](PROJECT_ARCHITECTURE.md).

## 2. Encrypted copies

### Setting it up

1. On a Mac: `brew install libpq`. Then, in the admin portal folder, `npm install`.
2. Create `.env.backup` with the `BACKUP_*` settings from `.env.example`, then run `chmod 600 .env.backup`.
   - `BACKUP_DATABASE_URL`: the live database's direct address. It is only ever read.
   - `BACKUP_ENCRYPTION_KEY`: make one with `openssl rand -base64 32`.
   - `BACKUP_COPY_DIR` (an external drive or synced folder) or `BACKUP_S3_*` (a bucket with a **different** company): the second copy.
3. **Save the key in a password manager as well.** Without it, no one can open the backups, including you.
4. Run `npm run backup`. It makes the backup, checks it, makes the second copy, and removes ones that are too old.

### Every day, by itself

`npm run backup -- schedule` prints the job for this computer without installing it. To switch it on:

- **Mac:** `npm run -s backup -- schedule > ~/Library/LaunchAgents/life.paramparik.backup.plist`, then `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/life.paramparik.backup.plist`. If the Mac is asleep at that time, it runs on waking. To switch it off: `launchctl bootout gui/$(id -u)/life.paramparik.backup`.
- **Linux:** add the printed line with `crontab -e`.

`BACKUP_HOUR` and `BACKUP_MINUTE` set the time. `BACKUP_RETENTION_DAYS` and `BACKUP_KEEP_MIN` set what is kept: 30 days, and always at least the newest 7. In a bucket, set expiry in the bucket's own rules.

### Showing them in the portal

Set `BACKUP_REPORT=true` in `.env.backup`. Each backup and each restore test then writes one line to the database, and Settings → Backup and recovery shows them and warns when the newest is too old. For this, `BACKUP_DATABASE_URL` needs a role that can write to `portal.backup_runs`. Neon's own backups are separate and don't show there.

### Looking after them

```
npm run backup -- list
npm run backup -- verify          # the newest: unchanged, opens, complete
npm run backup -- test-restore    # restores into a throwaway local database, compares, removes it
```

A backup holds customer names, phone numbers and addresses. Treat the files, and especially the key, as private.

## Monthly test (15 minutes; put it in the calendar)

- [ ] `npm run backup -- list` shows a backup from today or yesterday.
- [ ] `npm run backup -- test-restore` says PASSED. It needs a Postgres server on the computer, set in `TEST_PG_URL`.
- [ ] The second copy has the same newest file.
- [ ] Neon's console shows recent automatic snapshots.
- [ ] Write down the date and who did it.

A backup that has never been restored is only a hope.

## When something goes wrong

First, **stop changes**: pause both Vercel projects. Then take a snapshot or a backup of how things are now, even if they are broken.

| What happened | What to do |
|---|---|
| Something was deleted or changed by mistake, within the history window | Neon → Backup & Restore → restore `main` to just before it. Neon keeps the state it replaces |
| The same, longer ago | restore a Neon snapshot to a **new** branch, look at it, and copy back only what is missing |
| The Neon project or account is gone | make a new empty database, then [DATABASE_SETUP.md](DATABASE_SETUP.md) part B from "restore" |
| Photos in a bucket were lost | set `STORAGE_*`, then `npm run backup -- restore-photos <file>` |

Restoring the whole database also takes away every order made since that moment. For a small mistake, copy back only the missing rows.

After any restore, run `npm run handover:check` and look at the newest orders before resuming the sites.
