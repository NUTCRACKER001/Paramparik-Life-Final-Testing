"""Customer Portal (Features 01-09) contract tests.

Covers the checkout / transaction split, backend-verified UPI state machine, text-only WhatsApp handoff,
date-gated promotions, policies, store-scoped inventory/holds, tracking, and Store Admin RBAC.

Run:  python tests/test_customer_portal.py
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

_TMP = tempfile.mkdtemp(prefix="pl-portal-")
os.environ.update({
    "SQLITE_PATH": str(Path(_TMP) / "test.db"), "DATABASE_URL": "", "POSTGRES_URL": "", "VERCEL": "", "ENV": "development",
    "ADMIN_ID": "owner", "ADMIN_PASSWORD": "test-only-password", "SESSION_SECRET": "y" * 48,
})
os.environ.pop("BUSINESS_WHATSAPP_NUMBER", None)
os.environ.pop("WHATSAPP_ACCESS_TOKEN", None)
os.environ.pop("WHATSAPP_PHONE_NUMBER_ID", None)
os.environ["PAYMENT_WEBHOOK_SECRET"] = "test-webhook-secret"

from api.index import dispatch_api_request  # noqa: E402
from backend.auth import COOKIE_NAME, create_session_token  # noqa: E402
from backend.db import connect_db  # noqa: E402

HOST = "shop.test"
ADMIN = {"Host": HOST, "Origin": f"http://{HOST}", "Cookie": f"{COOKIE_NAME}={create_session_token('owner')}"}
PUBLIC = {"Host": HOST, "Origin": f"http://{HOST}"}
PHONE = "9876543210"


def call_full(method: str, path: str, body: dict | None = None, headers: dict | None = None, raw: bytes | None = None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else b"")
    return dispatch_api_request(method, path, headers if headers is not None else ADMIN, data, "127.0.0.1")


def call(method: str, path: str, body: dict | None = None, headers: dict | None = None):
    status, payload, _ = call_full(method, path, body, headers)
    return status, payload


def webhook(payload: dict, secret: str = "test-webhook-secret"):
    raw = json.dumps(payload).encode()
    sig = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest() if secret else ""
    headers = {**PUBLIC, "Content-Type": "application/json", "X-Payment-Signature": sig}
    status, out, _ = call_full("POST", "/api/webhooks/payment", headers=headers, raw=raw)
    return status, out


def set_stock(pid: str, vid: str, qty: int) -> None:
    with connect_db() as db:
        db.execute("UPDATE product_variants SET stock_qty = ?, available = 1 WHERE product_id = ? AND id = ?", (qty, pid, vid))


def stock(pid: str, vid: str) -> int:
    with connect_db() as db:
        return int(db.fetchone("SELECT stock_qty FROM product_variants WHERE product_id = ? AND id = ?", (pid, vid))["stock_qty"])


def sellable(pid: str, vid: str) -> int:
    """Customer-visible sellable stock (raw stock minus active holds), read from the public catalogue."""
    st, cat = call("GET", "/api/catalog", headers=PUBLIC)
    assert st == 200, cat
    prod = next(p for p in cat["products"] if p["id"] == pid)
    var = next(v for v in prod["variants"] if v["id"] == vid)
    return int(var["stockQty"])


class PortalBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        st, cat = call("GET", "/api/catalog", headers=PUBLIC)
        assert st == 200, cat
        priced = [(p, v) for p in cat["products"] for v in p["variants"] if v.get("price")]
        (cls.p1, cls.v1), (cls.p2, cls.v2) = priced[0], next(x for x in priced if x[0]["id"] != priced[0][0]["id"])
        set_stock(cls.p1["id"], cls.v1["id"], 40)
        set_stock(cls.p2["id"], cls.v2["id"], 40)
        st, res = call("PUT", "/api/settings", {"whatsappNumber": "918652680188", "upiVpa": "8898214161@sbi", "upiPayeeName": "Paramparik Life"})
        assert st == 200, res

    def setUp(self) -> None:
        # Each test starts with no leftover payment holds from the previous test.
        with connect_db() as db:
            db.execute("UPDATE payment_attempts SET status = 'cancelled' WHERE status = 'pending'")
            db.execute("DELETE FROM inventory_holds")

    def place_item(self, pid: str, vid: str, method: str = "upi", phone: str = PHONE, qty: int = 1) -> dict:
        st, res = call("POST", "/api/orders", {
            "mode": "Home Delivery", "payment": {"method": method, "ref": "CUSTREF123" if method == "upi" else None},
            "customer": {"name": "Portal Tester", "phone": phone, "flat": "Flat 4B", "address": "12 Test Street", "area": "Test Nagar",
                         "city": "Pune", "state": "Maharashtra", "pin": "411001"},
            "items": [{"productId": pid, "variantId": vid, "qty": qty}],
        }, PUBLIC)
        self.assertEqual(st, 201, res)
        return res["order"]

    def place(self, method: str = "upi", phone: str = PHONE, qty: int = 1) -> dict:
        return self.place_item(self.p1["id"], self.v1["id"], method, phone, qty)

    def attempt(self, oid: str, phone: str = PHONE):
        return call("POST", f"/api/orders/{oid}/payment-attempt", {"phone": phone}, PUBLIC)

    def status(self, oid: str, phone: str = PHONE):
        return call("GET", f"/api/orders/{oid}/payment-status?phone={phone}", headers=PUBLIC)


# =========================================================================== static frontend guarantees
class CheckoutStaticContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.app = (ROOT / "js" / "app.js").read_text(encoding="utf-8")
        cls.html = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.api_js = (ROOT / "js" / "api.js").read_text(encoding="utf-8")

    def _fn(self, start: str, end: str) -> str:
        i = self.app.index(start)
        j = self.app.index(end, i + len(start))
        return self.app[i:j]

    def test_checkout_render_path_never_polls_or_shows_processing_box(self) -> None:
        form = self._fn("  function renderCheckout()", "const readForm =")
        paystep = self._fn("function renderPayStep()", "async function payWithUpi(")
        for name, body in (("renderCheckout", form), ("renderPayStep", paystep)):
            for forbidden in ("getPaymentStatus", "payment-status", "setInterval", "createPaymentAttempt", "Transaction Processing", "startPayPoll", "txProcessing"):
                self.assertNotIn(forbidden, body, f"{name} must not contain {forbidden!r}")
        # Old premature-polling / screenshot-claim UI is gone.
        for gone in ("startPayPoll", "pay-done", "claim-payment", "Check Payment Status Now", "I've paid", "I’ve paid", "txProcessing"):
            self.assertNotIn(gone, self.app, f"obsolete checkout code {gone!r} still present")

    def test_polling_and_intent_start_only_after_cta_click(self) -> None:
        self.assertEqual(self.app.count("getPaymentStatus("), 1)
        self.assertEqual(self.app.count("setInterval("), 2)
        paywith = self._fn("async function payWithUpi(", "/* Real gateway checkout")
        self.assertIn("createPaymentAttempt", paywith)
        self.assertIn("#/transaction?orderId=", paywith)
        self.assertIn("upiLink(", paywith)
        starttx = self._fn("function startTx(", "function tickTx(")
        self.assertIn("setInterval(pollTx", starttx)
        self.assertIn("setInterval(tickTx", starttx)
        route = self._fn("const route = () =>", "function go(hash)")
        self.assertIn("stopTx()", route)
        self.assertIn("is('transaction')", route)
        # Standard UPI intent only; no JS enumeration of app-specific schemes.
        for scheme in ("gpay://", "tez://", "phonepe://", "paytmmp://"):
            self.assertNotIn(scheme, self.app)
        self.assertIn("upi://pay?", self.app)

    def test_transaction_transitions_and_handoff_are_wired(self) -> None:
        for token in ("stopTxTimers", "onTxPaid", "failTx", "paidOrder", "whatsappHandoff", "PAID", "FAILED", "EXPIRED", "CANCELLED"):
            self.assertIn(token, self.app)
        paid = self._fn("async function whatsappHandoff(", "function failTx(")
        self.assertIn("dispatchWhatsapp", paid)
        self.assertIn("handoff.text", paid)
        self.assertIn("Open WhatsApp", paid)
        self.assertIn("me.paid", paid, "duplicate handoff guard required")
        failed = self._fn("function failTx(", "function cancelPayProc(")
        self.assertIn("stopTx()", failed)
        self.assertIn("#/checkout", failed)
        route = self._fn("const route = () =>", "function go(hash)")
        self.assertIn("is('track')", route)
        self.assertIn("trackOrder", (ROOT / "js" / "track.js").read_text(encoding="utf-8"))

    def test_desktop_qr_copyable_upi_and_mobile_intent(self) -> None:
        paystep = self._fn("function renderPayStep()", "async function payWithUpi(")
        self.assertIn("qrcode(", paystep)
        self.assertIn("createSvgTag", paystep)
        self.assertIn("copy-upi", paystep)
        self.assertIn("Pay with UPI app", paystep)
        self.assertIn("isMobile", paystep)
        self.assertIn("window.location.href = upiLink(", self._fn("async function payWithUpi(", "/* Real gateway checkout"))

    def test_upi_intent_launches_before_any_await_and_gateway_is_hint_only(self) -> None:
        paywith = self._fn("async function payWithUpi(", "/* Real gateway checkout")
        self.assertLess(paywith.index("window.location.href = upiLink("), paywith.index("await "),
                        "the UPI intent must launch inside the tap gesture, before any network await")
        self.assertIn("createGatewayCheckout", paywith)
        self.assertIn("openGatewayCheckout", paywith)
        gw = self._fn("async function openGatewayCheckout(", "/* ---------------- #/transaction")
        self.assertIn("checkout.razorpay.com", gw)
        self.assertIn("handler:", gw)
        self.assertIn("go('#/transaction?orderId='", gw)
        for claim in ("claim-payment", "verify-payment", "mark-paid", "paymentStatus = 'PAID'"):
            self.assertNotIn(claim, gw, "the browser callback must never mark the order paid")

    def test_promotions_are_date_gated_client_side_too(self) -> None:
        promo = self._fn("async function showActivePromo()", "function dismissPromo(")
        self.assertIn("getActivePromotions", promo)
        self.assertIn("Date.parse(pr.startAt)", promo)
        self.assertIn("Date.parse(pr.endAt)", promo)
        self.assertIn("now < s", promo)
        self.assertIn("now > e", promo)
        self.assertIn("displayDurationSeconds", promo)
        self.assertIn("pl.promo.dismissed.", promo)
        self.assertIn("if (view !== 'home'", promo)

    def test_index_has_routes_scripts_and_policies(self) -> None:
        self.assertIn('src="js/qrcode.js', self.html)
        self.assertLess(self.html.index('src="js/qrcode.js'), self.html.index('src="js/app.js'))
        self.assertIn('data-action="goto-track"', self.html)
        for policy in ("privacy", "terms", "delivery", "refund", "cancellation", "shop"):
            self.assertIn(f'data-policy="{policy}"', self.html)
        self.assertIn("Track Your Order", self.html)
        for method in ("createPaymentAttempt", "getPaymentStatus", "cancelPaymentAttempt", "trackOrder", "getPolicies", "getActivePromotions", "dispatchWhatsapp"):
            self.assertIn(method, self.api_js)

    def test_whatsapp_handoff_is_text_only_no_pdf(self) -> None:
        # Storefront code carries no PDF/download/attachment steps anywhere in checkout or confirmation.
        self.assertNotIn("orderPdfUrl", self.api_js)
        for token in ("PDF", "pdf", "triggerPdfDownload", "Download Order"):
            self.assertNotIn(token, self.app, f"storefront app must not contain {token!r}")
        paystep = self._fn("function renderPayStep()", "async function payWithUpi(")
        for token in ("pdf", "download", "attach", "save file", "storage"):
            self.assertNotIn(token, paystep.lower(), f"pay step must not contain {token!r}")
        tx = self._fn("function startTx(", "function failTx(")
        for token in ("pdf", "download", "attach"):
            self.assertNotIn(token, tx.lower(), f"transaction/handoff flow must not contain {token!r}")
        self.assertIn("handoff.text", tx)
        self.assertIn("wa.me/", tx)


# =========================================================================== payment state machine
class PaymentFlow(PortalBase):
    def test_order_creation_never_creates_attempt_or_polls(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 20)
        before = sellable(self.p1["id"], self.v1["id"])
        o = self.place("upi")
        oid = o["orderId"]
        with connect_db() as db:
            self.assertIsNone(db.fetchone("SELECT id FROM payment_attempts WHERE order_id = ?", (oid,)))
        for _ in range(3):
            st, body = self.status(oid)
            self.assertEqual(st, 200, body)
            self.assertEqual(body["paymentStatus"], "PENDING")
        self.assertEqual(sellable(self.p1["id"], self.v1["id"]), before, "merely viewing status must not hold or change stock")

    def test_attempt_locks_stock_and_is_idempotent_until_cancelled(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 10)
        o = self.place("upi", qty=2)
        oid = o["orderId"]
        st, a1 = self.attempt(oid)
        self.assertEqual(st, 200, a1)
        self.assertEqual(a1["paymentStatus"], "PENDING")
        self.assertTrue(a1["attemptId"].startswith("PAY-"))
        self.assertTrue(a1["upiUri"].startswith("upi://pay?"))
        self.assertIn("8898214161%40sbi", a1["upiUri"])
        self.assertEqual(sellable(self.p1["id"], self.v1["id"]), 8, "attempt holds 2 units")
        st, a2 = self.attempt(oid)
        self.assertEqual(a2["attemptId"], a1["attemptId"], "pending attempt is reused")
        # Client can't claim paid through the attempt endpoint.
        st, res = call("POST", f"/api/orders/{oid}/payment-attempt", {"phone": PHONE, "status": "paid", "action": "mark-paid"}, PUBLIC)
        self.assertEqual(st, 200)
        self.assertEqual(res["paymentStatus"], "PENDING")
        st, st_body = self.status(oid)
        self.assertEqual(st_body["paymentStatus"], "PENDING")
        # Wrong phone cannot inspect, cancel, or PDF.
        st, err = self.attempt(oid, "9000000000")
        self.assertEqual(st, 403, err)
        st, err = self.status(oid, "9000000000")
        self.assertEqual(st, 403, err)
        st, err = call("POST", f"/api/orders/{oid}/payment-attempt", {"phone": PHONE, "action": "cancel", "attemptId": a1["attemptId"]}, PUBLIC)
        self.assertEqual(st, 200, err)
        self.assertEqual(err["paymentStatus"], "CANCELLED")
        self.assertEqual(sellable(self.p1["id"], self.v1["id"]), 10, "cancel releases the hold")
        st, s2 = self.status(oid)
        self.assertEqual(s2["paymentStatus"], "CANCELLED")
        self.assertEqual(s2["payStatus"], "unpaid", "only the attempt was cancelled; the order is still unpaid")
        # A fresh attempt is allowed after cancellation.
        st, a3 = self.attempt(oid)
        self.assertEqual(st, 200)
        self.assertEqual(a3["paymentStatus"], "PENDING")
        self.assertNotEqual(a3["attemptId"], a1["attemptId"])
        self.assertEqual(sellable(self.p1["id"], self.v1["id"]), 8)

    def test_no_client_claim_endpoint(self) -> None:
        o = self.place("upi")
        for path in (f"/api/orders/{o['orderId']}/claim-payment", f"/api/orders/{o['orderId']}/payment-claim", f"/api/orders/{o['orderId']}/verify-payment"):
            st, _ = call("POST", path, {"phone": PHONE, "txnId": "FAKE123", "screenshot": "data:image/png;base64,AAAA"}, PUBLIC)
            self.assertIn(st, (404, 405), path)
            st2, _ = call("GET", path + f"?phone={PHONE}", headers=PUBLIC)
            self.assertIn(st2, (404, 405), path)
        self.assertEqual(self.status(o["orderId"])[1]["paymentStatus"], "PENDING")

    def test_paid_webhook_transition_whatsapp_text_track(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 12)
        o = self.place("upi", qty=1)
        oid = o["orderId"]
        st, att = self.attempt(oid)
        self.assertEqual(st, 200, att)
        # Unpaid: no dispatch, no tracking paid flag, and no customer PDF route at all.
        st, _ = call("POST", f"/api/orders/{oid}/whatsapp-dispatch", {"phone": PHONE}, PUBLIC)
        self.assertEqual(st, 409)
        st, _ = call("GET", f"/api/orders/{oid}/pdf?phone={PHONE}&download=1", headers=PUBLIC)
        self.assertEqual(st, 404, "customer PDF/download route is removed")
        st, tr = call("POST", "/api/orders/track", {"orderId": oid, "phone": PHONE}, PUBLIC)
        self.assertEqual(st, 200, tr)
        self.assertEqual(tr["payStatus"], "PENDING")
        self.assertFalse(tr["paymentVerified"])
        # Bad signature rejected; paid webhook marks PAID with server verification metadata.
        st, bad = webhook({"orderId": oid, "attemptId": att["attemptId"], "status": "paid", "txnId": "UTR123", "amount": att["amount"]}, secret="wrong")
        self.assertEqual(st, 401, bad)
        self.assertEqual(self.status(oid)[1]["paymentStatus"], "PENDING")
        st, wh = webhook({"orderId": oid, "attemptId": att["attemptId"], "status": "paid", "txnId": "UTR123456", "amount": att["amount"]})
        self.assertEqual(st, 200, wh)
        self.assertEqual(wh["paymentStatus"], "PAID")
        st, s = self.status(oid)
        self.assertEqual(st, 200, s)
        self.assertEqual((s["paymentStatus"], s["payStatus"], s["txnId"], s["verificationMethod"]), ("PAID", "paid", "UTR123456", "gateway"))
        self.assertNotIn("hasPdf", s)
        self.assertNotIn("pdf", json.dumps(s).lower())
        self.assertFalse(s["whatsappDispatched"])
        # Customer PDF/download endpoint stays gone even for the paying phone.
        st, _ = call("GET", f"/api/orders/{oid}/pdf?phone={PHONE}&download=1", headers=PUBLIC)
        self.assertEqual(st, 404)
        st, _ = call("POST", f"/api/orders/{oid}/whatsapp-dispatch", {"phone": "9000000000"}, PUBLIC)
        self.assertEqual(st, 403)
        # Client handoff (no Cloud API env): prefilled wa.me text summary only — no files, links or attachment wording.
        st, disp = call("POST", f"/api/orders/{oid}/whatsapp-dispatch", {"phone": PHONE}, PUBLIC)
        self.assertEqual(st, 200, disp)
        self.assertEqual((disp["mode"], disp["dispatched"], disp["whatsappDispatched"]), ("client", False, False))
        self.assertTrue(disp["url"].startswith("https://wa.me/"))
        self.assertIn(oid, disp["url"] + disp["text"])
        text = disp["text"]
        self.assertIn("Order ID", text)
        self.assertIn(self.p1["displayName"], text)
        self.assertIn("Quantity: 1 x", text)
        self.assertIn("Flat 4B, 12 Test Street", text)
        self.assertIn("411001", text)
        self.assertIn("Total Paid:", text)
        self.assertIn("Payment Verification Status:* PAID", text)
        self.assertIn("PAID - verified via UPI", text)
        self.assertIn("UTR123456", text)
        blob = json.dumps(disp).lower()
        for gone in ("pdf", "attach", "download", "screenshot"):
            self.assertNotIn(gone, blob, f"handoff response must not mention {gone!r}")
        # Tracking reflects payment + order status; wrong phone is rejected.
        st, tr = call("POST", "/api/orders/track", {"orderId": oid, "phone": PHONE}, PUBLIC)
        self.assertEqual(st, 200, tr)
        self.assertEqual(tr["payStatus"], "PAID")
        self.assertTrue(tr["paymentVerified"])
        self.assertTrue(tr["events"])
        # The tracking page is fed by real stored records only, and never repeats the name or the phone number.
        self.assertEqual(tr["address"], ["Flat 4B, 12 Test Street", "Test Nagar, Pune", "Maharashtra – 411001"])
        self.assertGreater(float(tr["items"][0]["unitPrice"]), 0)
        self.assertNotIn(PHONE, json.dumps(tr))
        self.assertNotIn("Portal Tester", json.dumps(tr))
        self.assertEqual(tr["paymentAttemptStatus"], "", "a paid order has no pending failure state")
        st, bad = call("POST", "/api/orders/track", {"orderId": oid, "phone": "9000000000"}, PUBLIC)
        self.assertEqual(st, 404, bad)   # the same answer as for an unknown order number

    def test_pay_later_whatsapp_text_has_order_details_and_pending_status(self) -> None:
        st, res = call("POST", "/api/orders", {
            "mode": "Home Delivery", "payment": {"method": "later", "ref": None},
            "customer": {"name": "Text Tester", "phone": PHONE, "flat": "Flat 9A", "address": "44 Garden Road", "area": "Kothrud",
                         "city": "Pune", "state": "Maharashtra", "pin": "411038"},
            "items": [{"productId": self.p1["id"], "variantId": self.v1["id"], "qty": 2}],
        }, PUBLIC)
        self.assertEqual(st, 201, res)
        msg = res["order"]["whatsappMessage"]
        for needle in (res["order"]["orderId"], self.p1["displayName"], "Quantity: 2", "Subtotal:", "Final Total:",
                       "Flat 9A, 44 Garden Road", "Kothrud, Pune", "411038", "Payment Status:* Not paid yet", "verification pending"):
            self.assertIn(needle, msg)
        self.assertNotIn("Paid via UPI", msg)
        self.assertNotIn("screenshot", msg.lower())
        self.assertNotIn("pdf", msg.lower())

    def test_failed_webhook_transition_releases_hold(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 9)
        o = self.place("upi", qty=2)
        oid = o["orderId"]
        st, att = self.attempt(oid)
        self.assertEqual(st, 200, att)
        self.assertEqual(sellable(self.p1["id"], self.v1["id"]), 7)
        st, wh = webhook({"orderId": oid, "attemptId": att["attemptId"], "status": "failed", "reason": "Insufficient funds"})
        self.assertEqual(st, 200, wh)
        self.assertEqual(wh["paymentStatus"], "FAILED")
        st, s = self.status(oid)
        self.assertEqual(s["paymentStatus"], "FAILED")
        self.assertEqual(s["payStatus"], "unpaid", "a failed attempt leaves the order unpaid so it can be retried")
        self.assertIn("Insufficient funds", s.get("reason", ""))
        self.assertEqual(sellable(self.p1["id"], self.v1["id"]), 9, "failed payment releases held stock")
        # The tracking page can tell a failed attempt apart from "still waiting" (shared payments records).
        st, tr = call("POST", "/api/orders/track", {"orderId": oid, "phone": PHONE}, PUBLIC)
        self.assertEqual(st, 200, tr)
        self.assertEqual(tr["payStatus"], "PENDING")
        self.assertEqual(tr["paymentAttemptStatus"], "FAILED")
        self.assertIn("Insufficient funds", tr["paymentAttemptReason"])
        # Retry creates a fresh attempt and holds again.
        st, att2 = self.attempt(oid)
        self.assertEqual(st, 200, att2)
        self.assertEqual(att2["paymentStatus"], "PENDING")
        self.assertNotEqual(att2["attemptId"], att["attemptId"])
        self.assertEqual(sellable(self.p1["id"], self.v1["id"]), 7)

    def test_expired_attempt_releases_hold(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 7)
        o = self.place("upi", qty=1)
        oid = o["orderId"]
        st, att = self.attempt(oid)
        self.assertEqual(st, 200, att)
        self.assertEqual(sellable(self.p1["id"], self.v1["id"]), 6)
        # Force the attempt's expiry into the past (equivalent to TTL elapsing).
        past = (datetime.now(timezone.utc) - timedelta(seconds=5)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        with connect_db() as db:
            db.execute("UPDATE payment_attempts SET expires_at = ? WHERE id = ?", (past, att["attemptId"]))
        st, s = self.status(oid)
        self.assertEqual(st, 200, s)
        self.assertEqual(s["paymentStatus"], "EXPIRED")
        self.assertEqual(s["payStatus"], "unpaid")
        self.assertEqual(sellable(self.p1["id"], self.v1["id"]), 7, "expiry releases the hold")
        # A genuine gateway success that arrives after local expiry is still authoritative (money was captured).
        st, wh = webhook({"orderId": oid, "attemptId": att["attemptId"], "status": "paid", "txnId": "LATE123", "amount": att["amount"]})
        self.assertEqual(st, 200, wh)
        self.assertEqual(wh["paymentStatus"], "PAID")
        self.assertEqual(self.status(oid)[1]["paymentStatus"], "PAID")
        # A failure webhook arriving afterwards is ignored; paid is final.
        st, wh2 = webhook({"orderId": oid, "attemptId": att["attemptId"], "status": "failed"})
        self.assertEqual(st, 200, wh2)
        self.assertEqual(wh2["paymentStatus"], "PAID")
        self.assertEqual(self.status(oid)[1]["paymentStatus"], "PAID")

    def test_webhook_without_secret_is_refused(self) -> None:
        o = self.place("upi")
        st, att = self.attempt(o["orderId"])
        old = os.environ.pop("PAYMENT_WEBHOOK_SECRET", None)
        try:
            st, res = call("POST", "/api/webhooks/payment", {"orderId": o["orderId"], "attemptId": att["attemptId"], "status": "paid"}, PUBLIC)
            self.assertEqual(st, 503, res)
            self.assertEqual(self.status(o["orderId"])[1]["paymentStatus"], "PENDING")
        finally:
            if old is not None:
                os.environ["PAYMENT_WEBHOOK_SECRET"] = old


# =========================================================================== real gateway (Razorpay)
class Gateway(PortalBase):
    def test_gateway_checkout_requires_configuration(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 10)
        o = self.place("upi", qty=1)
        st, att = self.attempt(o["orderId"])
        self.assertEqual(st, 200, att)
        st, err = call("POST", f"/api/orders/{o['orderId']}/gateway-checkout", {"phone": PHONE, "attemptId": att["attemptId"]}, PUBLIC)
        self.assertEqual(st, 400, err)
        self.assertIn("not configured", err["error"])

    def test_razorpay_checkout_and_signed_webhook_marks_paid(self) -> None:
        from backend import gateway as GW

        os.environ.update({"RAZORPAY_KEY_ID": "rzp_test_abc", "RAZORPAY_KEY_SECRET": "keysecret", "RAZORPAY_WEBHOOK_SECRET": "whsec"})
        orig = GW._post_json
        seen: dict = {}

        def fake(url, payload, auth, timeout=15):
            seen.update({"url": url, "payload": payload, "auth": auth})
            return {"id": "order_RZP123"}

        GW._post_json = fake
        try:
            set_stock(self.p1["id"], self.v1["id"], 10)
            o = self.place("upi", qty=1)
            oid = o["orderId"]
            st, att = self.attempt(oid)
            self.assertEqual(st, 200, att)
            st, co = call("POST", f"/api/orders/{oid}/gateway-checkout", {"phone": PHONE, "attemptId": att["attemptId"]}, PUBLIC)
            self.assertEqual(st, 200, co)
            self.assertEqual((co["provider"], co["keyId"], co["gatewayOrderId"]), ("razorpay", "rzp_test_abc", "order_RZP123"))
            self.assertEqual(co["amountPaise"], int(round(float(o["grandTotal"]) * 100)))
            self.assertEqual(seen["payload"]["notes"], {"orderId": oid, "attemptId": att["attemptId"]})
            self.assertEqual(seen["payload"]["amount"], co["amountPaise"])
            self.assertEqual(seen["auth"], ("rzp_test_abc", "keysecret"))
            self.assertNotIn("keysecret", json.dumps(co), "the key secret never reaches the browser")
            entity = {"id": "pay_RZP1", "amount": co["amountPaise"], "notes": {"orderId": oid, "attemptId": att["attemptId"]}}
            raw = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": entity}}}).encode()
            st, bad, _ = call_full("POST", "/api/webhooks/payment", headers={**PUBLIC, "X-Razorpay-Signature": "deadbeef"}, raw=raw)
            self.assertEqual(st, 401, bad)
            self.assertEqual(self.status(oid)[1]["paymentStatus"], "PENDING")
            sig = hmac.new(b"whsec", raw, hashlib.sha256).hexdigest()
            st, wh, _ = call_full("POST", "/api/webhooks/payment", headers={**PUBLIC, "X-Razorpay-Signature": sig}, raw=raw)
            self.assertEqual(st, 200, wh)
            self.assertEqual(wh["paymentStatus"], "PAID")
            st, s = self.status(oid)
            self.assertEqual((s["paymentStatus"], s["txnId"], s["verificationMethod"]), ("PAID", "PAY_RZP1", "gateway"))
        finally:
            GW._post_json = orig
            for k in ("RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"):
                os.environ.pop(k, None)


# =========================================================================== promotions + policies
class PromotionsAndPolicies(PortalBase):
    def _promo(self, title: str, start: datetime, end: datetime, **extra):
        payload = {"title": title, "text": f"{title} body", "startAt": start.isoformat().replace("+00:00", "Z"), "endAt": end.isoformat().replace("+00:00", "Z"), **extra}
        st, res = call("POST", "/api/promotions", payload)
        self.assertEqual(st, 201, res)
        return res["promotion"]

    def test_expired_and_future_promotions_are_hidden(self) -> None:
        now = datetime.now(timezone.utc)
        expired = self._promo("Expired Promo", now - timedelta(days=3), now - timedelta(days=1), active=True)
        future = self._promo("Future Promo", now + timedelta(days=1), now + timedelta(days=3), active=True)
        inactive = self._promo("Inactive Promo", now - timedelta(hours=1), now + timedelta(days=1), active=False)
        live = self._promo("Live Promo", now - timedelta(hours=1), now + timedelta(days=1), active=True, displayDurationSeconds=15,
                           imageUrl="https://example.com/promo.jpg", linkUrl="https://example.com/offer")
        st, res = call("GET", "/api/promotions/active", headers=PUBLIC)
        self.assertEqual(st, 200, res)
        ids = [p["id"] for p in res["promotions"]]
        self.assertIn(live["id"], ids)
        for hidden in (expired["id"], future["id"], inactive["id"]):
            self.assertNotIn(hidden, ids)
        found = next(p for p in res["promotions"] if p["id"] == live["id"])
        self.assertEqual(found["displayDurationSeconds"], 15)
        self.assertEqual(found["imageUrl"], "https://example.com/promo.jpg")
        self.assertEqual(found["linkUrl"], "https://example.com/offer")
        self.assertIn("startAt", found)
        self.assertIn("endAt", found)
        self.assertIn("serverTime", res)
        # Admin list still shows all promotions with their live flag.
        st, all_p = call("GET", "/api/promotions")
        self.assertEqual(st, 200, all_p)
        flags = {p["id"]: p["isLive"] for p in all_p["promotions"]}
        self.assertEqual((flags[live["id"]], flags[expired["id"]], flags[future["id"]], flags[inactive["id"]]), (True, False, False, False))

    def test_business_popup_is_merged_with_start_end_and_duration(self) -> None:
        # portal.settings is a Postgres-only table; simulate the already-date-gated popup that
        # backend.business.load() exposes and prove the public promotions endpoint folds it in.
        from backend import business as business_mod

        now = datetime.now(timezone.utc)
        start = (now - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
        end = (now + timedelta(hours=1)).isoformat().replace("+00:00", "Z")
        popup = {"id": "business-popup", "title": "Today Only", "text": "Fresh offer", "link": "https://example.com/sale",
                 "imageUrl": "https://example.com/popup.jpg", "startAt": start, "endAt": end, "displayDurationSeconds": 12}
        orig = business_mod.load
        try:
            business_mod.load = lambda db: {"popup": popup}
            st, act = call("GET", "/api/promotions/active", headers=PUBLIC)
            self.assertEqual(st, 200, act)
            bp = next((p for p in act["promotions"] if p["id"] == "business-popup"), None)
            self.assertIsNotNone(bp)
            self.assertEqual((bp["title"], bp["displayDurationSeconds"], bp["linkUrl"]), ("Today Only", 12, "https://example.com/sale"))
            self.assertEqual((bp["startAt"], bp["endAt"]), (start, end))
            # Business gate (business.load) returns no popup outside its window: nothing is merged.
            business_mod.load = lambda db: {"popup": None}
            st, act = call("GET", "/api/promotions/active", headers=PUBLIC)
            self.assertFalse(any(p["id"] == "business-popup" for p in act["promotions"]))
        finally:
            business_mod.load = orig

    def test_six_public_policies_and_admin_update(self) -> None:
        st, res = call("GET", "/api/policies", headers=PUBLIC)
        self.assertEqual(st, 200, res)
        self.assertEqual(set(res["policies"].keys()), {"privacy", "terms", "delivery", "refund", "cancellation", "shop"})
        st, res = call("PUT", "/api/settings", {
            "policyDelivery": "Delivery in 2-4 working days.", "policyCancellation": "Cancel before dispatch for a full refund.",
            "policyShop": "All products are shipped from our own store.", "policyPrivacy": "We never sell your data.",
        })
        self.assertEqual(st, 200, res)
        st, pub = call("GET", "/api/policies", headers=PUBLIC)
        self.assertEqual(pub["policies"]["delivery"], "Delivery in 2-4 working days.")
        self.assertEqual(pub["policies"]["cancellation"], "Cancel before dispatch for a full refund.")
        self.assertEqual(pub["policies"]["shop"], "All products are shipped from our own store.")
        self.assertEqual(pub["policies"]["privacy"], "We never sell your data.")
        st, pub_settings = call("GET", "/api/settings", headers=PUBLIC)
        self.assertEqual(pub_settings["settings"]["policyDelivery"], "Delivery in 2-4 working days.")


# =========================================================================== stores, holds, RBAC
class StoresAndRbac(PortalBase):
    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        st, res = call("POST", "/api/admin/stores", {"id": "store-b", "name": "Store B", "address": "9 Other Road", "city": "Pune", "state": "Maharashtra", "pin": "411002", "active": True, "acceptingOrders": True})
        assert st == 201, res
        st, res = call("PUT", "/api/inventory", {"storeId": "store-b", "productId": cls.p1["id"], "variantId": cls.v1["id"], "qty": 6})
        assert st == 200, res
        st, res = call("POST", "/api/admin/users", {
            "id": "sa-b", "email": "storeb@example.com", "name": "Store B Admin", "password": "storeb-pass-123", "storeId": "store-b",
            "permissions": ["orders:read", "orders:write", "payments:verify", "inventory:read", "inventory:write", "promotions:manage"],
        })
        assert st == 201, res
        # Login through the real endpoint to prove the Store Admin session contract.
        st, body, hdrs = call_full("POST", "/api/admin/login", {"id": "storeb@example.com", "password": "storeb-pass-123"}, {**PUBLIC, "Content-Type": "application/json"})
        assert st == 200 and body.get("role") == "store_admin", (st, body)
        cookie = next((v.split(";", 1)[0] for k, v in hdrs if k.lower() == "set-cookie" and v.startswith(COOKIE_NAME + "=")), "")
        assert cookie, "login must set a session cookie"
        cls.STORE_B = {**PUBLIC, "Cookie": cookie}

    def _place_at(self, store: str, qty: int = 1) -> dict:
        """Force allocation to *store* by zeroing the other store's stock for p1/v1 (restored afterwards)."""
        set_stock(self.p1["id"], self.v1["id"], 20 if store == "main" else 0)
        if store == "store-b":
            call("PUT", "/api/inventory", {"storeId": "store-b", "productId": self.p1["id"], "variantId": self.v1["id"], "qty": 20})
        else:
            call("PUT", "/api/inventory", {"storeId": "store-b", "productId": self.p1["id"], "variantId": self.v1["id"], "qty": 0})
        o = self.place("later", qty=qty)
        set_stock(self.p1["id"], self.v1["id"], 40)
        return o

    def test_store_admin_only_sees_own_store_orders_and_inventory(self) -> None:
        main_order = self._place_at("main")
        b_order = self._place_at("store-b")
        self.assertEqual(main_order["storeId"], "main")
        self.assertEqual(b_order["storeId"], "store-b")
        st, mine = call("GET", "/api/orders", headers=self.STORE_B)
        self.assertEqual(st, 200, mine)
        ids = [o["orderId"] for o in mine["orders"]]
        self.assertIn(b_order["orderId"], ids)
        self.assertNotIn(main_order["orderId"], ids)
        self.assertEqual(mine["storeScope"], "store-b")
        st, _ = call("GET", f"/api/orders/detail?id={main_order['orderId']}", headers=self.STORE_B)
        self.assertIn(st, (403, 404), "cross-store order detail must be denied")
        st, _ = call("GET", f"/api/orders/detail?id={b_order['orderId']}", headers=self.STORE_B)
        self.assertEqual(st, 200)
        st, _ = call("POST", "/api/orders/status", {"orderId": main_order["orderId"], "status": "confirmed"}, self.STORE_B)
        self.assertIn(st, (403, 404))
        # Store Admin sees only its own store and cannot ask for another store's inventory.
        st, inv = call("GET", "/api/inventory", headers=self.STORE_B)
        self.assertEqual(st, 200, inv)
        self.assertTrue(inv["items"])
        self.assertEqual({r["storeId"] for r in inv["items"]}, {"store-b"})
        st, _ = call("GET", "/api/inventory?storeId=main", headers=self.STORE_B)
        self.assertEqual(st, 403)
        st, _ = call("PUT", "/api/inventory", {"storeId": "main", "productId": self.p1["id"], "variantId": self.v1["id"], "qty": 1}, self.STORE_B)
        self.assertEqual(st, 403)
        st, res = call("PUT", "/api/inventory", {"storeId": "store-b", "productId": self.p1["id"], "variantId": self.v1["id"], "qty": 15}, self.STORE_B)
        self.assertEqual(st, 200, res)
        st, stores = call("GET", "/api/admin/stores", headers=self.STORE_B)
        self.assertEqual(200, st)
        self.assertEqual([s["id"] for s in stores["stores"]], ["store-b"])
        # Super Admin sees both stores/orders.
        st, all_orders = call("GET", "/api/orders")
        self.assertEqual(st, 200)
        all_ids = [o["orderId"] for o in all_orders["orders"]]
        self.assertIn(main_order["orderId"], all_ids)
        self.assertIn(b_order["orderId"], all_ids)
        st, all_stores = call("GET", "/api/admin/stores")
        self.assertGreaterEqual(len(all_stores["stores"]), 2)

    def test_store_admin_cannot_manage_catalogue_settings_stores_or_users(self) -> None:
        st, _ = call("POST", "/api/catalog", {"name": "Hack", "displayName": "Hack Product"}, self.STORE_B)
        self.assertEqual(st, 403)
        st, _ = call("PUT", "/api/settings", {"whatsappNumber": "919999999999"}, self.STORE_B)
        self.assertEqual(st, 403)
        st, _ = call("POST", "/api/admin/stores", {"id": "store-c", "name": "Store C"}, self.STORE_B)
        self.assertEqual(st, 403)
        st, _ = call("GET", "/api/admin/users", headers=self.STORE_B)
        self.assertEqual(st, 403)
        st, _ = call("POST", "/api/admin/users", {"email": "x@example.com", "name": "X", "storeId": "store-b", "password": "password123"}, self.STORE_B)
        self.assertEqual(st, 403)
        # Store Admin can manage promotions (granted permission) but not promotions without permission.
        now = datetime.now(timezone.utc)
        st, res = call("POST", "/api/promotions", {"title": "Store B Offer", "text": "Only at B", "startAt": (now - timedelta(hours=1)).isoformat().replace("+00:00", "Z"), "endAt": (now + timedelta(days=1)).isoformat().replace("+00:00", "Z"), "active": True}, self.STORE_B)
        self.assertEqual(st, 201, res)
        st, _ = call("GET", "/api/orders", headers=PUBLIC)
        self.assertEqual(st, 401)

    def test_payments_verification_permission_is_enforced(self) -> None:
        st, res = call("POST", "/api/admin/users", {
            "id": "sa-readonly", "email": "readonly@example.com", "name": "Read Only", "password": "readonly-pass-123", "storeId": "store-b",
            "permissions": ["orders:read", "inventory:read"],
        })
        self.assertEqual(st, 201, res)
        st, body, hdrs = call_full("POST", "/api/admin/login", {"id": "readonly@example.com", "password": "readonly-pass-123"}, {**PUBLIC, "Content-Type": "application/json"})
        self.assertEqual(st, 200, body)
        cookie = next(v.split(";", 1)[0] for k, v in hdrs if k.lower() == "set-cookie" and v.startswith(COOKIE_NAME + "="))
        ro = {**PUBLIC, "Cookie": cookie}
        o = self._place_at("store-b")
        st, _ = call("POST", "/api/orders/payment", {"orderId": o["orderId"], "action": "record", "via": "upi", "txnId": "UTR777", "amount": o["grandTotal"]}, ro)
        self.assertEqual(st, 403, "without payments:verify a Store Admin cannot mark an order paid")
        st, _ = call("POST", "/api/promotions", {"title": "Nope", "startAt": "2026-01-01", "endAt": "2026-01-02"}, ro)
        self.assertEqual(st, 403)
        st, _ = call("GET", f"/api/orders/detail?id={o['orderId']}", headers=ro)
        self.assertEqual(st, 200)
        self.assertEqual(self.status(o["orderId"])[1]["paymentStatus"], "PENDING")

    def test_store_stock_visibility_and_hold_per_store(self) -> None:
        # Use the second product/variant so holds left by earlier payment tests on p1/v1 don't interfere.
        pid, vid = self.p2["id"], self.v2["id"]
        set_stock(pid, vid, 10)
        call("PUT", "/api/inventory", {"storeId": "store-b", "productId": pid, "variantId": vid, "qty": 5})
        st, inv = call("GET", "/api/inventory?storeId=main")
        self.assertEqual(st, 200, inv)
        row = next(r for r in inv["items"] if r["productId"] == pid and r["variantId"] == vid)
        self.assertEqual((row["storeId"], row["qty"], row["held"]), ("main", 10, 0))
        # Public catalogue reflects total sellable stock = main 10 + store-b 5.
        self.assertEqual(sellable(pid, vid), 15)
        # Attempt creation holds one unit at the allocated store.
        st, res = call("PUT", "/api/inventory", {"storeId": "store-b", "productId": pid, "variantId": vid, "qty": 0})
        self.assertEqual(st, 200, res)
        o = self.place_item(pid, vid, "upi", qty=1)
        st, att = self.attempt(o["orderId"])
        self.assertEqual(st, 200, att)
        self.assertEqual(sellable(pid, vid), 9, "held stock is not sellable")
        st, st_body = self.status(o["orderId"])
        self.assertEqual(st_body["paymentStatus"], "PENDING")
        # The hold is visible to the store admin inventory view (on-hand 10, held 1, available 9).
        st, inv2 = call("GET", "/api/inventory?storeId=main")
        row2 = next(r for r in inv2["items"] if r["productId"] == pid and r["variantId"] == vid)
        self.assertEqual((row2["qty"], row2["held"], row2["available"]), (10, 1, 9))


if __name__ == "__main__":
    unittest.main(verbosity=2)
