# Delivery: zones, roles and delivery people

Decides which shop delivers an order, what delivery costs, who carries it, and what each person may see. Zones and separate shops are off until the owner switches them on (Delivery → Shops); while they are off, orders and stock work as before.

## How an order gets its shop

1. The customer's place is matched to each shop's area: a drawn shape or a radius if the order has a map pin, otherwise the list of area names and PIN codes. A pin wins over typed text.
2. Shops that are closed, switched off or have no charge are left out.
3. Of the rest, only shops with **every** item in full remain. An order is never split.
4. The nearest one gets it. If it can't be decided, the order is held with the reason, and the owner chooses. Choosing a shop that doesn't serve the place needs a written reason.

The charge, distance, shop and reason are stored with the order (`order_assignments.snapshot`), so later price or map changes don't alter it. Every decision is added to `assignment_log`.

## What delivery costs

Worked out by the server only, in `server/pricing.js`:

**price of the zone + distance + extra charges − one discount**

- **Zone price.** A zone uses its shop's price until it has its own. Prices are never overwritten: each change is a new row with a start date (`delivery_rates`).
- **Distance** is the road distance from the shop, minus the kilometres included, times the price per km. The smallest charge applies to zone price plus distance.
- **Extra charges** (`delivery_rules`): weather, traffic, peak hours, night, remote places, festival, emergency. Each is an amount or a percentage of zone price plus distance. Of each kind only one counts: for weather and traffic the highest level reached, otherwise the largest.
- **Limits:** the largest charge of the price, the most for weather, and the most for all extras.
- **Free delivery** from an order amount covers everything, or everything but the extras.
- **One price per spot.** Zones of one shop can't overlap. Where two shops overlap, the shop that gets the order sets the price.

The first price an order gets is kept in `order_delivery_prices` with every line. A database trigger refuses to change or delete it.

### Weather, traffic and road distance

Nothing is connected until `WEATHER_PROVIDER`, `TRAFFIC_PROVIDER` or `ROUTING_PROVIDER` is set (see `.env.example`). Readings are real or absent; none are made up.

| | Asked | If it doesn't answer |
|---|---|---|
| Weather | every 12 minutes per area of about 5 km | A charge already running ends a set time after its last reading (45 minutes to 6 hours). Nothing new starts from a reading older than 45 minutes |
| Traffic | every 8 minutes per area of about 1 km, at one road near the middle of the zone | The same |
| Road distance | once per route, remembered for 30 days | The owner's choice: zone price only (default), an estimate from the straight line shown as "About", or no order for now |

There is no background worker. Services are asked when a customer checks a price, when the portal is open, or when the scheduler calls it. Each has a daily limit.

- **Severe weather and emergencies never start by themselves.** Someone with `pricing.approve` (owner, super admin) must approve.
- **Decisions by hand** last 5 minutes to 7 days, need a reason, and win over the automatic. Changing the charge ends the decision.
- Everything is in `delivery_history` with who, when, before and after, including what started and ended by itself.

## Stock

`product_variants.stock_qty` is the shop's total and equals the sum of `portal.branch_stock`. If the customer shop already took stock at checkout (`orders.stock_deducted=1` on a new order), the total is not lowered again; only the chosen shop's count is. Orders older than the day separate stock was switched on take nothing, because that stock had left before it was divided. Until a shop is chosen, such an order shows up as a difference in the stock check.

## Files

| File | Job |
|---|---|
| `server/migrations/0004-delivery.js` | Tables and the managers' views. Only adds |
| `server/delivery.js`, `server/geo.js` | Areas, charges, decisions, reservations, place search, reports |
| `server/branches.js` | Stock per shop and assignment |
| `server/shop-access.js` | Limits managers and staff to their shops, and delivery people to their orders |
| `server/migrations/0005-dispatch.js` | Tables for deliveries, trips, codes, proof and notices, and the delivery people's view. Only adds |
| `server/dispatch.js`, `server/routes/dispatch.js` | Deliveries, trips, codes, notices, team |
| `server/permissions.js` | What each role may do |
| `server/migrations/0006-pricing.js` | Tables for prices, extra charges, readings and the kept price. Only adds |
| `server/pricing.js`, `server/live.js`, `server/routes/pricing.js` | Prices, extra charges, and the weather, traffic and road services |
| `server/routes/delivery.js` | Portal addresses |
| `server/routes/shopfront.js` | Addresses for the customer shop |
| `admin/views-delivery.js`, `admin/zone-map.js`, `admin/delivery.css` | Screens. The map is Leaflet, kept in `admin/vendor` |
| `admin/views-pricing.js`, `admin/pricing.css` | Overview, price drawer, distance, weather and traffic, extra charges, history |
| `admin/views-dispatch.js`, `admin/views-rider.js`, `admin/rider.css` | Deliveries, Team, and the delivery person's phone screen |

## Roles

| Role | Sees | Does |
|---|---|---|
| Owner | Everything | Everything |
| Super admin | Every shop | Runs orders, deliveries, zones and the team. Extra permissions are ticked by the owner. Can't touch owner or admin accounts |
| Shop manager | Their shops | Only what is ticked |
| Staff | Their shops | Only what is ticked. Before separate shops are switched on, and with no shop chosen for them, staff work as they did before |
| Delivery person | Orders they are carrying now | The delivery steps |
| Developer | System health | Nothing else, and only while the owner has allowed it for a set time |

Starting ticks for managers and staff are kept in `portal.role_permissions`; each person's own are in `portal.admins.permissions`. A manager who may add staff can't give a permission they don't have.

## Deliveries

Normal course: `assigned → accepted → preparing → ready → picked_up → out → arrived → delivered`. Other endings: `rejected`, `failed`, `customer_unavailable`, `address_issue`, `cancelled`, `returned`. An order waiting for someone has no active row in `portal.deliveries`.

- A unique index allows one active delivery per order, whatever the code does. Every step locks the order first.
- Moving a delivery closes the first person's row, so they lose the order on their next request, even during a trip.
- Starting the trip makes the order Dispatched; completing it makes it Delivered.
- Every step is added to `portal.delivery_log`: person, role, time, from, to, note.
- **Trips** record the start time and, if the phone gave it, the position. Without a position, `gps=0` is stored and the shop is told. Positions are accepted only during an open trip and points are deleted after 30 days.
- **Customer's code** (setting, off by default): 4 digits, 5 tries, then the shop must make a new one. The shop sends it by WhatsApp; the portal can't tell whether it arrived.
- **Photo** (setting, off by default): kept in the database and shown only to people who may see that order's delivery.
- **Notices** are kept in `portal.notices` and fetched every 10 seconds on the delivery screen and every 25 seconds elsewhere.

## Delivery people: three locks

1. They can only call the `RIDER` list of addresses in `server/shop-access.js`.
2. Their reads run as the database role `portal_rider_reader`. It cannot open `public.orders`; it sees `portal_rider.orders`, which holds only orders with an active delivery in that person's name, without prices or payments.
3. Each step looks up the active delivery using the signed-in person's own id. Anything else is "not found".

## Managers and staff: three locks

1. A manager can only call a short list of addresses (`ALLOWED`); anything new is refused until added.
2. Their reads run as the database role `portal_shop_reader`, which cannot open `public.orders` and sees only its own shops through the `portal_shop` views and row rules.
3. Before any change to an order, the order is looked up through that role; another shop's order is "not found".

Permissions and shops are read on every request, so removing one works at once. Row rules are not set on the shop's own `public.orders`, because the customer shop uses that table directly. The database account in `DATABASE_URL` must be allowed to create a role.

## Connecting the customer shop

Not connected yet. Base address: `/api/delivery`.

| Address | Caller | Purpose |
|---|---|---|
| `GET /areas?q=` | Browser at `SHOP_URL` | Area suggestions |
| `POST /check` `{lat,lng,area,pin,subtotal}` | Browser at `SHOP_URL` | Whether delivery is available, and the charge |
| `POST /reserve` `{key,lat,lng,area,pin,items,expected_fee}` | Shop's server | Chooses the shop and keeps the stock aside for 20 minutes |
| `POST /attach` | Shop's server | Ties the reservation to the saved order |

The last two need `Authorization: Bearer <SHOP_API_KEY>`. The shop's server must use the charge returned by `/reserve`, never one sent by the browser.

`/check` and `/reserve` return `fee` and `lines` (label, amount, reason). Show the lines before payment. Send the fee the customer saw as `expected_fee`. Then handle:

- `state: "price_changed"`: nothing was reserved. Show the new price and ask again.
- `needs_pin`: the price depends on distance. Ask for a map pin.
- `try_again`: the road distance isn't known and the owner chose not to take orders then.

## Limits

- Map pictures and place search use OpenStreetMap's free public services, meant for light use. Set `MAP_TILES_URL`, `MAP_CREDIT` and `MAP_SEARCH_URL` for a paid provider.
- The nearest shop is chosen by straight line. The price uses the road distance.
- Open-Meteo's free service is for non-commercial use only, and the public OSRM server is a demonstration without guarantees. A business needs a paid key or its own server. Open-Meteo must be named as the source.
- OpenWeather and TomTom were written from their documentation and tested with stand-ins, not with a real key.
- New orders are assigned when the portal is open or the scheduler calls it.
- Positions and notices work only while the portal is open on the phone. Tracking pauses while Google Maps is in front; there are no push notifications.
- Delivery people aren't shown an amount to collect.
- Orders without a map pin are navigated by their written address.
- Customers can't follow a delivery yet; the shop isn't connected.
- `public.stores`, made by the customer shop, is not used.
