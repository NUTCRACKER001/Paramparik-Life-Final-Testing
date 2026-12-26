"""Real payment-gateway integration (Razorpay Standard Checkout).

Configured entirely from environment variables:
  RAZORPAY_KEY_ID       - public key id (safe to send to the browser)
  RAZORPAY_KEY_SECRET   - server-side secret, never exposed
  RAZORPAY_WEBHOOK_SECRET - signs payment.captured / payment.failed webhooks

Flow: the customer taps Pay -> the backend creates (or reuses) a stock-holding payment
attempt and a matching Razorpay order -> the browser opens Razorpay Checkout. The browser
callback is only a hint: the order becomes PAID exclusively through the signed webhook
(backend/payments.handle_webhook) or an authenticated Store Admin verification.

Without these variables the storefront keeps working with the plain UPI QR / intent flow.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import urllib.error
import urllib.request
from typing import Any

from backend.db import _DBSession
from backend.validation import clean_text

RAZORPAY_API = "https://api.razorpay.com/v1"


class GatewayError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def config() -> dict[str, str]:
    return {
        "provider": "razorpay",
        "key_id": (os.environ.get("RAZORPAY_KEY_ID") or "").strip(),
        "key_secret": (os.environ.get("RAZORPAY_KEY_SECRET") or "").strip(),
        "webhook_secret": (os.environ.get("RAZORPAY_WEBHOOK_SECRET") or "").strip(),
    }


def enabled() -> bool:
    c = config()
    return bool(c["key_id"] and c["key_secret"])


def public_config() -> dict[str, Any]:
    c = config()
    return {"provider": "razorpay", "keyId": c["key_id"], "enabled": enabled()}


def _post_json(url: str, payload: dict[str, Any], auth: tuple[str, str], timeout: int = 15) -> dict[str, Any]:
    """POST JSON to Razorpay with basic auth. Patched in tests; never logs the secret."""
    raw = json.dumps(payload).encode("utf-8")
    token = base64.b64encode(f"{auth[0]}:{auth[1]}".encode("utf-8")).decode("ascii")
    req = urllib.request.Request(
        url,
        data=raw,
        method="POST",
        headers={"Authorization": f"Basic {token}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 - fixed Razorpay host
        return json.loads(resp.read().decode("utf-8") or "{}")


def create_checkout(db: _DBSession, order_id: str, phone: Any, attempt_id: str, settings: dict[str, Any]) -> dict[str, Any]:
    """Create a Razorpay order for an existing payment attempt and return checkout options."""
    from backend import payments as PAY

    c = config()
    if not enabled():
        raise GatewayError(400, "Online payment gateway is not configured. Use the UPI QR / UPI app instead.")
    row = db.fetchone("SELECT * FROM orders WHERE order_id = ?", (clean_text(order_id, 40),))
    if not row:
        raise GatewayError(404, "Order not found.")
    if not PAY.phone_matches(row, phone):
        raise GatewayError(403, "We couldn't match that order ID and mobile number.")
    if (row.get("pay_status") or "") == "paid":
        raise GatewayError(409, "This order is already paid.")
    attempt = PAY._attempt(db, attempt_id) or PAY._attempt_for_order(db, row)  # noqa: SLF001 - shared payments records
    if not attempt or attempt.get("status") != "pending":
        raise GatewayError(409, "Start a UPI payment first, then open the gateway.")
    total = round(float(row["grand_total"] or 0), 2)
    amount_paise = int(round(total * 100))
    if amount_paise <= 0:
        raise GatewayError(400, "This order has no payable amount.")
    try:
        rzp = _post_json(
            f"{RAZORPAY_API}/orders",
            {
                "amount": amount_paise,
                "currency": "INR",
                "receipt": row["order_id"],
                "notes": {"orderId": row["order_id"], "attemptId": attempt["id"]},
            },
            (c["key_id"], c["key_secret"]),
        )
    except urllib.error.HTTPError as err:
        detail = ""
        try:
            detail = err.read().decode("utf-8", "replace")[:200]
        except Exception:  # noqa: BLE001 - best effort
            detail = ""
        raise GatewayError(502, f"The payment gateway refused the order ({err.code}). {detail}".strip()) from err
    except Exception as exc:  # noqa: BLE001 - network / timeout
        raise GatewayError(502, f"Could not reach the payment gateway: {str(exc)[:160]}") from exc
    biz = settings.get("business") or {}
    return {
        "provider": "razorpay",
        "keyId": c["key_id"],
        "gatewayOrderId": rzp.get("id") or "",
        "amountPaise": amount_paise,
        "currency": "INR",
        "orderId": row["order_id"],
        "attemptId": attempt["id"],
        "name": biz.get("name") or settings.get("upiPayeeName") or "Paramparik Life",
        "description": f"Order {row['order_id']}",
        "prefill": {"name": row.get("customer_name") or "", "contact": row.get("customer_phone") or ""},
        "notes": {"orderId": row["order_id"], "attemptId": attempt["id"]},
    }


# --------------------------------------------------------------------------- webhook normalisation
def is_razorpay_event(body: Any) -> bool:
    return isinstance(body, dict) and isinstance(body.get("payload"), dict) and bool(body.get("event"))


def verify_webhook(raw_body: bytes, signature: str | None) -> bool:
    secret = config()["webhook_secret"]
    if not secret or not signature:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip().lower())


def normalize_event(body: dict[str, Any]) -> dict[str, Any] | None:
    """Map a Razorpay webhook to the storefront's internal payment event shape."""
    event = str(body.get("event") or "")
    payload = body.get("payload") or {}
    pay = ((payload.get("payment") or {}).get("entity")) or {}
    ord_entity = ((payload.get("order") or {}).get("entity")) or {}
    if not isinstance(pay, dict) or not pay:
        return None
    notes = pay.get("notes") or (ord_entity.get("notes") if isinstance(ord_entity, dict) else {}) or {}
    order_id = clean_text(notes.get("orderId"), 40)
    attempt_id = clean_text(notes.get("attemptId"), 60)
    amount = float(pay.get("amount") or 0) / 100.0
    txn = clean_text(pay.get("id"), 64)
    if event in ("payment.captured", "order.paid"):
        return {"orderId": order_id, "attemptId": attempt_id, "status": "paid", "txnId": txn, "amount": amount, "provider": "razorpay"}
    if event == "payment.failed":
        return {
            "orderId": order_id, "attemptId": attempt_id, "status": "failed", "txnId": txn, "amount": amount,
            "reason": clean_text(pay.get("error_description"), 160) or "Payment failed at Razorpay", "provider": "razorpay",
        }
    return None
