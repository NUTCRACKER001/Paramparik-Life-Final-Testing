"""Stores (branches), per-store inventory, and stock holds.

Rules kept here:
- A whole order is allocated to the nearest active store that has EVERY item in full.
  Distance alone never routes an order: stock availability is checked first. If no
  store can fill the order it is left unassigned for a Store Admin to decide.
- The default store (is_default=1) reads its stock from product_variants.stock_qty,
  the shop's existing single source of truth. Additional stores keep their own
  rows in store_inventory.
- Units promised to a pending UPI payment attempt (state='held', expiring) or to a
  paid-but-not-yet-confirmed order (state='consumed') are subtracted from what can
  be sold, so two customers can never be promised the same units.
"""

from __future__ import annotations

import json
import math
import secrets
from typing import Any

from backend.db import _DBSession, utc_now_iso
from backend.validation import clean_bool, clean_int, clean_text, to_number


class StoreError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


# --------------------------------------------------------------------------- formatting
def format_store(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "address": row.get("address") or "",
        "city": row.get("city") or "",
        "state": row.get("state") or "",
        "pin": row.get("pin") or "",
        "phone": row.get("phone") or "",
        "hours": row.get("hours") or "",
        "lat": row.get("lat"),
        "lng": row.get("lng"),
        "active": bool(row.get("active", 1)),
        "acceptingOrders": bool(row.get("accepting_orders", 1)),
        "isDefault": bool(row.get("is_default", 0)),
        "sortOrder": int(row.get("sort_order") or 0),
        "createdAt": row.get("created_at") or "",
        "updatedAt": row.get("updated_at") or "",
    }


def list_stores(db: _DBSession, active_only: bool = True) -> list[dict[str, Any]]:
    where = "WHERE active = 1" if active_only else ""
    rows = db.fetchall(f"SELECT * FROM stores {where} ORDER BY is_default DESC, sort_order ASC, name ASC")
    return [format_store(r) for r in rows]


def get_store(db: _DBSession, store_id: str) -> dict[str, Any] | None:
    row = db.fetchone("SELECT * FROM stores WHERE id = ?", (clean_text(store_id, 80),))
    return dict(row) if row else None


def default_store(db: _DBSession) -> dict[str, Any] | None:
    row = db.fetchone("SELECT * FROM stores ORDER BY is_default DESC, sort_order ASC, name ASC LIMIT 1")
    return dict(row) if row else None


def is_default_store(db: _DBSession, store_id: str | None) -> bool:
    if not store_id:
        d = default_store(db)
        return bool(d)
    row = db.fetchone("SELECT is_default FROM stores WHERE id = ?", (store_id,))
    return bool(row and int(row.get("is_default") or 0) == 1)


# --------------------------------------------------------------------------- distance / allocation
def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def _store_distance_score(store: dict[str, Any], customer: dict[str, Any]) -> float:
    pin_c = clean_text(customer.get("pin"), 10)
    city_c = clean_text(customer.get("city"), 80).lower()
    city_s = clean_text(store.get("city"), 80).lower()
    pin_s = clean_text(store.get("pin"), 10)
    loc = customer.get("pinnedLocation") if isinstance(customer.get("pinnedLocation"), dict) else {}
    lat_d, lng_d = loc.get("lat"), loc.get("lng")
    lat_s, lng_s = store.get("lat"), store.get("lng")
    if all(isinstance(v, (int, float)) for v in (lat_d, lng_d, lat_s, lng_s)):
        return _haversine_km(float(lat_s), float(lng_s), float(lat_d), float(lng_d))
    if pin_c and pin_s and pin_c == pin_s:
        return 0.0
    if city_c and city_s and city_c == city_s:
        return 1.0
    if pin_c and pin_s and len(pin_s) >= 3 and pin_c[:3] == pin_s[:3]:
        return 2.0
    if store.get("is_default"):
        return 20.0 + float(store.get("sort_order") or 0) * 0.01
    return 50.0 + float(store.get("sort_order") or 0) * 0.01


def _items_json(raw: Any) -> list[dict[str, Any]]:
    try:
        items = json.loads(raw or "[]") if isinstance(raw, str) else raw
    except ValueError:
        items = []
    return [x for x in (items or []) if isinstance(x, dict)]


# --------------------------------------------------------------------------- stock queries
def _variant_stock(db: _DBSession, store_id: str | None, pid: str, vid: str) -> int:
    row = db.fetchone(
        """SELECT v.active_check, v.stock_qty FROM (
               SELECT CASE WHEN p.active = 1 AND v.available = 1 AND v.price IS NOT NULL THEN 1 ELSE 0 END AS active_check,
                      v.stock_qty
               FROM products p JOIN product_variants v ON v.product_id = p.id
               WHERE p.id = ? AND v.id = ?
           ) v""",
        (pid, vid),
    ) if False else db.fetchone(
        """SELECT p.active, v.available, v.price, v.stock_qty
           FROM products p JOIN product_variants v ON v.product_id = p.id
           WHERE p.id = ? AND v.id = ?""",
        (pid, vid),
    )
    if not row or not row.get("active") or not row.get("available") or row.get("price") is None:
        return 0
    if store_id is None or is_default_store(db, store_id):
        return max(0, int(row.get("stock_qty") or 0))
    inv = db.fetchone(
        "SELECT qty FROM store_inventory WHERE store_id = ? AND product_id = ? AND variant_id = ?",
        (store_id, pid, vid),
    )
    return max(0, int(inv["qty"] or 0)) if inv else 0


def held_qty(
    db: _DBSession,
    pid: str,
    vid: str,
    store_id: str | None = None,
    exclude_order_id: str | None = None,
) -> int:
    now = utc_now_iso()
    sql = (
        "SELECT COALESCE(SUM(qty), 0) AS qty FROM inventory_holds "
        "WHERE product_id = ? AND variant_id = ? "
        "AND (state = 'consumed' OR (state = 'held' AND (expires_at IS NULL OR expires_at > ?)))"
    )
    params: list[Any] = [pid, vid, now]
    if store_id is not None:
        sql += " AND store_id = ?"
        params.append(store_id)
    if exclude_order_id:
        sql += " AND order_id <> ?"
        params.append(exclude_order_id)
    row = db.fetchone(sql, params)
    return max(0, int(row["qty"] or 0)) if row else 0


def available_qty(
    db: _DBSession,
    store_id: str | None,
    pid: str,
    vid: str,
    exclude_order_id: str | None = None,
) -> int:
    sid = store_id
    if sid is None:
        d = default_store(db)
        sid = d["id"] if d else None
    if sid is None:
        return 0
    return max(0, _variant_stock(db, sid, pid, vid) - held_qty(db, pid, vid, sid, exclude_order_id))


def total_available(db: _DBSession, pid: str, vid: str, exclude_order_id: str | None = None) -> int:
    stores = list_stores(db, active_only=True)
    if not stores:
        return _variant_stock(db, None, pid, vid) - held_qty(db, pid, vid, None, exclude_order_id)
    total = 0
    for s in stores:
        total += available_qty(db, s["id"], pid, vid, exclude_order_id)
    return max(0, total)


def sellable_map(db: _DBSession) -> dict[tuple[str, str], int]:
    """{(productId, variantId): sellable units across active stores minus live/consumed holds} in a few queries."""
    store_rows = list_stores(db, active_only=True)
    if not store_rows:
        return {}
    default_id = next((s["id"] for s in store_rows if s.get("isDefault")), None)
    now = utc_now_iso()
    hold_rows = db.fetchall(
        """SELECT store_id, product_id, variant_id, COALESCE(SUM(qty), 0) AS qty FROM inventory_holds
           WHERE state = 'consumed' OR (state = 'held' AND (expires_at IS NULL OR expires_at > ?))
           GROUP BY store_id, product_id, variant_id""",
        (now,),
    )
    holds = {(r["store_id"], r["product_id"], r["variant_id"]): int(r["qty"] or 0) for r in hold_rows}
    inv_rows = db.fetchall("SELECT store_id, product_id, variant_id, qty FROM store_inventory")
    inv = {(r["store_id"], r["product_id"], r["variant_id"]): int(r["qty"] or 0) for r in inv_rows}
    var_rows = db.fetchall(
        """SELECT p.id AS pid, p.active, v.id AS vid, v.available, v.price, v.stock_qty
           FROM products p JOIN product_variants v ON v.product_id = p.id"""
    )
    out: dict[tuple[str, str], int] = {}
    for v in var_rows:
        pid, vid = v["pid"], v["vid"]
        if not v["active"] or not v["available"] or v["price"] is None:
            out[(pid, vid)] = 0
            continue
        total = 0
        for s in store_rows:
            sid = s["id"]
            qty = int(v["stock_qty"] or 0) if sid == default_id else inv.get((sid, pid, vid), 0)
            total += max(0, qty - holds.get((sid, pid, vid), 0))
        out[(pid, vid)] = max(0, total)
    return out


def allocate_store(
    db: _DBSession,
    items: list[dict[str, Any]],
    customer: dict[str, Any],
    exclude_order_id: str | None = None,
) -> dict[str, Any] | None:
    """Nearest active store that can fulfil the whole order in full, or None (hold for admin)."""
    stores = [s for s in list_stores(db, active_only=True)]
    if not stores:
        return None
    best: tuple[float, dict[str, Any]] | None = None
    for store in stores:
        if not store.get("acceptingOrders") and not store.get("isDefault"):
            continue
        ok = True
        for it in items:
            pid = clean_text(it.get("productId") or it.get("id"), 120)
            vid = clean_text(it.get("variantId"), 80)
            need = clean_int(it.get("qty"), default=0, min_val=0, max_val=100000)
            if not pid or not vid or need < 1:
                ok = False
                break
            if available_qty(db, store["id"], pid, vid, exclude_order_id) < need:
                ok = False
                break
        if not ok:
            continue
        score = _store_distance_score(store, customer or {})
        if best is None or score < best[0]:
            best = (score, store)
    return best[1] if best else None


# --------------------------------------------------------------------------- holds
def create_holds(
    db: _DBSession,
    order_id: str,
    attempt_id: str | None,
    store_id: str,
    items: list[dict[str, Any]],
    expires_at: str | None,
) -> None:
    now = utc_now_iso()
    for it in items:
        db.execute(
            """INSERT INTO inventory_holds
               (id, order_id, attempt_id, store_id, product_id, variant_id, qty, state, expires_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'held', ?, ?, ?)""",
            (
                "HLD-" + secrets.token_hex(8).upper(),
                order_id,
                attempt_id,
                store_id,
                it["productId"],
                it["variantId"],
                int(it.get("qty") or 0),
                expires_at,
                now,
                now,
            ),
        )


def release_order_holds(db: _DBSession, order_id: str, attempt_id: str | None = None, consumed_too: bool = True) -> None:
    states = "('held', 'consumed')" if consumed_too else "('held')"
    sql = f"UPDATE inventory_holds SET state = 'released', updated_at = ? WHERE order_id = ? AND state IN {states}"
    params: list[Any] = [utc_now_iso(), order_id]
    if attempt_id is not None:
        sql += " AND attempt_id = ?"
        params.append(attempt_id)
    db.execute(sql, params)


def consume_order_holds(db: _DBSession, order_id: str) -> None:
    now = utc_now_iso()
    db.execute(
        "UPDATE inventory_holds SET state = 'consumed', expires_at = NULL, updated_at = ? WHERE order_id = ? AND state = 'held'",
        (now, order_id),
    )


# --------------------------------------------------------------------------- admin CRUD / inventory
def _clean_store_payload(body: dict[str, Any], existing: dict[str, Any] | None = None) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise StoreError(400, "Invalid JSON payload.")
    cur = existing or {}

    def pick(key: str, max_len: int = 200) -> str:
        return clean_text(body[key], max_len) if key in body else (cur.get(key) or "")

    name = pick("name", 120)
    if len(name) < 2:
        raise StoreError(400, "Store name is required.")
    lat_raw = body.get("lat") if "lat" in body else cur.get("lat")
    lng_raw = body.get("lng") if "lng" in body else cur.get("lng")
    lat = to_number(lat_raw) if lat_raw not in (None, "") else None
    lng = to_number(lng_raw) if lng_raw not in (None, "") else None
    if lat is not None and not (-90 <= lat <= 90):
        raise StoreError(400, "Latitude must be between -90 and 90.")
    if lng is not None and not (-180 <= lng <= 180):
        raise StoreError(400, "Longitude must be between -180 and 180.")
    pin = pick("pin", 10).replace(" ", "")
    if pin and not pin.isdigit():
        raise StoreError(400, "Store PIN code must be digits only.")
    return {
        "name": name,
        "address": pick("address", 300),
        "city": pick("city", 80),
        "state": pick("state", 80),
        "pin": pin,
        "phone": pick("phone", 30),
        "hours": pick("hours", 120),
        "lat": lat,
        "lng": lng,
        "active": clean_bool(body["active"], default=bool(cur.get("active", 1))) if "active" in body else bool(cur.get("active", 1)),
        "accepting_orders": clean_bool(body["acceptingOrders"], default=bool(cur.get("accepting_orders", 1))) if "acceptingOrders" in body else bool(cur.get("accepting_orders", 1)),
        "sort_order": clean_int(body["sortOrder"], default=int(cur.get("sort_order") or 0), min_val=0, max_val=10000) if "sortOrder" in body else int(cur.get("sort_order") or 0),
    }


def create_store(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    vals = _clean_store_payload(body)
    sid = clean_text(body.get("id"), 60).lower().replace(" ", "-")
    if not sid:
        sid = "store-" + secrets.token_hex(3)
    if get_store(db, sid):
        raise StoreError(409, "A store with that id already exists.")
    now = utc_now_iso()
    db.execute(
        """INSERT INTO stores (id, name, address, city, state, pin, phone, hours, lat, lng,
               active, accepting_orders, is_default, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)""",
        (sid, vals["name"], vals["address"], vals["city"], vals["state"], vals["pin"], vals["phone"], vals["hours"],
         vals["lat"], vals["lng"], 1 if vals["active"] else 0, 1 if vals["accepting_orders"] else 0,
         vals["sort_order"], now, now),
    )
    return format_store(get_store(db, sid) or {})


def update_store(db: _DBSession, body: dict[str, Any], store_id: str | None = None) -> dict[str, Any]:
    sid = clean_text(store_id or body.get("id"), 60)
    existing = get_store(db, sid)
    if not existing:
        raise StoreError(404, "Store not found.")
    if existing.get("is_default") and body.get("active") is False:
        raise StoreError(400, "The default store can't be switched off.")
    vals = _clean_store_payload(body, existing)
    db.execute(
        """UPDATE stores SET name = ?, address = ?, city = ?, state = ?, pin = ?, phone = ?, hours = ?,
               lat = ?, lng = ?, active = ?, accepting_orders = ?, sort_order = ?, updated_at = ?
           WHERE id = ?""",
        (vals["name"], vals["address"], vals["city"], vals["state"], vals["pin"], vals["phone"], vals["hours"],
         vals["lat"], vals["lng"], 1 if vals["active"] else 0, 1 if vals["accepting_orders"] else 0,
         vals["sort_order"], utc_now_iso(), sid),
    )
    return format_store(get_store(db, sid) or {})


def deactivate_store(db: _DBSession, store_id: str) -> dict[str, Any]:
    existing = get_store(db, store_id)
    if not existing:
        raise StoreError(404, "Store not found.")
    if existing.get("is_default"):
        raise StoreError(400, "The default store can't be removed.")
    db.execute("UPDATE stores SET active = 0, updated_at = ? WHERE id = ?", (utc_now_iso(), existing["id"]))
    return format_store(get_store(db, existing["id"]) or {})


def inventory_rows(db: _DBSession, store_id: str | None = None) -> dict[str, Any]:
    stores = list_stores(db, active_only=True)
    if store_id:
        stores = [s for s in stores if s["id"] == store_id]
        if not stores:
            raise StoreError(404, "Store not found.")
    variants = db.fetchall(
        """SELECT p.id AS product_id, p.display_name, p.name, p.active AS product_active,
                  v.id AS variant_id, v.label, v.price, v.available, v.stock_qty
           FROM products p JOIN product_variants v ON v.product_id = p.id
           ORDER BY p.sort_order ASC, p.display_name ASC, v.sort_order ASC"""
    )
    items: list[dict[str, Any]] = []
    for s in stores:
        sid = s["id"]
        is_def = bool(s.get("isDefault"))
        extra: dict[tuple[str, str], int] = {}
        if not is_def:
            for r in db.fetchall("SELECT product_id, variant_id, qty FROM store_inventory WHERE store_id = ?", (sid,)):
                extra[(r["product_id"], r["variant_id"])] = int(r["qty"] or 0)
        for v in variants:
            pid, vid = v["product_id"], v["variant_id"]
            qty = int(v["stock_qty"] or 0) if is_def else extra.get((pid, vid), 0)
            held = held_qty(db, pid, vid, sid)
            items.append(
                {
                    "storeId": sid,
                    "productId": pid,
                    "variantId": vid,
                    "name": v["display_name"] or v["name"],
                    "label": v["label"],
                    "productActive": bool(v["product_active"]),
                    "variantAvailable": bool(v["available"]),
                    "price": v["price"],
                    "qty": qty,
                    "held": held,
                    "available": max(0, qty - held) if (v["product_active"] and v["available"] and v["price"] is not None) else 0,
                }
            )
    return {"stores": stores, "items": items}


def set_inventory(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise StoreError(400, "Invalid JSON payload.")
    sid = clean_text(body.get("storeId"), 60)
    pid = clean_text(body.get("productId"), 120)
    vid = clean_text(body.get("variantId"), 80)
    if not sid or not pid or not vid:
        raise StoreError(400, "storeId, productId and variantId are required.")
    store = get_store(db, sid)
    if not store or not store.get("active"):
        raise StoreError(404, "Store not found.")
    variant = db.fetchone(
        "SELECT id, price, available, stock_qty FROM product_variants WHERE product_id = ? AND id = ?",
        (pid, vid),
    )
    if not variant:
        raise StoreError(404, "Product variant not found.")
    if "qty" not in body:
        raise StoreError(400, "qty is required.")
    qty = clean_int(body.get("qty"), default=-1, min_val=0, max_val=100000)
    if body.get("qty") is None or str(body.get("qty")).strip() == "":
        raise StoreError(400, "qty must be a non-negative whole number.")
    held = held_qty(db, pid, vid, sid)
    if qty < held:
        raise StoreError(409, f"{held} unit(s) are currently held for pending or paid orders. Release or complete those orders first.")
    now = utc_now_iso()
    if store.get("is_default"):
        avail = 1 if (qty > 0 and variant["price"] is not None) else 0
        db.execute(
            "UPDATE product_variants SET stock_qty = ?, available = ? WHERE product_id = ? AND id = ?",
            (qty, avail, pid, vid),
        )
    else:
        existing = db.fetchone(
            "SELECT qty FROM store_inventory WHERE store_id = ? AND product_id = ? AND variant_id = ?",
            (sid, pid, vid),
        )
        if existing:
            db.execute(
                "UPDATE store_inventory SET qty = ?, updated_at = ? WHERE store_id = ? AND product_id = ? AND variant_id = ?",
                (qty, now, sid, pid, vid),
            )
        else:
            db.execute(
                "INSERT INTO store_inventory (store_id, product_id, variant_id, qty, updated_at) VALUES (?, ?, ?, ?, ?)",
                (sid, pid, vid, qty, now),
            )
    db.execute("UPDATE products SET updated_at = ? WHERE id = ?", (now, pid))
    return {"ok": True, "storeId": sid, "productId": pid, "variantId": vid, "qty": qty, "held": held, "available": max(0, qty - held)}


def deduct_from_store(db: _DBSession, store_id: str, items: list[dict[str, Any]], restore: bool = False) -> None:
    """Called when an order is confirmed (deduct) or cancelled after deduction (restore) for a non-default store."""
    if not store_id or is_default_store(db, store_id):
        return
    now = utc_now_iso()
    for it in items:
        pid, vid, qty = it.get("productId"), it.get("variantId"), int(it.get("qty") or 0)
        if not pid or not vid or qty <= 0:
            continue
        row = db.fetchone(
            "SELECT qty FROM store_inventory WHERE store_id = ? AND product_id = ? AND variant_id = ?",
            (store_id, pid, vid),
        )
        cur = int(row["qty"] or 0) if row else 0
        nxt = max(0, cur - qty) if not restore else cur + qty
        if row:
            db.execute(
                "UPDATE store_inventory SET qty = ?, updated_at = ? WHERE store_id = ? AND product_id = ? AND variant_id = ?",
                (nxt, now, store_id, pid, vid),
            )
        else:
            db.execute(
                "INSERT INTO store_inventory (store_id, product_id, variant_id, qty, updated_at) VALUES (?, ?, ?, ?, ?)",
                (store_id, pid, vid, nxt, now),
            )
