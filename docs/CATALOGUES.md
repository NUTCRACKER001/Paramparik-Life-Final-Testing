# Catalogue uploads

An uploaded price list becomes products, prices and stock, after a person has checked it.

## How it works

`uploading → working (read, extract, brands, sizes, check, match, prepare) → review → importing → done`

| File | Job |
|---|---|
| `server/catalogue/files.js` | Decides what a file is from its contents, opens it safely, returns text and pictures one page (or 500 rows) at a time |
| `server/catalogue/parse.js` | Rules that turn text into products, brands and sizes. No network, database or AI |
| `server/catalogue/check.js` | Compares one product with the shop: new, update, duplicate, errors. Changes nothing |
| `server/catalogue/job.js` | The resumable job, the review and the import |
| `server/routes/catalogue.js` | The addresses below, all behind the `products.edit` permission |
| `admin/views-catalogues.js`, `admin/catalogues.css` | The screens |

The hosting has no background worker and ends calls after 30 seconds, so `work` does about 6 seconds, saves its place and returns. Any open portal page calls it again, and so does `/api/cron/orders`. A lease lets one caller work at a time; if it disappears, the next carries on within a minute. **With no portal page open and no scheduler, a job waits and continues later.**

Each product is imported in its own transaction, together with its stock log, its change record and its "finished" mark, so it can't be imported twice. A price or stock that moved after the check is never overwritten.

## Data

Products, sizes, prices and stock stay in the shop's own tables. Migration `0003-catalogues` only adds: `portal.imports`, `import_chunks`, `import_batches`, `import_pictures`, `import_items`, `import_changes` (the record of old and new values) and `variant_codes` (SKU and barcode of a size). The file and pictures are deleted when an import ends; the record stays.

## Addresses (under `/api/admin`)

`GET, POST /catalogues` · `GET /catalogues/active` · `PUT /catalogues/:id/parts/:n` · `POST /catalogues/:id/start | work | options | bulk | import | cancel | retry | show` · `GET /catalogues/:id` · `GET, POST /catalogues/:id/items` · `PATCH /catalogues/:id/items/:item` · `GET /catalogues/:id/changes | picture | report.csv`

## Limits

50 MB, 1,500 pages, 60,000 rows, 20 sizes per product, English text for scans. Free-form brochures and scans are read by rules, so they need more checking than tables. An AI reader could be added next to `parse.js`; its products would go through the same checks.

`pdfjs-dist` and `@napi-rs/canvas` must be updated together: two versions of the drawing library in one process crash it (a test guards this).
