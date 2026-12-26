"""Post-payment handoff: text-only WhatsApp confirmation.

Two routes, chosen automatically from the environment:
1. WhatsApp Cloud API (BSP) configured (`WHATSAPP_ACCESS_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID`):
   the backend sends the order confirmation text to the business WhatsApp number and records
   `orders.whatsapp_dispatched = 1`. This is the only case where the order is really "sent".
2. Not configured: the browser opens WhatsApp with the order summary text pre-filled (order ID,
   items, quantities, totals, delivery address and payment verification status). The customer
   presses Send in the chat. No files, downloads or attachments are involved.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any

from backend import orders as ORD
from backend import payments as PAY
from backend.db import _DBSession, utc_now_iso
from backend.validation import clean_text, format_inr


def cloud_config() -> dict[str, str]:
    return {
        "token": (os.environ.get("WHATSAPP_ACCESS_TOKEN") or "").strip(),
        "phone_id": (os.environ.get("WHATSAPP_PHONE_NUMBER_ID") or "").strip(),
        "version": (os.environ.get("WHATSAPP_API_VERSION") or "v20.0").strip() or "v20.0",
    }


def cloud_configured() -> bool:
    cfg = cloud_config()
    return bool(cfg["token"] and cfg["phone_id"])


def confirmation_message(row: dict[str, Any], settings: dict[str, Any]) -> str:
    """The text summary sent to the business WhatsApp number (and pre-filled in wa.me links)."""
    try:
        items = json.loads(row.get("items_json") or "[]")
    except ValueError:
        items = []
    try:
        cust = json.loads(row.get("customer_json") or "{}")
    except ValueError:
        cust = {}
    lines = ["*PARAMPARIK LIFE - PAYMENT CONFIRMED*", "", f"*Order ID:* #{row['order_id']}"]
    if cust.get("name"):
        lines.append(f"*Customer:* {cust['name']} (+91 {row.get('customer_phone') or cust.get('phone') or ''})")
    lines.append(f"*Mode:* {row.get('mode')}")
    if row.get("mode") == "Home Delivery":
        lines.append("*Delivery Address:*")
        first = ", ".join(x for x in [cust.get("flat"), cust.get("address")] if x)
        if first:
            lines.append(first)
        area_city = ", ".join(x for x in [cust.get("area"), cust.get("city")] if x)
        if area_city:
            lines.append(area_city)
        region = " - ".join(x for x in [cust.get("state"), cust.get("pin")] if x)
        if region:
            lines.append(region)
    elif settings.get("storeAddress"):
        lines.append(f"*Store Pickup Address:* {settings['storeAddress']}")
    lines += ["", "*ITEMS*"]
    for i, it in enumerate(items, 1):
        lines.append(f"{i}. {it.get('displayName') or it.get('name')} - {it.get('label')}")
        lines.append(f"   Quantity: {it.get('qty')} x {format_inr(it.get('unitPrice') or 0)} = {format_inr(it.get('lineTotal') or 0)}")
    lines += ["", f"*Subtotal:* {format_inr(row.get('subtotal') or 0)}"]
    if row.get("mode") == "Store Pickup":
        lines.append("*Delivery:* Store pickup (free)")
    elif row.get("delivery_known"):
        dc = float(row.get("delivery_charge") or 0)
        lines.append("*Delivery:* " + ("Free" if dc == 0 else format_inr(dc)))
    else:
        lines.append("*Delivery:* To be confirmed")
    lines.append(f"*Total Paid:* {format_inr(row.get('grand_total') or 0)}")
    txn = row.get("pay_txn_id")
    lines.append("*Payment Verification Status:* PAID - verified via UPI" + (f" (Ref {txn})" if txn else ""))
    lines += [
        f"*Order Status:* {ORD.STATUS_LABEL.get(row.get('status') or 'new', row.get('status') or 'new')}",
        "",
        "Thank you for shopping with Paramparik Life. We'll keep you updated on WhatsApp.",
    ]
    if settings.get("contactPhone"):
        lines.append(f"Contact: {settings['contactPhone']}")
    return "\n".join(lines)


def _send_cloud_text(to_number: str, body: str) -> tuple[bool, str]:
    cfg = cloud_config()
    url = f"https://graph.facebook.com/{cfg['version']}/{cfg['phone_id']}/messages"
    payload = json.dumps({"messaging_product": "whatsapp", "recipient_type": "individual", "to": to_number, "type": "text", "text": {"preview_url": False, "body": body[:4096]}}).encode("utf-8")
    req = urllib.request.Request(url, data=payload, method="POST", headers={"Authorization": f"Bearer {cfg['token']}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:  # noqa: S310 - fixed Graph API host
            ok = 200 <= int(resp.status) < 300
            return ok, "" if ok else f"HTTP {resp.status}"
    except urllib.error.HTTPError as err:
        detail = ""
        try:
            detail = err.read().decode("utf-8", "replace")[:200]
        except Exception:
            detail = ""
        return False, f"HTTP {err.code} {detail}".strip()
    except Exception as exc:  # network/timeout — fall back to the client handoff, never fail the payment
        return False, str(exc)[:200]


def dispatch_confirmation(db: _DBSession, order_id: str, phone: Any, settings: dict[str, Any]) -> dict[str, Any]:
    """Called only after an order is verified PAID. Sends text via Cloud API if configured, else returns the wa.me text handoff."""
    oid = clean_text(order_id, 40)
    row = db.fetchone("SELECT * FROM orders WHERE order_id = ?", (oid,))
    if not row:
        raise PAY.PaymentError(404, "Order not found.")
    if not PAY.phone_matches(row, phone):
        raise PAY.PaymentError(403, "We couldn't match that order ID and mobile number.")
    if (row.get("pay_status") or "") != "paid":
        raise PAY.PaymentError(409, "Payment isn't verified yet, so the confirmation can't be sent until it is.")
    text = confirmation_message(row, settings)
    wa = ORD.business_whatsapp(settings)
    number = wa.get("number") or ""

    if cloud_configured() and number:
        target = number  # business number, normalised to country code + 10 digits
        if row.get("whatsapp_dispatched") and row.get("whatsapp_message") == text:
            return {"orderId": row["order_id"], "dispatched": True, "already": True, "mode": "cloud_api", "whatsappDispatched": True, "text": text}
        ok, err = _send_cloud_text(target, text)
        if ok:
            now = utc_now_iso()
            db.execute("UPDATE orders SET whatsapp_dispatched = 1, whatsapp_message = ?, updated_at = ? WHERE order_id = ?", (text, now, row["order_id"]))
            ORD.log_activity(db, row["order_id"], "whatsapp_sent", "system", f"Cloud API → +{target}")
            return {"orderId": row["order_id"], "dispatched": True, "already": False, "mode": "cloud_api", "whatsappDispatched": True, "text": text, "to": target}
        ORD.log_activity(db, row["order_id"], "whatsapp_dispatch_failed", "system", err)
        # fall through to the browser handoff with the failure noted
        links = ORD.whatsapp_links(number, text) if number else {}
        return {
            "orderId": row["order_id"], "dispatched": False, "mode": "client", "whatsappDispatched": False, "text": text,
            "number": number, **links,
            "note": "Automatic WhatsApp delivery failed, so WhatsApp will open with your order summary ready to send. Press Send in the chat to share it with us.",
            "cloudError": err,
        }

    links = ORD.whatsapp_links(number, text) if number else {}
    note = (
        "WhatsApp will open with your order summary ready to send. Press Send in the chat to share it with us."
        if number
        else "Your order is confirmed. WhatsApp isn't configured for this store yet, so keep your Order ID handy."
    )
    return {
        "orderId": row["order_id"], "dispatched": False, "mode": "client", "whatsappDispatched": False, "text": text,
        "number": number, **links, "note": note,
    }
