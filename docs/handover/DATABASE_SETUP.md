# Database updates, and moving to a new database

## Part A: Updates to the current database

Every change to the tables is a numbered file in `server/migrations/`. The table `portal.schema_migrations` records which have run.

```
npm run migrate                 # what has run and what is waiting (changes nothing)
npm run migrate -- --apply      # run waiting updates
```

For the live database, add `APP_ENV=production` and that database's `DATABASE_URL`.

- Each update runs once. They all succeed together or nothing changes.
- When the portal starts, it runs updates that only **add** things. It never removes or rewrites data by itself.
- An update that could remove or rewrite data is **held**. The portal shows "database update waiting for approval" until a person runs this, with a backup of the same database less than a day old. The backup is checked first:

  ```
  npm run backup
  npm run migrate -- --apply --allow-destructive --backup "/path/to/backup.plbk"
  ```

  Because the portal is unavailable while such an update is held, run it just before deploying the new version.
- Never edit a released migration. Add a new one.

The shop's own tables are created by the shop (`backend/schema.sql` and `_ADDED_COLUMNS` in `backend/db.py`), which only adds things too.

## Part B: Moving to a new database

**You may not need this.** If the client will stay on Neon, hand them the Neon project ([CLIENT_OWNERSHIP_TRANSFER.md](CLIENT_OWNERSHIP_TRANSFER.md), step 2). Nothing is copied and nothing changes.

Use this for a new region, another Postgres provider, or a fresh Neon project.

### What you need

- `pg_dump` and `pg_restore`, the same version as the newer database or later (on a Mac: `brew install libpq`).
- `.env.backup`, filled in from `.env.example`: the `BACKUP_*` settings, `SOURCE_DATABASE_URL` (current), and `TARGET_DATABASE_URL` and `RESTORE_DATABASE_URL` (both the new one). On Neon, use the direct address, without `-pooler`.
- A new, **empty** database, on the same Postgres version or newer.

### 1. Rehearse (any day, no effect on the live sites)

```
npm run db:before
npm run backup
npm run backup -- restore "/path/to/backup.plbk"
npm run db:after
```

`restore` refuses a database that isn't empty, the one the backup came from, and the one the portal uses. For a remote target it asks you to repeat its name.
If no orders came in meanwhile, `db:after` says everything is identical. Otherwise it lists the tables that changed. Then empty the new database, or make another, for the real run.

### 2. The real move

1. **Stop changes.** Pause both Vercel projects (Project → Settings → pause). Visitors see a "paused" page and can't order.
2. `npm run backup`, then `npm run backup -- restore …`, then `npm run db:after`.
3. **Only if it says "Safe to switch over":** in both Vercel projects, change `DATABASE_URL` to the new address (Neon: the pooled one). Redeploy both and resume both.
4. Check `/api/health` on both, sign in to the portal, and compare the newest order and a few stock numbers.
5. Place one small test order, see it in the portal, and cancel it.

`db:after` compares every table, column, row, index, constraint and counter, and looks for rows that point at something missing.

### Going back

- **Before resuming the sites:** set `DATABASE_URL` back and redeploy. The old database was only read, so nothing is lost.
- **After customers have ordered on the new database:** those orders aren't in the old one. Fix forward, or copy the new orders by hand first.

Keep the old database for at least 30 days. Never delete it in the same week as the move.
