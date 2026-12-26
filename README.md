# Paramparik Life — Full-Stack WhatsApp Shopping Portal

Unified storefront (`#/`), checkout (`#/checkout`), and Store Admin console (`#/admin`) with a Vercel-compatible Python serverless backend (`api/index.py`) and PostgreSQL database support (with automatic local SQLite for development).

## Quick start (local development)

```bash
python3 server.py
```

- Storefront: `http://127.0.0.1:4173/`
- Store Admin: `http://127.0.0.1:4173/#/admin`
- Local database: `data/paramparik.db` (SQLite, automatically seeded from `data/catalogue.json` on first start with 39 products & 73 pack variants).
- Admin credentials: if `.env.local` is not configured, `server.py` prints a **temporary session-only** Admin ID & password in your terminal on startup. For persistent local credentials, copy `.env.example` to `.env.local` and run `python3 scripts/hash_password.py --secret`.

## Vercel deployment & environment variables

This project uses zero-build static assets plus a single Python Serverless Function ([api/index.py](api/index.py)) routed via `vercel.json` (`/api/(.*)` → `/api/index`).

Set these in **Vercel Project Settings → Environment Variables**:

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL URL (Supabase Postgres, Neon Postgres, or Vercel Postgres). Schema and seed catalogue initialize automatically on first request. |
| `ADMIN_ID` | Yes | Store Admin login username. |
| `ADMIN_PASSWORD_HASH` | Yes | Salted `scrypt` hash generated via `python3 scripts/hash_password.py`. |
| `SESSION_SECRET` | Yes | Random secret (≥ 32 hex chars) used to sign `HttpOnly` session cookies (`python3 scripts/hash_password.py --secret`). |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | For Razorpay | Turns on Razorpay for online payments. Without them the shop opens the customer's UPI app and staff check the payment by hand. |
| `RAZORPAY_WEBHOOK_SECRET` | For Razorpay | Must match the webhook set up in Razorpay for `https://<your shop>/api/webhooks/payment`. |
| `ALLOW_REMOTE_DATABASE` | Preview only | Preview and local copies refuse any remote database. To let one use a **test** database, put that database's exact host name here. |
| `ALLOW_CATALOG_RESET` | No | Keep unset/`false` in production to prevent accidental catalogue resets. |

After deploying, open `/#/admin` to configure your **WhatsApp number**, **UPI ID (VPA)**, **delivery charge / free-delivery threshold**, **store address & GPS origin**, **pickup settings**, **social links**, and **legal policies**.

## API Endpoints

- `GET /api/health` — Database and config readiness check.
- `GET /api/catalog` — Public live multi-variant catalogue (`?includeInactive=1` for admin).
- `POST / PUT / DELETE /api/catalog` — Admin-protected product & inline variant price/stock CRUD.
- `POST /api/catalog/reset` — Admin-protected idempotent re-seed (disabled in production unless enabled).
- `GET /api/settings` · `PUT /api/settings` *(admin)* — Store settings (WhatsApp, UPI, delivery/pickup, GPS pin requirement, contact, social, policies).
- `POST /api/orders` — Rate-limited order creation with **server-side price, delivery, and total verification**.
- `POST /api/orders/attempt` — "Did my order go through?" after a lost connection: takes the `requestId` of a checkout attempt and returns its order, or `{"found": false}`. Changes nothing.
- `POST /api/orders/track` — A customer's own order, for the right order number **and** mobile number: steps with their recorded times, items, address, payment state, and the live trip if there is one. Never names, staff notes or the full phone number.
- `GET /api/payments/status` — Where one payment attempt stands. Reading it never marks anything paid.
- `POST /api/webhooks/payment` — Razorpay's signed message. The only automatic way an order becomes paid.
- `GET /api/payment-config` · `GET /api/policies` · `GET /api/stores` · `GET /api/promotions/active` — What the shop shows, from the business settings.
- `GET / PUT / DELETE /api/orders` *(admin)* — Order management, status transitions (auto-deduct/restore stock on confirm/cancel), and Google Maps delivery pin/directions.
- `GET /api/admin/session` · `POST /api/admin/login` · `POST /api/admin/logout` — Signed `HttpOnly; SameSite=Lax` admin sessions.

`503` means "down for a while" (for example, the database doesn't answer) and `500` means "something unexpected broke". The shop shows a different screen for each, so keep them apart.

### When something is in the way
| What happened | What the customer sees |
| --- | --- |
| The address doesn't exist | Page not found: `404.html` for unknown paths, the same screen inside the shop for unknown `#/…` addresses |
| No connection | "Oops! You're disconnected", with a real check behind **Reconnect Now** |
| The server answers `503` | Maintenance: the leaf repairs the oil press. `/api/health` is asked every few seconds and the shop returns by itself, without a reload |
| The server answers `500` | The same scene with its own words; it waits for the customer to retry |
| The server has no database set up | No full screen: the saved catalogue is shown |

`js/app.js` decides which screen is true, `js/net.js` asks the server, `js/notice.js` lays out the screens and `js/motion.js` holds the reusable moving parts. Artwork: `scripts/render_motion.py` and `scripts/render_notices.py`.

### Paying online (`#/transaction`)
1. Sliding to order saves the order first. The payment step is then part of the "Order confirmed" screen.
2. Starting a payment holds the stock for five minutes and opens Razorpay, or the customer's UPI app if Razorpay isn't set up.
3. `#/transaction` asks the server how the payment stands. It says "Paid" only when the server does: from Razorpay's signed message, or because staff confirmed it.
4. A payment that fails, expires or is cancelled releases the stock. The order stays, and the customer can try again or choose another way to pay.

With Razorpay on, the shop's own QR code and UPI ID are hidden: Razorpay can't see money sent there, so a customer could pay twice.

### Order tracking (`#/track`)
- **Steps** are ticked only when the store has recorded them; the times shown are the recorded ones.
- **"Out for delivery" and the live map** come from the Admin Portal's delivery tables (`portal.deliveries`, `portal.delivery_trips`, `portal.delivery_points`) in the same Postgres database. The shop only reads them. If they don't exist, or the shop's database user may not read them, tracking works without a live map.
- **Arrival time** is worked out from how fast the trip has really been getting closer in the last 12 minutes. Without enough movement, a fresh position and the customer's map pin, no time is shown. Distance is a straight line, not the road.
- **Map pictures** come from the address in `js/config.js` → `map.tiles`. The default, OpenStreetMap's free service, is for light use only; a busy shop should use a paid map service.
- The page asks again every 20 s during a live trip, 45 s once dispatched and 90 s before that; never while the tab is hidden or the order is finished.

`js/track.js` decides what is true and what is shown, `js/track-scene.js` draws the leaf's scenes, `js/live-map.js` is the map. Artwork: `scripts/render_track.py`.

### Light and dark
The round button in the header goes through the same three choices as the Admin Portal: dark, light, and the same as this device (how it starts for everyone). The choice is kept in the customer's browser only.

- `js/theme.js` holds the choice and the button. It runs in `<head>`, before the styles, so a page never flashes in the wrong colours.
- `js/oil.js` is the oil that covers the page while the colours change. It is the Admin Portal's file; change both together. Without a graphics chip, or for people who asked for less motion, the colours change at once.
- `css/theme.css` is loaded last and holds the dark colours. New screens get dark mode for free as long as they use the colour names (`--card`, `--field`, `--text`, `--ink2`, `--muted`, `--line`, `--soft`) and not fixed colours.
- Product photos have white backgrounds, so they stay on a light tile in the dark.

## Updating the seed catalogue from Excel

Edit `data/Paramparik_Life_Catalogue.xlsx`, then run `python3 scripts/build_catalogue.py` (requires `openpyxl`). Once live, you can also edit products, variants, prices, stock, descriptions, and tags directly inside `/#/admin`.
