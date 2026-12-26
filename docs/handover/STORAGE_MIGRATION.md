# Product photos and file storage

## Where photos are

| Kind | Kept in | Address saved on the product |
|---|---|---|
| Came with the shop | the shop's code, `assets/products/` | `assets/products/name.jpg` |
| Uploaded in the portal | the database (the default), or a bucket | `https://<portal>/api/uploads/<name>` |

Visitors always load uploaded photos through the portal, whichever store holds them. So **changing the store never changes a photo's address**.

Order PDFs are made when asked for and aren't stored.

## Check the photos

```
npm run photos
```

This opens every photo address and lists any that fail. It changes nothing. For the live database, add `APP_ENV=production` and the live `DATABASE_URL`, `SHOP_URL` and `PUBLIC_URL`.

## Moving uploaded photos to a bucket

The database is a fine home for a few hundred photos. A bucket makes sense when there are many, or when backups become large. Any S3-compatible service works, such as Cloudflare R2, AWS S3, Backblaze B2 or Neon Object Storage.

1. The client creates a **private** bucket in their own account, and a key that can read, write and list only that bucket. It doesn't need permission to delete.
2. On a computer, set the live `DATABASE_URL` and the `STORAGE_*` values, but leave `STORAGE_PROVIDER` as it is. Then:

   ```
   APP_ENV=production npm run photos -- copy --from database --to s3
   ```

   Each photo is copied, read back and compared. The originals stay where they are. It is safe to run again.
3. In Vercel, set `STORAGE_PROVIDER=s3` and the `STORAGE_*` values. Use these names, because Vercel keeps `AWS_REGION` for itself. Redeploy.
4. Run the copy once more, for photos uploaded in between. Until then they are still served from the database.
5. Run `npm run photos` and upload one new photo in the portal.
6. Add the same `STORAGE_*` values to `.env.backup`, with `STORAGE_PROVIDER=s3`, so that backups include the bucket.

**Going back:** `npm run photos -- copy --from s3 --to database`, set `STORAGE_PROVIDER=database`, and redeploy.

**From one bucket to another:** go through the database, as above in both directions, or use the providers' own copy tool with the same file names.

No tool here deletes photos. Clear out an old store by hand, a month or more after the move, once `npm run photos` is clean and a backup exists.

## The portal's address changed

Uploaded photos are saved with the portal's full address, so a new domain needs one more step. Keep the old address working until it is done.

```
APP_ENV=production npm run photos -- readdress --from https://old-address --to https://new-address
```

That only shows what would change. Add `--apply` to do it. Only this portal's own upload addresses are touched, all together or not at all. It writes an undo file and prints the command to put them back.
