"""Order fulfilment: full order details, preparation checklist, payment records,
order status workflow, business WhatsApp order message and communication history.

Rules this module keeps:
- Viewing an order never changes stock. Stock is deducted once, when an order is
  confirmed (or moved further along), and returned once if it is cancelled.
- An order only becomes "Paid" when an admin records a payment with the bank / UPI
  transaction ID. Nothing here invents transaction IDs or marks unpaid orders as paid.
- Opening a WhatsApp link is logged as "opened", never as "sent" or "delivered".
"""

from __future__ import annotations

import hmac
import json
import math
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote

from backend.db import _DBSession, utc_now_iso
from backend.validation import clean_bool, clean_text, format_inr, to_number, validate_whatsapp_number

# --------------------------------------------------------------------------- statuses
FLOW = ["new", "confirmed", "preparing", "packed", "ready", "dispatched", "completed"]
ALL_STATUSES = FLOW + ["cancelled"]
STATUS_LABEL = {
    "new": "Pending", "confirmed": "Confirmed", "preparing": "Preparing", "packed": "Packed",
    "ready": "Ready for dispatch", "dispatched": "Dispatched", "completed": "Delivered", "cancelled": "Cancelled",
}
STOCK_STATUSES = set(FLOW[1:])            # being in any of these means stock has been taken for the order
PACKED_OR_LATER = {"packed", "ready", "dispatched", "completed"}

PAY_STATUSES = ["unpaid", "processing", "paid", "failed", "cancelled", "refunded"]
PAY_LABEL = {"unpaid": "Pending", "processing": "Processing", "paid": "Paid", "failed": "Failed",
             "cancelled": "Cancelled", "refunded": "Refunded"}
PAY_VIA = {"upi": "UPI", "credit_card": "Credit card", "debit_card": "Debit card", "netbanking": "Net banking",
           "cash": "Cash", "other": "Other"}
TXN_RE = re.compile(r"^[A-Z0-9][A-Z0-9\-_/]{5,39}$")
IST = timezone(timedelta(hours=5, minutes=30))
LOW_STOCK = 5

ACTIVITY_KINDS = {
    "status", "prepared", "unprepared", "payment_recorded", "payment_status", "note",
    "whatsapp_prepared", "whatsapp_opened", "whatsapp_copied", "whatsapp_sent", "whatsapp_dispatch_failed",
    "pdf_generated", "pdf_downloaded", "payment_attempt", "tracking",
}
CLIENT_LOGGABLE = {"whatsapp_opened", "whatsapp_copied"}   # the only kinds the browser may report


class OrderError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


# --------------------------------------------------------------------------- helpers
def _load(db: _DBSession, order_id: str) -> dict[str, Any]:
    oid = clean_text(order_id, 40)
    if not oid:
        raise OrderError(400, "orderId is required.")
    row = db.fetchone("SELECT * FROM orders WHERE order_id = ?", (oid,))
    if not row:
        raise OrderError(404, "Order not found.")
    return row


def _items(row: dict[str, Any]) -> list[dict[str, Any]]:
    try:
        items = json.loads(row.get("items_json") or "[]")
    except ValueError:
        items = []
    return items if isinstance(items, list) else []


def _prep(row: dict[str, Any]) -> dict[str, Any]:
    try:
        p = json.loads(row.get("prep_json") or "{}")
    except ValueError:
        p = {}
    return p if isinstance(p, dict) else {}


def item_key(it: dict[str, Any]) -> str:
    return f"{it.get('productId')}|{it.get('variantId')}"


def log_activity(db: _DBSession, order_id: str, kind: str, admin_id: str | None, detail: str = "") -> None:
    if kind not in ACTIVITY_KINDS:
        return
    db.execute(
        "INSERT INTO order_activity (id, order_id, at, kind, admin_id, detail) VALUES (?, ?, ?, ?, ?, ?)",
        (secrets.token_hex(8), order_id, utc_now_iso(), kind, (admin_id or "")[:60], clean_text(detail, 300)),
    )


def fmt_ist(iso: str | None) -> str:
    if not iso:
        return ""
    try:
        dt = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
    except ValueError:
        return str(iso)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(IST).strftime("%d %b %Y, %I:%M %p IST").replace(" 0", " ")


def business_whatsapp(settings: dict[str, Any]) -> dict[str, Any]:
    """Where order sheets go: BUSINESS_WHATSAPP_NUMBER env > admin setting > shop WhatsApp number."""
    env_raw = (os.environ.get("BUSINESS_WHATSAPP_NUMBER") or "").strip()
    if env_raw:
        chk = validate_whatsapp_number(env_raw, "91")
        if chk["valid"]:
            return {"number": chk["normalized"], "source": "env"}
        return {"number": "", "source": "invalid_env", "error": chk["error"]}
    for key, src in (("businessWhatsappNumber", "settings"), ("whatsappNumber", "shop")):
        val = (settings.get(key) or "").strip()
        if val:
            chk = validate_whatsapp_number(val, "91")
            if chk["valid"]:
                return {"number": chk["normalized"], "source": src}
    return {"number": "", "source": "none"}


# --------------------------------------------------------------------------- stock
def _stock_rows(db: _DBSession, items: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for it in items:
        r = db.fetchone(
            """SELECT p.display_name, p.image, v.stock_qty, v.price, v.label
               FROM products p JOIN product_variants v ON v.product_id = p.id
               WHERE p.id = ? AND v.id = ?""",
            (it.get("productId"), it.get("variantId")),
        )
        out[item_key(it)] = r or {}
    return out


def _shortages(db: _DBSession, items: list[dict[str, Any]], store_id: str | None = None) -> list[str]:
    rows = _stock_rows(db, items)
    from backend import stores as _stores

    use_other_store = bool(store_id) and not _stores.is_default_store(db, store_id)
    short = []
    for it in items:
        r = rows.get(item_key(it)) or {}
        have = int(r.get("stock_qty") or 0) if r else 0
        if r and use_other_store:
            inv = db.fetchone(
                "SELECT qty FROM store_inventory WHERE store_id = ? AND product_id = ? AND variant_id = ?",
                (store_id, it.get("productId"), it.get("variantId")),
            )
            have = int(inv["qty"] or 0) if inv else 0
        need = int(it.get("qty") or 0)
        if not r:
            short.append(f"{it.get('displayName') or it.get('name')} ({it.get('label')}) no longer exists in the catalogue")
        elif have < need:
            short.append(f"{it.get('displayName') or it.get('name')} ({it.get('label')}): need {need}, have {have}")
    return short


def _deduct(db: _DBSession, items: list[dict[str, Any]]) -> None:
    for it in items:
        v = db.fetchone("SELECT stock_qty FROM product_variants WHERE product_id = ? AND id = ?", (it["productId"], it["variantId"]))
        if not v:
            continue
        new_qty = max(0, int(v["stock_qty"] or 0) - int(it["qty"]))
        db.execute("UPDATE product_variants SET stock_qty = ?, available = ? WHERE product_id = ? AND id = ?",
                   (new_qty, 1 if new_qty > 0 else 0, it["productId"], it["variantId"]))


def _restore(db: _DBSession, items: list[dict[str, Any]]) -> None:
    for it in items:
        v = db.fetchone("SELECT stock_qty, price FROM product_variants WHERE product_id = ? AND id = ?", (it["productId"], it["variantId"]))
        if not v:
            continue
        new_qty = int(v["stock_qty"] or 0) + int(it["qty"])
        db.execute("UPDATE product_variants SET stock_qty = ?, available = ? WHERE product_id = ? AND id = ?",
                   (new_qty, 1 if (new_qty > 0 and v["price"] is not None) else 0, it["productId"], it["variantId"]))


# --------------------------------------------------------------------------- status workflow
def change_status(db: _DBSession, order_id: str, next_status: str, admin_id: str | None, adjust_stock: bool = True) -> dict[str, Any]:
    row = _load(db, order_id)
    nxt = clean_text(next_status, 20).lower()
    if nxt not in ALL_STATUSES:
        raise OrderError(400, "Choose a valid order status.")
    cur = row["status"]
    if nxt == cur:
        return row
    if cur == "completed" and nxt == "cancelled":
        raise OrderError(400, "A delivered order can't be cancelled. If money was returned, mark the payment as Refunded.")

    items = _items(row)
    deducted = bool(row.get("stock_deducted", 0))
    store_id = row.get("store_id")
    from backend import payments as _payments
    from backend import stores as _stores

    use_other_store = bool(store_id) and not _stores.is_default_store(db, store_id)
    if adjust_stock:
        if nxt in STOCK_STATUSES and not deducted:
            short = _shortages(db, items, store_id)
            if short:
                raise OrderError(409, "Not enough stock to confirm this order: " + "; ".join(short) + ". Restock first, then try again.")
            if use_other_store:
                _stores.deduct_from_store(db, store_id, items, restore=False)
            else:
                _deduct(db, items)
            # Stock has now physically left inventory for this order: its paid/pending holds are settled.
            _stores.release_order_holds(db, row["order_id"])
            deducted = True
        elif nxt == "cancelled" and deducted:
            if use_other_store:
                _stores.deduct_from_store(db, store_id, items, restore=True)
            else:
                _restore(db, items)
            deducted = False
    if nxt == "cancelled":
        _payments.cancel_order_attempts(db, row)

    prep = _prep(row)
    now = utc_now_iso()
    if nxt in PACKED_OR_LATER:      # packing means every item is ready
        for it in items:
            prep.setdefault(item_key(it), {"at": now, "by": admin_id or "", "auto": True})

    db.execute("UPDATE orders SET status = ?, stock_deducted = ?, prep_json = ?, updated_at = ? WHERE order_id = ?",
               (nxt, 1 if deducted else 0, json.dumps(prep), now, row["order_id"]))
    log_activity(db, row["order_id"], "status", admin_id, f"{STATUS_LABEL.get(cur, cur)} → {STATUS_LABEL.get(nxt, nxt)}")
    return _load(db, row["order_id"])


# --------------------------------------------------------------------------- preparation checklist
def set_prepared(db: _DBSession, body: dict[str, Any], admin_id: str | None) -> None:
    row = _load(db, body.get("orderId"))
    if row["status"] == "cancelled":
        raise OrderError(400, "This order is cancelled.")
    items = _items(row)
    prep = _prep(row)
    now = utc_now_iso()
    if clean_bool(body.get("all"), default=False):
        for it in items:
            prep.setdefault(item_key(it), {"at": now, "by": admin_id or ""})
        log_activity(db, row["order_id"], "prepared", admin_id, "All items marked prepared")
    else:
        key = clean_text(body.get("key"), 200)
        it = next((x for x in items if item_key(x) == key), None)
        if not it:
            raise OrderError(404, "That item isn't in this order.")
        want = clean_bool(body.get("prepared"), default=True)
        if not want and row["status"] in PACKED_OR_LATER:
            raise OrderError(400, "The order is already packed. Move it back to Preparing to change the checklist.")
        name = f"{it.get('displayName') or it.get('name')} ({it.get('label')}) × {it.get('qty')}"
        if want:
            prep[key] = {"at": now, "by": admin_id or ""}
            log_activity(db, row["order_id"], "prepared", admin_id, name)
        else:
            prep.pop(key, None)
            log_activity(db, row["order_id"], "unprepared", admin_id, name)
    db.execute("UPDATE orders SET prep_json = ?, updated_at = ? WHERE order_id = ?", (json.dumps(prep), now, row["order_id"]))
    if row["status"] == "confirmed" and prep:
        change_status(db, row["order_id"], "preparing", admin_id)   # stock was already taken at confirm


# --------------------------------------------------------------------------- payments
def _parse_paid_at(raw: Any) -> datetime:
    s = clean_text(raw, 40)
    if not s:
        return datetime.now(timezone.utc)
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError as exc:
        raise OrderError(400, "Enter the payment date and time.") from exc
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=IST)             # the admin types Indian time
    return dt.astimezone(timezone.utc)


def record_payment(db: _DBSession, body: dict[str, Any], admin_id: str | None) -> None:
    row = _load(db, body.get("orderId"))
    if row["status"] == "cancelled":
        raise OrderError(400, "This order is cancelled.")
    if row.get("pay_status") == "paid":
        raise OrderError(409, "A payment is already recorded for this order.")
    via = clean_text(body.get("via"), 20)
    if via not in PAY_VIA:
        raise OrderError(400, "Choose how the customer paid.")
    txn = re.sub(r"\s+", "", clean_text(body.get("txnId"), 60)).upper()
    if via != "cash":
        if not TXN_RE.match(txn):
            raise OrderError(400, "Enter the transaction ID / UTR exactly as shown on the bank or UPI statement (6–40 letters or digits).")
        dup = db.fetchone("SELECT order_id FROM orders WHERE pay_txn_id = ? AND order_id <> ?", (txn, row["order_id"]))
        if dup:
            raise OrderError(409, f"That transaction ID is already recorded on order {dup['order_id']}.")
    else:
        txn = txn if TXN_RE.match(txn or "") else ""
    amount = to_number(body.get("amount"))
    total = float(row["grand_total"] or 0)
    if amount is None or amount <= 0:
        raise OrderError(400, "Enter the amount received.")
    if amount + 0.009 < total:
        raise OrderError(400, f"The amount received ({format_inr(amount)}) is less than the order total ({format_inr(total)}). Record it only when the full amount has arrived.")
    paid_at = _parse_paid_at(body.get("paidAt"))
    now = datetime.now(timezone.utc)
    created = datetime.fromisoformat(str(row["created_at"]).replace("Z", "+00:00"))
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    if paid_at > now + timedelta(minutes=5):
        raise OrderError(400, "The payment time can't be in the future.")
    if paid_at < created - timedelta(hours=24):
        raise OrderError(400, "The payment time is more than a day before the order was placed. Check the date.")
    note = clean_text(body.get("note"), 200)
    paid_iso = paid_at.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    db.execute(
        """UPDATE orders SET pay_status = 'paid', pay_via = ?, pay_txn_id = ?, pay_amount = ?, pay_at = ?,
               pay_verified_by = ?, pay_note = ?, updated_at = ? WHERE order_id = ?""",
        (via, txn or None, round(amount, 2), paid_iso, admin_id or "", note, utc_now_iso(), row["order_id"]),
    )
    log_activity(db, row["order_id"], "payment_recorded", admin_id,
                 f"{PAY_VIA[via]} {format_inr(amount)}" + (f" · {txn}" if txn else ""))
    from backend import payments as _payments

    _payments.sync_admin_recorded_payment(db, row, via, txn, round(amount, 2), paid_iso, admin_id)


def set_payment_status(db: _DBSession, body: dict[str, Any], admin_id: str | None) -> None:
    row = _load(db, body.get("orderId"))
    nxt = clean_text(body.get("status"), 20)
    cur = row.get("pay_status") or "unpaid"
    if nxt == "paid":
        raise OrderError(400, "Use “Record payment” with the transaction ID to mark an order as paid.")
    if nxt not in PAY_STATUSES:
        raise OrderError(400, "Choose a valid payment status.")
    if nxt == cur:
        return
    reason = clean_text(body.get("reason"), 200)
    if nxt == "refunded" and cur != "paid":
        raise OrderError(400, "Only a paid order can be refunded.")
    if nxt in ("failed", "cancelled", "refunded") and not reason:
        raise OrderError(400, "Add a short reason.")
    if cur in ("paid", "refunded") and nxt not in ("refunded",) and not reason:
        raise OrderError(400, "Add a reason for changing a recorded payment.")
    if nxt == "refunded":
        db.execute("UPDATE orders SET pay_status = 'refunded', pay_note = ?, updated_at = ? WHERE order_id = ?",
                   (reason, utc_now_iso(), row["order_id"]))
    elif cur == "paid":   # undoing a payment entered by mistake clears its details
        db.execute(
            """UPDATE orders SET pay_status = ?, pay_via = NULL, pay_txn_id = NULL, pay_amount = NULL, pay_at = NULL,
                   pay_verified_by = NULL, pay_note = ?, updated_at = ? WHERE order_id = ?""",
            (nxt, reason, utc_now_iso(), row["order_id"]),
        )
    else:
        db.execute("UPDATE orders SET pay_status = ?, pay_note = ?, updated_at = ? WHERE order_id = ?",
                   (nxt, reason or row.get("pay_note"), utc_now_iso(), row["order_id"]))
    log_activity(db, row["order_id"], "payment_status", admin_id,
                 f"{PAY_LABEL.get(cur, cur)} → {PAY_LABEL[nxt]}" + (f" ({reason})" if reason else ""))
    from backend import payments as _payments

    _payments.sync_admin_payment_status(db, row, nxt, reason, admin_id)


def set_note(db: _DBSession, body: dict[str, Any], admin_id: str | None) -> None:
    row = _load(db, body.get("orderId"))
    note = clean_text(body.get("note"), 1000)
    db.execute("UPDATE orders SET admin_note = ?, updated_at = ? WHERE order_id = ?", (note, utc_now_iso(), row["order_id"]))
    log_activity(db, row["order_id"], "note", admin_id, "Private note updated")


# --------------------------------------------------------------------------- full detail
def order_detail(db: _DBSession, order_id: str, settings: dict[str, Any]) -> dict[str, Any]:
    row = _load(db, order_id)
    items = _items(row)
    prep = _prep(row)
    stock = _stock_rows(db, items)
    deducted = bool(row.get("stock_deducted", 0))
    status = row["status"]
    lines = []
    restock = []
    for it in items:
        key = item_key(it)
        r = stock.get(key) or {}
        qty = int(it.get("qty") or 0)
        inv: dict[str, Any]
        if not r:
            inv = {"state": "missing"}
        elif status == "cancelled":
            inv = {"state": "cancelled", "onHand": int(r.get("stock_qty") or 0)}
        elif status == "completed":
            inv = {"state": "done", "onHand": int(r.get("stock_qty") or 0)}
        else:
            on_hand = int(r.get("stock_qty") or 0)
            available = on_hand + qty if deducted else on_hand      # stock already taken for this order counts as its own
            after = available - qty
            short = max(0, qty - available)
            state = "short" if short else ("low" if after <= LOW_STOCK else "ok")
            inv = {"state": state, "onHand": on_hand, "available": available, "after": after, "short": short, "reserved": deducted}
            if state in ("short", "low"):
                restock.append({"name": it.get("displayName") or it.get("name"), "label": it.get("label"), "after": after, "short": short})
        p = prep.get(key)
        lines.append({**it, "key": key, "image": r.get("image") if r else None, "inventory": inv,
                      "prepared": bool(p), "preparedAt": (p or {}).get("at"), "preparedBy": (p or {}).get("by")})
    done = sum(1 for x in lines if x["prepared"])
    activity = db.fetchall("SELECT at, kind, admin_id, detail FROM order_activity WHERE order_id = ? ORDER BY at DESC LIMIT 100", (row["order_id"],))
    cust = json.loads(row.get("customer_json") or "{}")
    return {
        "order": {
            "orderId": row["order_id"], "status": status, "statusLabel": STATUS_LABEL.get(status, status),
            "mode": row["mode"], "createdAt": row["created_at"], "createdAtIST": fmt_ist(row["created_at"]), "updatedAt": row["updated_at"],
            "customer": cust, "items": lines,
            "subtotal": row["subtotal"], "savings": row["savings"], "deliveryCharge": row["delivery_charge"],
            "deliveryKnown": bool(row["delivery_known"]), "grandTotal": row["grand_total"], "discount": 0,
            "stockDeducted": deducted, "adminNote": row.get("admin_note") or "",
            "storeId": row.get("store_id") or "", "courier": row.get("courier") or "", "trackingId": row.get("tracking_id") or "",
            "whatsappDispatched": bool(row.get("whatsapp_dispatched", 0)),
            "checkout": {"method": row["payment_method"], "customerRef": row.get("payment_ref") or ""},
            "payment": {
                "status": row.get("pay_status") or "unpaid", "statusLabel": PAY_LABEL.get(row.get("pay_status") or "unpaid"),
                "via": row.get("pay_via") or "", "viaLabel": PAY_VIA.get(row.get("pay_via") or "", ""),
                "txnId": row.get("pay_txn_id") or "", "amount": row.get("pay_amount"), "at": row.get("pay_at") or "",
                "atIST": fmt_ist(row.get("pay_at")), "verifiedBy": row.get("pay_verified_by") or "", "note": row.get("pay_note") or "",
            },
        },
        "prep": {"total": len(lines), "prepared": done, "units": sum(int(x.get("qty") or 0) for x in lines), "done": bool(lines) and done == len(lines)},
        "restock": restock,
        "activity": [{**a, "atIST": fmt_ist(a["at"])} for a in activity],
        "flow": [{"key": k, "label": STATUS_LABEL[k]} for k in FLOW],
        "whatsapp": business_whatsapp(settings),
    }


# --------------------------------------------------------------------------- WhatsApp order message
def build_order_message(d: dict[str, Any], settings: dict[str, Any]) -> str:
    o = d["order"]
    c = o["customer"] or {}
    pay = o["payment"]
    L = ["*PARAMPARIK LIFE — NEW ORDER*", "", f"*Order ID:* #{o['orderId']}", f"*Placed:* {o['createdAtIST']}", f"*Mode:* {o['mode']}", ""]
    L.append("*CUSTOMER DETAILS*")
    L.append(f"Name: {c.get('name', '')}")
    if c.get("phone"):
        L.append(f"Phone: +91 {c['phone']}")
    if o["mode"] == "Home Delivery":
        addr = ", ".join(x for x in [c.get("flat"), c.get("address"), c.get("area"), c.get("city")] if x)
        L.append(f"Address: {addr}")
        if c.get("state") or c.get("pin"):
            L.append(f"{c.get('state', '')} – {c.get('pin', '')}".strip(" –"))
        pin = c.get("pinnedLocation") or {}
        if isinstance(pin, dict) and pin.get("mapsUrl"):
            L.append(f"Map pin: {pin['mapsUrl']}")
    L += ["", "*ORDER ITEMS*"]
    for i, it in enumerate(o["items"], 1):
        L.append(f"{i}. {it.get('displayName') or it.get('name')} — {it.get('label')}")
        L.append(f"   Quantity: {it.get('qty')} × {format_inr(it.get('unitPrice') or 0)} = {format_inr(it.get('lineTotal') or 0)}")
    L += ["", "*PAYMENT DETAILS*", f"Subtotal: {format_inr(o['subtotal'] or 0)}"]
    if o["mode"] == "Store Pickup":
        L.append("Delivery: Store pickup")
    elif o["deliveryKnown"]:
        L.append("Delivery: " + ("Free" if not o["deliveryCharge"] else format_inr(o["deliveryCharge"])))
    else:
        L.append("Delivery: To be confirmed")
    L.append(f"*Total: {format_inr(o['grandTotal'] or 0)}*" + ("" if o["deliveryKnown"] else " (excluding delivery)"))
    method = PAY_VIA.get(pay["via"]) if pay["via"] else ("UPI" if o["checkout"]["method"] == "upi" else "Pay later")
    L.append(f"Payment Method: {method}")
    if pay["status"] == "paid":
        L.append(f"Payment Status: Paid{(' · Txn ' + pay['txnId']) if pay['txnId'] else ''}")
    else:
        L.append(f"Payment Status: {pay['statusLabel']} — not yet verified")
    L += ["", f"*ORDER STATUS:* {o['statusLabel']}", "",
          f"*PREPARATION* ({d['prep']['prepared']}/{d['prep']['total']} items ready, {d['prep']['units']} units)"]
    for it in o["items"]:
        L.append(f"{'[x]' if it['prepared'] else '[ ]'} {it.get('displayName') or it.get('name')} {it.get('label')} × {it.get('qty')}")
    if c.get("instructions"):
        L += ["", f"*Customer notes:* {c['instructions']}"]
    L += ["", "Please prepare the above order.", "", "Thank you.", "PARAMPARIK LIFE"]
    if settings.get("contactPhone"):
        L.append(f"Contact: {settings['contactPhone']}")
    return "\n".join(L)


def whatsapp_links(number: str, text: str) -> dict[str, str]:
    t = quote(text, safe="")
    return {"url": f"https://wa.me/{number}?text={t}", "webUrl": f"https://web.whatsapp.com/send?phone={number}&text={t}",
            "appUrl": f"whatsapp://send?phone={number}&text={t}"}


def pdf_file_name(order_id: str) -> str:
    return "Paramparik-Life-Order-" + re.sub(r"[^A-Za-z0-9-]", "", order_id or "order") + ".pdf"


# --------------------------------------------------------------------------- tracking (customer: order ID + mobile number)
_PAY_PUBLIC = {"paid": "PAID", "refunded": "REFUNDED", "failed": "FAILED", "cancelled": "CANCELLED"}


def _portal(db: _DBSession, read: Any, otherwise: Any) -> Any:
    """Runs a read of the Admin Portal's own tables in the shared database. Without them (or without the right to read them) there is simply no answer."""
    if db.mode != "postgres":
        return otherwise
    db.execute("SAVEPOINT portal_read")
    try:
        out = read()
    except Exception:
        db.execute("ROLLBACK TO SAVEPOINT portal_read")
        out = otherwise
    db.execute("RELEASE SAVEPOINT portal_read")
    return out


def _courier(db: _DBSession, row: dict[str, Any]) -> tuple[str, str]:
    """Courier and tracking ID as entered by staff."""
    courier, tracking = row.get("courier") or "", row.get("tracking_id") or ""
    if tracking:
        return courier, tracking
    meta = _portal(db, lambda: db.fetchone("SELECT courier, tracking_id FROM portal.order_meta WHERE order_id = ?", (row["order_id"],)), None) or {}
    return meta.get("courier") or courier, meta.get("tracking_id") or ""


def _km(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Distance in a straight line."""
    la, lb = math.radians(a[0]), math.radians(b[0])
    h = math.sin((lb - la) / 2) ** 2 + math.cos(la) * math.cos(lb) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 12742 * math.asin(min(1.0, math.sqrt(h)))


def _point(lat: Any, lng: Any) -> tuple[float, float] | None:
    try:
        p = (float(lat), float(lng))
    except (TypeError, ValueError):
        return None
    return p if all(map(math.isfinite, p)) and abs(p[0]) <= 90 and abs(p[1]) <= 180 and p != (0.0, 0.0) else None


FRESH_S = 5 * 60           # an older position says where the delivery partner was, not when they will arrive
PROBLEMS = ("customer_unavailable", "address_issue", "failed")


def _eta(points: list[tuple[float, tuple[float, float]]], home: tuple[float, float]) -> list[int] | None:
    """Minutes left, as a range, from how fast this trip has really been getting closer in the last minutes. No movement, no guess."""
    if len(points) < 2:
        return None
    (t0, first), (t1, last) = points[0], points[-1]
    minutes, closer, left = (t1 - t0) / 60, _km(first, home) - _km(last, home), _km(last, home)
    if minutes < 2 or closer < 0.15 or closer / minutes < 0.05:
        return None
    raw = left / (closer / minutes)
    if raw > 120:
        return None
    low = max(5, int(raw // 5) * 5)
    return [low, max(low + 5, int(math.ceil(raw * 1.4 / 5)) * 5)]


def _delivery(db: _DBSession, row: dict[str, Any]) -> dict[str, Any]:
    """The trip of our own delivery person, if one carries this order: its step, and its position while the trip is open.
    Never who they are, what they or the shop noted, or where they were before or after the trip."""
    out: dict[str, Any] = {"step": "", "startedAt": "", "startedAtIST": "", "live": None}
    if row["status"] not in ("dispatched", "completed") or row["mode"] == "Store Pickup":
        return out
    d = _portal(db, lambda: db.fetchone("SELECT id, status, active FROM portal.deliveries WHERE order_id = ? ORDER BY active DESC, id DESC LIMIT 1", (row["order_id"],)), None)
    if not d or (row["status"] == "dispatched" and not d["active"]) or (row["status"] == "completed" and d["status"] != "delivered"):
        return out
    trip = _portal(db, lambda: db.fetchone("SELECT id, started_at, ended_at, last_lat, last_lng, last_at FROM portal.delivery_trips WHERE delivery_id = ? ORDER BY id DESC LIMIT 1", (d["id"],)), None)
    if trip:
        out["startedAt"] = datetime.fromtimestamp(int(trip["started_at"]) / 1000, timezone.utc).isoformat()
        out["startedAtIST"] = fmt_ist(out["startedAt"])
    if row["status"] == "completed":
        return out
    out["step"] = "problem" if d["status"] in PROBLEMS else d["status"] if d["status"] in ("out", "arrived") else ""
    if d["status"] in PROBLEMS:
        out["problem"] = d["status"]
    spot = _point(trip["last_lat"], trip["last_lng"]) if trip and not trip["ended_at"] and trip["last_at"] else None
    if not spot or not out["step"] or out["step"] == "problem":
        return out
    try:
        pin = json.loads(row.get("customer_json") or "{}").get("pinnedLocation") or {}
        home = _point(pin.get("lat"), pin.get("lng"))
    except (ValueError, AttributeError):
        home = None
    now = datetime.now(timezone.utc).timestamp()
    age = max(0, int(now - int(trip["last_at"]) / 1000))
    live: dict[str, Any] = {"lat": spot[0], "lng": spot[1], "ageSeconds": age, "at": int(trip["last_at"]), "home": None, "km": None, "etaMinutes": None}
    if home:
        live["home"] = {"lat": home[0], "lng": home[1]}
        live["km"] = round(_km(spot, home), 2)
        if age <= FRESH_S and out["step"] == "out":
            since = int((now - 12 * 60) * 1000)
            pts = _portal(db, lambda: db.fetchall("SELECT at, lat, lng FROM portal.delivery_points WHERE trip_id = ? AND at >= ? ORDER BY id", (trip["id"], since)), None) or []
            path = [(int(p["at"]) / 1000, (float(p["lat"]), float(p["lng"]))) for p in pts]
            live["etaMinutes"] = _eta([*path, (int(trip["last_at"]) / 1000, spot)], home)
    out["live"] = live
    return out


def track_order(db: _DBSession, order_id: Any, phone: Any) -> dict[str, Any]:
    """What the customer may see of their own order, once order number and mobile number match: progress, payment state, contents,
    the address it goes to and the position of a delivery that is under way. Never names, staff notes or the full phone number."""
    oid = clean_text(order_id, 40).upper()
    digits = re.sub(r"\D", "", str(phone or ""))[-10:]
    row = db.fetchone("SELECT * FROM orders WHERE order_id = ?", (oid,)) if oid else None
    saved = re.sub(r"\D", "", (row or {}).get("customer_phone") or "")[-10:]
    if not row or len(digits) != 10 or not hmac.compare_digest(digits, saved):
        raise OrderError(404, "We couldn't find an order with that order number and mobile number.")   # same answer for either
    status, pay = row["status"], (row.get("pay_status") or "unpaid").lower()
    items = _items(row)
    courier, tracking = _courier(db, row)
    events = [{"at": row["created_at"], "atIST": fmt_ist(row["created_at"]), "label": "Order placed", "detail": ""}]
    reached = {"new": events[0]}          # when each status was last reached; the Admin Portal adds a private note after " · ", which stays private
    keys = {v: k for k, v in STATUS_LABEL.items() if k != "new"}
    for a in db.fetchall("SELECT at, detail FROM order_activity WHERE order_id = ? AND kind = 'status' ORDER BY at ASC", (row["order_id"],)):
        label = (a.get("detail") or "").split("→")[-1].split(" · ")[0].strip() or "Updated"
        events.append({"at": a["at"], "atIST": fmt_ist(a["at"]), "label": label, "detail": ""})
        if label in keys:
            reached[keys[label]] = events[-1]
    try:
        cust = json.loads(row.get("customer_json") or "{}")
    except ValueError:
        cust = {}
    pickup = row["mode"] == "Store Pickup"
    part = lambda *names: ", ".join(str(cust.get(n)).strip() for n in names if cust.get(n))   # noqa: E731
    address = [] if pickup else [x for x in (part("flat", "address"), part("area", "city"), " – ".join(x for x in (part("state"), part("pin")) if x)) if x]
    ids = sorted({it.get("productId") for it in items if it.get("productId")})
    marks = ", ".join("?" for _ in ids)
    images = {p["id"]: p.get("image") or "" for p in db.fetchall(f"SELECT id, image FROM products WHERE id IN ({marks})", tuple(ids))} if ids else {}
    # A UPI payment that failed, ran out of time or was cancelled leaves the order unpaid; say so instead of "still waiting".
    from backend import payments as _payments

    attempt = _payments._attempt_for_order(db, row) if pay not in ("paid", "refunded") and row["payment_method"] == "upi" else None
    tried = _payments._state_for(row, attempt) if attempt else ""
    return {
        "orderId": row["order_id"], "status": status, "statusLabel": STATUS_LABEL.get(status, status),
        "paymentAttemptStatus": tried, "paymentAttemptReason": (attempt.get("failure_reason") or "") if tried in ("FAILED", "EXPIRED", "CANCELLED") else "",
        "payMethod": row["payment_method"], "payStatus": _PAY_PUBLIC.get(pay, "PENDING"), "payStatusLabel": PAY_LABEL.get(pay, "Pending"),
        "paymentVerified": pay == "paid",
        "courier": courier, "trackingId": tracking, "mode": row["mode"],
        "items": [{"name": it.get("displayName") or it.get("name") or "", "label": it.get("label") or "", "qty": int(it.get("qty") or 0),
                   "image": images.get(it.get("productId"), ""), "unitPrice": it.get("unitPrice"), "lineTotal": it.get("lineTotal")} for it in items],
        "address": address, "stages": {k: {"at": e["at"], "atIST": e["atIST"]} for k, e in reached.items()}, "delivery": _delivery(db, row),
        "subtotal": row["subtotal"], "deliveryCharge": row["delivery_charge"], "deliveryKnown": bool(row["delivery_known"]), "grandTotal": row["grand_total"],
        "createdAt": row["created_at"], "createdAtIST": fmt_ist(row["created_at"]), "updatedAt": row["updated_at"], "events": events,
    }


def set_tracking(db: _DBSession, body: dict[str, Any], admin_id: str | None) -> dict[str, Any]:
    """Admin updates courier / tracking reference shown on the customer tracking page."""
    row = _load(db, body.get("orderId") or body.get("id"))
    courier = clean_text(body.get("courier") if "courier" in body else (row.get("courier") or ""), 80)
    tracking_id = clean_text(body.get("trackingId") if "trackingId" in body else (row.get("tracking_id") or ""), 80)
    now = utc_now_iso()
    db.execute("UPDATE orders SET courier = ?, tracking_id = ?, updated_at = ? WHERE order_id = ?", (courier, tracking_id, now, row["order_id"]))
    detail = " · ".join(x for x in [courier, tracking_id] if x) or "Tracking details cleared"
    log_activity(db, row["order_id"], "tracking", admin_id, detail)
    return _load(db, row["order_id"])
