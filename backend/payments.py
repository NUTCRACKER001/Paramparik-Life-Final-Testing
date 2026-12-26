"""UPI payment attempts, the customer payment-status state machine, and gateway webhook verification.

Rules this module keeps:
- A customer clicking "Pay with UPI app" locks one *pending* payment attempt for the order
  and holds the stock at the store that will fulfil it, until the attempt expires.
- Nothing the customer's browser sends can mark an order PAID. An attempt only becomes
  paid through (a) a correctly signed payment-gateway webhook, or (b) an authenticated
  Store Admin recording the verified transaction (backend.orders.record_payment).
- Expired / failed / cancelled attempts release their holds immediately.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import math
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote

from backend import stores
from backend.db import _DBSession, utc_now_iso
from backend.validation import clean_int, clean_text, format_inr, is_valid_upi_vpa, to_number

# Customer-facing payment states (the only values the /transaction page reacts to).
PENDING = "PENDING"
PAID = "PAID"
FAILED = "FAILED"
EXPIRED = "EXPIRED"
CANCELLED = "CANCELLED"

DEFAULT_TTL_SECONDS = 300            # 5 minutes to complete the UPI payment
MAX_TTL_SECONDS = 1800
WEBHOOK_HEADER = "X-Payment-Signature"


class PaymentError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


# --------------------------------------------------------------------------- time helpers
def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _parse_iso(raw: Any) -> datetime | None:
    s = clean_text(raw, 40)
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def attempt_ttl_seconds() -> int:
    raw = os.environ.get("PAYMENT_ATTEMPT_TTL_SECONDS", "")
    ttl = clean_int(raw, default=DEFAULT_TTL_SECONDS, min_val=30, max_val=MAX_TTL_SECONDS) if raw else DEFAULT_TTL_SECONDS
    return ttl


# --------------------------------------------------------------------------- phone / privacy
def _ten_digits(raw: Any) -> str:
    digits = "".join(ch for ch in str(raw or "") if ch.isdigit())
    if len(digits) > 10 and digits.startswith("91"):
        digits = digits[-10:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    return digits


def phone_matches(row: dict[str, Any], raw_phone: Any) -> bool:
    entered = _ten_digits(raw_phone)
    stored = _ten_digits(row.get("customer_phone"))
    return bool(entered and stored and len(entered) == 10 and hmac.compare_digest(entered, stored))


def _require_phone(row: dict[str, Any], raw_phone: Any) -> None:
    if not phone_matches(row, raw_phone):
        raise PaymentError(403, "We couldn't match that order ID and mobile number.")


# --------------------------------------------------------------------------- UPI intent
def build_upi_uri(vpa: str, payee_name: str, amount: float, ref: str, note: str = "", merchant_code: str = "") -> str:
    """Standard NPCI UPI deep link. No app-specific scheme guessing: the OS/browser lets the customer pick."""
    params = [
        ("pa", clean_text(vpa, 120)),
        ("pn", clean_text(payee_name, 80) or "Paramparik Life"),
        ("am", f"{float(amount):.2f}"),
        ("cu", "INR"),
        ("tr", clean_text(ref, 35).replace("-", "")),
        ("tn", clean_text(note, 50)),
    ]
    if merchant_code:
        params.append(("mc", clean_text(merchant_code, 4)))
    return "upi://pay?" + "&".join(f"{k}={quote(str(v), safe='')}" for k, v in params)


# --------------------------------------------------------------------------- loading
def _order(db: _DBSession, order_id: str) -> dict[str, Any]:
    oid = clean_text(order_id, 40)
    if not oid:
        raise PaymentError(400, "orderId is required.")
    row = db.fetchone("SELECT * FROM orders WHERE order_id = ?", (oid,))
    if not row:
        raise PaymentError(404, "Order not found.")
    return row


def _attempt(db: _DBSession, attempt_id: str | None) -> dict[str, Any] | None:
    aid = clean_text(attempt_id, 60)
    if not aid:
        return None
    return db.fetchone("SELECT * FROM payment_attempts WHERE id = ?", (aid,))


def _latest_attempt(db: _DBSession, order_id: str) -> dict[str, Any] | None:
    return db.fetchone(
        "SELECT * FROM payment_attempts WHERE order_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
        (order_id,),
    )


def _attempt_for_order(db: _DBSession, row: dict[str, Any]) -> dict[str, Any] | None:
    return _attempt(db, row.get("payment_attempt_id")) or _latest_attempt(db, row["order_id"])


def _items(row: dict[str, Any]) -> list[dict[str, Any]]:
    try:
        items = json.loads(row.get("items_json") or "[]")
    except ValueError:
        items = []
    return [x for x in (items or []) if isinstance(x, dict)]


def _customer(row: dict[str, Any]) -> dict[str, Any]:
    try:
        cust = json.loads(row.get("customer_json") or "{}")
    except ValueError:
        cust = {}
    return cust if isinstance(cust, dict) else {}


# --------------------------------------------------------------------------- expiry / closing
def _expire_attempt(db: _DBSession, attempt: dict[str, Any], reason: str = "Payment window expired") -> None:
    now = utc_now_iso()
    db.execute(
        "UPDATE payment_attempts SET status = 'expired', failure_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
        (reason, now, attempt["id"]),
    )
    db.execute(
        "UPDATE payments SET status = 'expired', updated_at = ? WHERE attempt_id = ? AND status = 'pending'",
        (now, attempt["id"]),
    )
    stores.release_order_holds(db, attempt["order_id"], attempt["id"], consumed_too=False)


def _cancel_attempt_row(db: _DBSession, attempt: dict[str, Any], reason: str = "Cancelled by customer") -> None:
    now = utc_now_iso()
    db.execute(
        "UPDATE payment_attempts SET status = 'cancelled', failure_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
        (reason, now, attempt["id"]),
    )
    db.execute(
        "UPDATE payments SET status = 'cancelled', updated_at = ? WHERE attempt_id = ? AND status = 'pending'",
        (now, attempt["id"]),
    )
    stores.release_order_holds(db, attempt["order_id"], attempt["id"], consumed_too=False)


def expire_stale(db: _DBSession, order_id: str | None = None) -> int:
    """Expire pending attempts whose payment window has passed and free their holds."""
    now = _now()
    sql = "SELECT * FROM payment_attempts WHERE status = 'pending'"
    params: list[Any] = []
    if order_id:
        sql += " AND order_id = ?"
        params.append(order_id)
    count = 0
    for a in db.fetchall(sql, params):
        exp = _parse_iso(a.get("expires_at"))
        if exp is not None and exp <= now:
            _expire_attempt(db, a)
            count += 1
    return count


# --------------------------------------------------------------------------- attempt creation
def _format_attempt(row: dict[str, Any], state: str, *, ttl: int | None = None, settings: dict[str, Any] | None = None) -> dict[str, Any]:
    exp = _parse_iso(row.get("expires_at"))
    remaining = max(0, int(math.ceil((exp - _now()).total_seconds()))) if exp else 0
    s = settings or {}
    return {
        "orderId": row["order_id"],
        "attemptId": row["id"],
        "amount": round(float(row.get("amount") or 0), 2),
        "status": row.get("status") or "pending",
        "paymentStatus": state,
        "upiUri": row.get("upi_uri") or "",
        "upiVpa": s.get("upiVpa") or "",
        "payeeName": s.get("upiPayeeName") or "Paramparik Life",
        "expiresAt": row.get("expires_at") or "",
        "expiresInSeconds": remaining or (ttl if ttl is not None else attempt_ttl_seconds()),
        "remainingSeconds": remaining,
        "storeId": row.get("store_id") or "",
    }


def _stock_failure_message(db: _DBSession, items: list[dict[str, Any]]) -> str:
    for it in items:
        pid, vid = it.get("productId") or it.get("id"), it.get("variantId")
        need = int(it.get("qty") or 0)
        have = stores.total_available(db, pid, vid)
        if have < need:
            name = it.get("displayName") or it.get("name") or pid
            return f"Only {have} unit(s) of {name} ({it.get('label') or vid}) are available right now. Please edit your order and try again."
    return "Some items in your order are no longer available in the requested quantity. Please edit your order and try again."


def create_attempt(db: _DBSession, order_id: str, phone: Any, settings: dict[str, Any]) -> dict[str, Any]:
    """Lock a pending payment attempt for this order (idempotent while one is still live)."""
    row = _order(db, order_id)
    _require_phone(row, phone)
    if row["status"] == "cancelled":
        raise PaymentError(409, "This order was cancelled. Please place a new order.")
    if row.get("pay_status") == "paid":
        return {**_format_attempt(_attempt_for_order(db, row) or {"order_id": row["order_id"], "id": "", "amount": row["grand_total"]}, PAID, settings=settings), "alreadyPaid": True}
    if row["payment_method"] != "upi":
        raise PaymentError(400, "This order is set to pay later, not UPI.")

    vpa = clean_text(settings.get("upiVpa"), 120)
    if not vpa or not is_valid_upi_vpa(vpa):
        raise PaymentError(400, "UPI payment isn't configured yet. Please choose Pay later or contact us on WhatsApp.")

    expire_stale(db, row["order_id"])
    existing = _attempt_for_order(db, row)
    if existing and existing["status"] == "pending":
        if _parse_iso(existing.get("expires_at")) and _parse_iso(existing.get("expires_at")) > _now():
            return _format_attempt(existing, PENDING, settings=settings)

    items = _items(row)
    customer = _customer(row)
    store = stores.allocate_store(db, items, customer)
    if not store:
        raise PaymentError(409, _stock_failure_message(db, items))

    ttl = attempt_ttl_seconds()
    now_dt = _now()
    expires_at = _iso(now_dt + timedelta(seconds=ttl))
    now = _iso(now_dt)
    attempt_id = "PAY-" + secrets.token_hex(6).upper()
    amount = round(float(row["grand_total"] or 0), 2)
    note = f"Order {row['order_id']}"
    upi_uri = build_upi_uri(
        vpa,
        settings.get("upiPayeeName") or "Paramparik Life",
        amount,
        attempt_id,
        note,
        clean_text(settings.get("upiMerchantCode"), 4),
    )
    db.execute(
        """INSERT INTO payment_attempts
           (id, order_id, amount, status, provider, ref, upi_uri, store_id, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, 'pending', 'upi', ?, ?, ?, ?, ?, ?)""",
        (attempt_id, row["order_id"], amount, attempt_id.replace("-", ""), upi_uri, store["id"], expires_at, now, now),
    )
    db.execute(
        """INSERT INTO payments (id, order_id, attempt_id, amount, method, status, provider, raw_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'upi', 'pending', 'upi_manual', '{}', ?, ?)""",
        ("PMT-" + secrets.token_hex(6).upper(), row["order_id"], attempt_id, amount, now, now),
    )
    stores.create_holds(db, row["order_id"], attempt_id, store["id"], items, expires_at)
    db.execute(
        "UPDATE orders SET payment_attempt_id = ?, store_id = ?, updated_at = ? WHERE order_id = ?",
        (attempt_id, store["id"], now, row["order_id"]),
    )
    created = _attempt(db, attempt_id) or {}
    return _format_attempt(created, PENDING, ttl=ttl, settings=settings)


def cancel_attempt(db: _DBSession, order_id: str, phone: Any, attempt_id: str | None = None) -> dict[str, Any]:
    row = _order(db, order_id)
    _require_phone(row, phone)
    a = _attempt(db, attempt_id) if attempt_id else _attempt_for_order(db, row)
    if a and a["order_id"] == row["order_id"] and a["status"] == "pending":
        _cancel_attempt_row(db, a)
        a = _attempt(db, a["id"])
    state = _state_for(row, a)
    return {"orderId": row["order_id"], "attemptId": a["id"] if a else "", "paymentStatus": state, "payStatus": row.get("pay_status") or "unpaid"}


# --------------------------------------------------------------------------- status
def _state_for(row: dict[str, Any], attempt: dict[str, Any] | None) -> str:
    pay = (row.get("pay_status") or "unpaid").lower()
    if pay in ("paid", "refunded"):
        return PAID
    if attempt:
        st = (attempt.get("status") or "pending").lower()
        if st == "paid":
            return PAID
        if st == "failed":
            return FAILED
        if st == "expired":
            return EXPIRED
        if st == "cancelled":
            return CANCELLED
        exp = _parse_iso(attempt.get("expires_at"))
        if exp is not None and exp <= _now():
            return EXPIRED
        return PENDING
    if pay == "failed":
        return FAILED
    return PENDING


def payment_status(db: _DBSession, order_id: str, phone: Any) -> dict[str, Any]:
    """Public, phone-verified status of an order's payment. Read-only except expiring stale attempts."""
    row = _order(db, order_id)
    _require_phone(row, phone)
    expire_stale(db, row["order_id"])
    row = _order(db, order_id)  # reload after expiry updates
    attempt = _attempt_for_order(db, row)
    state = _state_for(row, attempt)
    pay = (row.get("pay_status") or "unpaid").lower()
    exp = _parse_iso(attempt.get("expires_at")) if attempt else None
    remaining = max(0, int(math.ceil((exp - _now()).total_seconds()))) if exp else 0
    paid = state == PAID
    if paid and pay == "unpaid":
        # attempt marked paid but order not yet synchronised (defensive; should not happen)
        state = PENDING
    return {
        "orderId": row["order_id"],
        "paymentStatus": state,
        "payStatus": pay,
        "attemptId": attempt["id"] if attempt else "",
        "amount": round(float(row["grand_total"] or 0), 2),
        "expiresAt": attempt.get("expires_at") if attempt else "",
        "remainingSeconds": remaining if state == PENDING else 0,
        "orderStatus": row["status"],
        "whatsappDispatched": bool(row.get("whatsapp_dispatched", 0)),
        "verifiedBy": row.get("pay_verified_by") or "",
        "verificationMethod": (attempt or {}).get("verification_method") or "",
        "txnId": (row.get("pay_txn_id") or "") if paid else "",
        "paidAt": row.get("pay_at") or "" if paid else "",
        "reason": (attempt or {}).get("failure_reason") or "" if state in (FAILED, EXPIRED, CANCELLED) else "",
    }


# --------------------------------------------------------------------------- marking paid / failed (server truth only)
def _apply_failure(db: _DBSession, row: dict[str, Any], attempt: dict[str, Any], reason: str, actor: str) -> None:
    now = utc_now_iso()
    db.execute(
        "UPDATE payment_attempts SET status = 'failed', failure_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
        (clean_text(reason, 160) or "Payment failed", now, attempt["id"]),
    )
    db.execute(
        "UPDATE payments SET status = 'failed', updated_at = ? WHERE attempt_id = ? AND status = 'pending'",
        (now, attempt["id"]),
    )
    stores.release_order_holds(db, row["order_id"], attempt["id"], consumed_too=False)
    if (row.get("pay_status") or "unpaid") == "processing":
        db.execute("UPDATE orders SET pay_status = 'failed', updated_at = ? WHERE order_id = ?", (now, row["order_id"]))
    from backend import orders as ORD

    ORD.log_activity(db, row["order_id"], "payment_status", actor, f"Payment failed: {clean_text(reason, 120) or 'gateway'}".strip())


def mark_paid_gateway(
    db: _DBSession,
    order_id: str,
    attempt_id: str,
    txn_id: str,
    amount: float,
    provider: str = "upi_gateway",
    raw: dict[str, Any] | None = None,
) -> dict[str, Any]:
    from backend import orders as ORD

    row = _order(db, order_id)
    attempt = _attempt(db, attempt_id) or _latest_attempt(db, row["order_id"])
    txn = clean_text(txn_id, 64).upper()
    if len(txn) < 4:
        raise PaymentError(400, "A gateway transaction reference is required.")
    total = round(float(row["grand_total"] or 0), 2)
    if amount is None or float(amount) + 0.009 < total:
        raise PaymentError(400, f"The paid amount ({amount}) is less than the order total ({total}).")
    now_dt = _now()
    now = _iso(now_dt)
    if (row.get("pay_status") or "") == "paid":
        if (row.get("pay_txn_id") or "") == txn:
            return {"ok": True, "alreadyPaid": True, "paymentStatus": PAID, "orderId": row["order_id"]}
        raise PaymentError(409, "This order is already paid with a different transaction reference.")
    dup = db.fetchone("SELECT order_id FROM orders WHERE pay_txn_id = ? AND order_id <> ?", (txn, row["order_id"]))
    if dup:
        raise PaymentError(409, f"That transaction reference is already recorded on order {dup['order_id']}.")
    dup_pay = db.fetchone("SELECT order_id FROM payments WHERE txn_id = ? AND order_id <> ?", (txn, row["order_id"]))
    if dup_pay:
        raise PaymentError(409, f"That transaction reference is already recorded on order {dup_pay['order_id']}.")

    if attempt:
        db.execute(
            """UPDATE payment_attempts SET status = 'paid', txn_id = ?, verified_by = ?, verification_method = 'gateway',
                   failure_reason = '', paid_at = ?, updated_at = ? WHERE id = ?""",
            (txn, provider, now, now, attempt["id"]),
        )
        existing_pay = db.fetchone("SELECT id FROM payments WHERE attempt_id = ?", (attempt["id"],))
        if existing_pay:
            db.execute(
                "UPDATE payments SET status = 'paid', provider = ?, txn_id = ?, verified_at = ?, raw_json = ?, updated_at = ? WHERE id = ?",
                (provider, txn, now, json.dumps(raw or {}, ensure_ascii=False), now, existing_pay["id"]),
            )
        else:
            db.execute(
                """INSERT INTO payments (id, order_id, attempt_id, amount, method, status, provider, txn_id, verified_at, raw_json, created_at, updated_at)
                   VALUES (?, ?, ?, ?, 'upi', 'paid', ?, ?, ?, ?, ?, ?)""",
                ("PMT-" + secrets.token_hex(6).upper(), row["order_id"], attempt["id"], total, provider, txn, now, json.dumps(raw or {}, ensure_ascii=False), now, now),
            )
    else:
        db.execute(
            """INSERT INTO payments (id, order_id, attempt_id, amount, method, status, provider, txn_id, verified_at, raw_json, created_at, updated_at)
               VALUES (?, ?, NULL, ?, 'upi', 'paid', ?, ?, ?, ?, ?, ?)""",
            ("PMT-" + secrets.token_hex(6).upper(), row["order_id"], total, provider, txn, now, json.dumps(raw or {}, ensure_ascii=False), now, now),
        )
    db.execute(
        """UPDATE orders SET pay_status = 'paid', pay_via = 'upi', pay_txn_id = ?, pay_amount = ?, pay_at = ?,
               pay_verified_by = ?, pay_note = '', updated_at = ? WHERE order_id = ?""",
        (txn, total, now, provider, now, row["order_id"]),
    )
    stores.consume_order_holds(db, row["order_id"])
    ORD.log_activity(db, row["order_id"], "payment_recorded", provider, f"UPI {format_inr(total)} · {txn}")
    return {"ok": True, "paymentStatus": PAID, "orderId": row["order_id"], "txnId": txn}


def sync_admin_recorded_payment(
    db: _DBSession,
    row: dict[str, Any],
    via: str,
    txn: str,
    amount: float,
    paid_iso: str,
    admin_id: str | None,
) -> None:
    """Called after an authenticated admin uses Record Payment: close the UPI attempt and holds consistently."""
    attempt = _attempt_for_order(db, row)
    now = utc_now_iso()
    if attempt and attempt["status"] == "pending":
        db.execute(
            """UPDATE payment_attempts SET status = 'paid', txn_id = ?, verified_by = ?, verification_method = 'admin',
                   failure_reason = '', paid_at = ?, updated_at = ? WHERE id = ?""",
            (txn or None, admin_id or "", paid_iso, now, attempt["id"]),
        )
        provider = "upi_manual" if via == "upi" else via
        pay = db.fetchone("SELECT id FROM payments WHERE attempt_id = ?", (attempt["id"],))
        if pay:
            db.execute(
                "UPDATE payments SET status = 'paid', provider = ?, txn_id = ?, verified_by = ?, verified_at = ?, updated_at = ? WHERE id = ?",
                (provider, txn or None, admin_id or "", paid_iso, now, pay["id"]),
            )
        else:
            db.execute(
                """INSERT INTO payments (id, order_id, attempt_id, amount, method, status, provider, txn_id, verified_by, verified_at, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?, ?)""",
                ("PMT-" + secrets.token_hex(6).upper(), row["order_id"], attempt["id"], amount, via, provider, txn or None, admin_id or "", paid_iso, now, now),
            )
    elif attempt and attempt["status"] in ("expired", "failed", "cancelled"):
        # Admin verified the money arrived after the window closed: record the payment anyway.
        provider = "upi_manual" if via == "upi" else via
        db.execute(
            """INSERT INTO payments (id, order_id, attempt_id, amount, method, status, provider, txn_id, verified_by, verified_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?, ?)""",
            ("PMT-" + secrets.token_hex(6).upper(), row["order_id"], attempt["id"], amount, via, provider, txn or None, admin_id or "", paid_iso, now, now),
        )
    stores.consume_order_holds(db, row["order_id"])


def sync_admin_payment_status(db: _DBSession, row: dict[str, Any], next_status: str, reason: str, admin_id: str | None) -> None:
    """Keep payment_attempts/payments/holds in step when an admin changes payment status away from paid."""
    now = utc_now_iso()
    if next_status in ("failed", "cancelled"):
        attempt = _attempt_for_order(db, row)
        if attempt and attempt["status"] == "pending":
            db.execute(
                "UPDATE payment_attempts SET status = 'failed', failure_reason = ?, verified_by = ?, verification_method = 'admin', updated_at = ? WHERE id = ?",
                (reason or f"Marked {next_status} by store admin", admin_id or "", now, attempt["id"]),
            )
        db.execute(
            "UPDATE payments SET status = ?, updated_at = ? WHERE order_id = ? AND status IN ('pending', 'paid')",
            ("failed" if next_status == "failed" else "cancelled", now, row["order_id"]),
        )
        stores.release_order_holds(db, row["order_id"])
    elif next_status == "refunded":
        db.execute(
            "UPDATE payments SET status = 'refunded', updated_at = ? WHERE order_id = ? AND status = 'paid'",
            (now, row["order_id"]),
        )


def cancel_order_attempts(db: _DBSession, row: dict[str, Any]) -> None:
    """Release every pending attempt and hold for a cancelled order."""
    now = utc_now_iso()
    for a in db.fetchall("SELECT * FROM payment_attempts WHERE order_id = ? AND status = 'pending'", (row["order_id"],)):
        db.execute(
            "UPDATE payment_attempts SET status = 'cancelled', failure_reason = 'Order cancelled', updated_at = ? WHERE id = ?",
            (now, a["id"]),
        )
        db.execute("UPDATE payments SET status = 'cancelled', updated_at = ? WHERE attempt_id = ? AND status = 'pending'", (now, a["id"]))
    stores.release_order_holds(db, row["order_id"])


# --------------------------------------------------------------------------- gateway webhook (signed)
def webhook_secret() -> str:
    return (os.environ.get("PAYMENT_WEBHOOK_SECRET") or "").strip()


def verify_signature(raw_body: bytes, signature: str | None) -> bool:
    secret = webhook_secret()
    if not secret or not signature:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    given = signature.strip().lower()
    if given.startswith("sha256="):
        given = given[len("sha256="):]
    return hmac.compare_digest(expected, given)


def handle_webhook(db: _DBSession, raw_body: bytes, signature: str | None) -> dict[str, Any]:
    try:
        body = json.loads(raw_body.decode("utf-8")) if raw_body else {}
    except (UnicodeDecodeError, ValueError) as exc:
        raise PaymentError(400, "Invalid webhook payload.") from exc
    if not isinstance(body, dict):
        raise PaymentError(400, "Invalid webhook payload.")
    from backend import gateway

    if gateway.is_razorpay_event(body):
        # Razorpay signs with its own webhook secret (X-Razorpay-Signature); the browser callback is never trusted.
        if not gateway.verify_webhook(raw_body, signature):
            raise PaymentError(401, "Invalid webhook signature.")
        event = gateway.normalize_event(body)
        if not event:
            return {"ok": True, "ignored": True, "event": clean_text(body.get("event"), 60)}
        return _apply_webhook_event(db, event)
    if not webhook_secret():
        raise PaymentError(503, "Payment webhook is not configured.")
    if not verify_signature(raw_body, signature):
        raise PaymentError(401, "Invalid webhook signature.")
    return _apply_webhook_event(db, body)


def _apply_webhook_event(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    order_id = clean_text(body.get("orderId") or body.get("order_id"), 40)
    attempt_id = clean_text(body.get("attemptId") or body.get("attempt_id"), 60)
    status = clean_text(body.get("status") or (str(body.get("event") or "").split(".")[-1]), 20).lower()
    txn_id = clean_text(body.get("txnId") or body.get("txn_id") or body.get("transactionId") or body.get("utr"), 64)
    provider = clean_text(body.get("provider"), 40) or "upi_gateway"
    amount = to_number(body.get("amount"))
    row = _order(db, order_id)
    if status in ("paid", "success", "captured"):
        if amount is None:
            amount = float(row["grand_total"] or 0)
        return mark_paid_gateway(db, row["order_id"], attempt_id, txn_id, float(amount), provider, body)
    if status in ("failed", "failure", "expired"):
        attempt = _attempt(db, attempt_id) or _attempt_for_order(db, row)
        if not attempt:
            raise PaymentError(404, "Payment attempt not found.")
        if attempt["status"] == "paid":
            return {"ok": True, "paymentStatus": PAID, "orderId": row["order_id"], "note": "Already paid; failure ignored."}
        reason = clean_text(body.get("reason"), 160) or ("Payment window expired" if status == "expired" else "Payment failed at gateway")
        if status == "expired":
            _expire_attempt(db, attempt, reason)
        else:
            _apply_failure(db, row, attempt, reason, provider)
        return {"ok": True, "paymentStatus": EXPIRED if status == "expired" else FAILED, "orderId": row["order_id"]}
    raise PaymentError(400, "Unsupported webhook event. Use status 'paid', 'failed' or 'expired'.")
