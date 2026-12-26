"""Order fulfilment tests. They drive the real API dispatcher against a throwaway SQLite file.

Run:  python3 tests/test_orders.py
Set TEST_DATABASE_URL to a throwaway Postgres database to run the same tests on Postgres.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

_TMP = tempfile.mkdtemp(prefix="pl-test-")
os.environ.update({
    "SQLITE_PATH": str(Path(_TMP) / "test.db"), "DATABASE_URL": os.environ.get("TEST_DATABASE_URL", ""), "POSTGRES_URL": "", "VERCEL": "", "ENV": "development",
    "ADMIN_ID": "owner", "ADMIN_PASSWORD": "test-only-password", "SESSION_SECRET": "x" * 48,
})
os.environ.pop("BUSINESS_WHATSAPP_NUMBER", None)

from api.index import BinaryBody, dispatch_api_request  # noqa: E402
from backend import orders as ORD  # noqa: E402
from backend.auth import COOKIE_NAME, create_session_token  # noqa: E402
from backend.db import connect_db  # noqa: E402

HOST = "shop.test"
ADMIN = {"Host": HOST, "Origin": f"http://{HOST}", "Cookie": f"{COOKIE_NAME}={create_session_token('owner')}"}
PUBLIC = {"Host": HOST, "Origin": f"http://{HOST}"}


# The columns of the Admin Portal's delivery tables that tracking reads (its server/migrations/0005-dispatch.js has them all)
PORTAL_TABLES = (
    "CREATE TABLE IF NOT EXISTS portal.deliveries (id BIGSERIAL PRIMARY KEY, order_id TEXT NOT NULL, rider_name TEXT NOT NULL, status TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', assigned_by TEXT NOT NULL, assigned_at BIGINT NOT NULL, status_at BIGINT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS portal.delivery_trips (id BIGSERIAL PRIMARY KEY, delivery_id BIGINT NOT NULL, started_at BIGINT NOT NULL, gps INTEGER NOT NULL, last_lat DOUBLE PRECISION, last_lng DOUBLE PRECISION, last_at BIGINT, ended_at BIGINT)",
    "CREATE TABLE IF NOT EXISTS portal.delivery_points (id BIGSERIAL PRIMARY KEY, trip_id BIGINT NOT NULL, at BIGINT NOT NULL, lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL)",
)


def call(method: str, path: str, body: dict | None = None, headers: dict | None = None):
    raw = json.dumps(body).encode() if body is not None else b""
    status, payload, _ = dispatch_api_request(method, path, headers if headers is not None else ADMIN, raw, "127.0.0.1")
    return status, payload


def stock(pid: str, vid: str) -> int:
    with connect_db() as db:
        return int(db.fetchone("SELECT stock_qty FROM product_variants WHERE product_id = ? AND id = ?", (pid, vid))["stock_qty"])


def set_stock(pid: str, vid: str, qty: int) -> None:
    with connect_db() as db:
        db.execute("UPDATE product_variants SET stock_qty = ?, available = 1 WHERE product_id = ? AND id = ?", (qty, pid, vid))


class OrderFlow(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        st, cat = call("GET", "/api/catalog", headers=PUBLIC)
        assert st == 200, cat
        priced = [(p, v) for p in cat["products"] for v in p["variants"] if v.get("price")]
        (cls.p1, cls.v1), (cls.p2, cls.v2) = priced[0], next(x for x in priced if x[0]["id"] != priced[0][0]["id"])
        call("PUT", "/api/settings", {"whatsappNumber": "918433757750"})

    def place(self, q1: int = 2, q2: int = 1, method: str = "later") -> dict:
        st, res = call("POST", "/api/orders", {
            "mode": "Home Delivery", "payment": {"method": method, "ref": "CUSTREF123" if method == "upi" else None},
            "customer": {"name": "Test Customer", "phone": "9876543210", "flat": "Flat 4B", "address": "12 Test Street", "area": "Test Nagar",
                         "city": "Pune", "state": "Maharashtra", "pin": "411001"}, "instructions": "Ring twice",
            "items": [{"productId": self.p1["id"], "variantId": self.v1["id"], "qty": q1},
                      {"productId": self.p2["id"], "variantId": self.v2["id"], "qty": q2}],
        }, PUBLIC)
        self.assertEqual(st, 201, res)
        return res["order"]

    def detail(self, oid: str) -> dict:
        st, d = call("GET", f"/api/orders/detail?id={oid}")
        self.assertEqual(st, 200, d)
        return d

    # ------------------------------------------------------------------ 1. products are visible
    # ---------- one checkout attempt = one order ----------
    def body(self, rid: str | None, method: str = "later", q1: int = 1, phone: str = "9876543210") -> dict:
        b = {"mode": "Home Delivery", "payment": {"method": method},
             "customer": {"name": "Test Customer", "phone": phone, "address": "12 Test Street", "flat": "4", "area": "Test Nagar", "city": "Pune", "state": "Maharashtra", "pin": "411001"},
             "items": [{"productId": self.p1["id"], "variantId": self.v1["id"], "qty": q1}]}
        if rid:
            b["requestId"] = rid
        return b

    def count(self) -> int:
        with connect_db() as db:
            return int(db.fetchone("SELECT COUNT(*) AS n FROM orders")["n"])

    def fresh_limits(self) -> None:
        with connect_db() as db:
            db.execute("DELETE FROM rate_limits")

    def test_same_request_sent_again_returns_the_first_order(self) -> None:
        self.fresh_limits(); set_stock(self.p1["id"], self.v1["id"], 1)
        n = self.count(); rid = "repeat-0123456789abcdef"
        st, a = call("POST", "/api/orders", self.body(rid), PUBLIC); self.assertEqual(st, 201, a)
        set_stock(self.p1["id"], self.v1["id"], 0)   # the last unit has gone since: the retry must still find its order
        st, b = call("POST", "/api/orders", self.body(rid), PUBLIC); self.assertEqual(st, 201, b)
        self.assertEqual(a["order"]["orderId"], b["order"]["orderId"]); self.assertEqual((a["repeated"], b["repeated"]), (False, True))
        self.assertEqual(self.count(), n + 1); set_stock(self.p1["id"], self.v1["id"], 50)

    def test_ten_copies_at_once_make_one_order(self) -> None:
        from concurrent.futures import ThreadPoolExecutor
        self.fresh_limits(); set_stock(self.p1["id"], self.v1["id"], 50); n = self.count(); rid = "parallel-0123456789abcdef"
        with ThreadPoolExecutor(10) as ex:
            out = list(ex.map(lambda _: call("POST", "/api/orders", self.body(rid), PUBLIC), range(10)))
        self.assertEqual({st for st, _ in out}, {201}, out); self.assertEqual(len({p["order"]["orderId"] for _, p in out}), 1); self.assertEqual(self.count(), n + 1)

    def test_switching_upi_to_pay_later_keeps_one_order(self) -> None:
        self.fresh_limits(); set_stock(self.p1["id"], self.v1["id"], 50); n = self.count(); rid = "switch-0123456789abcdef"
        _, a = call("POST", "/api/orders", self.body(rid, "upi"), PUBLIC); st, b = call("POST", "/api/orders", self.body(rid, "later"), PUBLIC)
        self.assertEqual(st, 201, b); self.assertEqual(a["order"]["orderId"], b["order"]["orderId"]); self.assertEqual(b["order"]["paymentMethod"], "later")
        self.assertIn("Not paid yet", b["order"]["whatsappMessage"]); self.assertNotIn("UPI", b["order"]["whatsappMessage"]); self.assertEqual(self.count(), n + 1)

    def test_request_id_cannot_fetch_or_replace_another_order(self) -> None:
        self.fresh_limits(); set_stock(self.p1["id"], self.v1["id"], 50); rid = "guard-0123456789abcdef"
        _, a = call("POST", "/api/orders", self.body(rid), PUBLIC); n = self.count()
        for other in (self.body(rid, phone="9123456780"), self.body(rid, q1=2)):
            st, p = call("POST", "/api/orders", other, PUBLIC); self.assertEqual(st, 409, p); self.assertEqual(p["details"]["code"], "request_used"); self.assertNotIn("order", p)
        call("POST", "/api/orders/status", {"orderId": a["order"]["orderId"], "status": "cancelled"})
        self.assertEqual(call("POST", "/api/orders", self.body(rid), PUBLIC)[0], 409)   # a cancelled order is never shown as confirmed
        self.assertEqual(call("POST", "/api/orders", self.body("bad id!"), PUBLIC)[0], 400); self.assertEqual(self.count(), n)

    def attempt_body(self, rid: str, **kw) -> dict:
        body = {"requestId": rid, "mode": "Home Delivery", "payment": {"method": "later"},
                "customer": {"name": "Test Customer", "phone": "9876543210", "flat": "Flat 4B", "address": "12 Test Street", "area": "Test Nagar",
                             "city": "Pune", "state": "Maharashtra", "pin": "411001"},
                "items": [{"productId": self.p1["id"], "variantId": self.v1["id"], "qty": 1}]}
        body["customer"].update(kw.pop("customer", {})); body.update(kw)
        return body

    def orders_count(self) -> int:
        with connect_db() as db:
            return int(db.fetchone("SELECT COUNT(*) AS n FROM orders")["n"])

    def test_lost_answer_is_found_again_by_its_key(self) -> None:
        rid = "a1" * 16
        ask = lambda key: call("POST", "/api/orders/attempt", {"requestId": key}, PUBLIC)
        self.assertEqual(ask(rid), (200, {"found": False}))
        st, first = call("POST", "/api/orders", self.attempt_body(rid), PUBLIC); self.assertEqual(st, 201, first)
        before = self.orders_count(); st, got = ask(rid)
        self.assertEqual(st, 200); self.assertTrue(got["found"]); self.assertEqual(got["order"], first["order"])
        self.assertEqual(self.orders_count(), before)          # asking creates nothing
        self.assertEqual(ask("b2" * 16), (200, {"found": False}))
        for bad in (None, "", "short", 5, ["a1" * 16], "a1" * 15 + "%'"):
            self.assertEqual(ask(bad)[0], 400)

    def test_lookups_are_limited(self) -> None:
        with connect_db() as db:
            db.execute("DELETE FROM rate_limits")
        codes = [call("POST", "/api/orders/attempt", {"requestId": "c3" * 16}, PUBLIC)[0] for _ in range(121)]
        self.assertEqual((codes[119], codes[120]), (200, 429))
        with connect_db() as db:
            db.execute("DELETE FROM rate_limits")

    def test_refusals_say_why_in_plain_words(self) -> None:
        before = self.orders_count(); n = iter(range(100, 200))
        def refused(**kw):
            st, res = call("POST", "/api/orders", self.attempt_body(f"{next(n)}" + "d" * 20, **kw), PUBLIC)
            self.assertIn(st, (400, 409), res); return res["error"], res["details"]
        item = lambda q, p=self.p1["id"]: [{"productId": p, "variantId": self.v1["id"], "qty": q}]
        old = stock(self.p1["id"], self.v1["id"]); set_stock(self.p1["id"], self.v1["id"], 2)
        msg, why = refused(items=item(3)); self.assertEqual((why["code"], why["available"], why["productId"]), ("stock", 2, self.p1["id"])); self.assertIn("Only 2 unit(s)", msg)
        set_stock(self.p1["id"], self.v1["id"], 0); msg, why = refused(items=item(1)); self.assertEqual((why["code"], why["available"]), ("stock", 0))
        set_stock(self.p1["id"], self.v1["id"], old)
        msg, why = refused(items=item(1, "no-such-product")); self.assertEqual(why["code"], "unavailable"); self.assertNotIn("no-such-product", msg)
        self.assertEqual(refused(customer={"pin": "12"})[1], {"code": "address", "field": "pin"})
        self.assertEqual(refused(customer={"address": ""})[1], {"code": "address", "field": "address"})
        self.assertEqual(refused(customer={"phone": "123"})[1], {"code": "details", "field": "phone"})
        self.assertEqual(self.orders_count(), before)

    def test_a_fault_before_saving_is_reported_as_not_saved(self) -> None:
        import api.index as index
        real = index.create_order; before = self.orders_count()
        def broken(db, body):
            real(db, body); raise RuntimeError("relation orders at postgres://secret")
        index.create_order = broken
        try:
            st, res = call("POST", "/api/orders", self.attempt_body("e5" * 16), PUBLIC)
        finally:
            index.create_order = real
        self.assertEqual((st, res["details"]), (503, {"code": "not_saved"})); self.assertNotIn("postgres", json.dumps(res))
        self.assertEqual(self.orders_count(), before)
        self.assertEqual(call("POST", "/api/orders/attempt", {"requestId": "e5" * 16}, PUBLIC), (200, {"found": False}))

    def test_without_a_request_id_nothing_changes(self) -> None:
        self.fresh_limits(); set_stock(self.p1["id"], self.v1["id"], 50); n = self.count()
        a = call("POST", "/api/orders", self.body(None), PUBLIC)[1]; b = call("POST", "/api/orders", self.body(None), PUBLIC)[1]
        self.assertNotEqual(a["order"]["orderId"], b["order"]["orderId"]); self.assertEqual(self.count(), n + 2)

    def test_detail_lists_every_product_with_totals(self) -> None:
        o = self.place(3, 2)
        d = self.detail(o["orderId"])
        items = d["order"]["items"]
        self.assertEqual(len(items), 2)
        self.assertEqual({i["productId"] for i in items}, {self.p1["id"], self.p2["id"]})
        for it in items:
            self.assertAlmostEqual(it["lineTotal"], it["unitPrice"] * it["qty"], places=2)
            self.assertTrue(it["label"])
        self.assertAlmostEqual(d["order"]["subtotal"], sum(i["lineTotal"] for i in items), places=2)
        self.assertEqual(d["order"]["customer"]["pin"], "411001")
        self.assertEqual(d["order"]["customer"]["instructions"], "Ring twice")

    def test_detail_requires_admin(self) -> None:
        o = self.place()
        for path in (f"/api/orders/detail?id={o['orderId']}", f"/api/orders/pdf?id={o['orderId']}", f"/api/orders/whatsapp?id={o['orderId']}"):
            st, _ = call("GET", path, headers=PUBLIC)
            self.assertEqual(st, 401, path)
        st, _ = call("POST", "/api/orders/prepare", {"orderId": o["orderId"], "all": True}, PUBLIC)
        self.assertEqual(st, 401)
        evil = {**ADMIN, "Origin": "https://evil.example"}
        st, _ = call("POST", "/api/orders/prepare", {"orderId": o["orderId"], "all": True}, evil)
        self.assertEqual(st, 403)

    # ------------------------------------------------------------------ 2. stock policy
    def test_viewing_never_changes_stock_and_confirm_deducts_once(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 20)
        o = self.place(4, 1)
        for _ in range(3):
            self.detail(o["orderId"])
        self.assertEqual(stock(self.p1["id"], self.v1["id"]), 20, "viewing must not touch stock")
        d = self.detail(o["orderId"])
        inv = next(i for i in d["order"]["items"] if i["productId"] == self.p1["id"])["inventory"]
        self.assertEqual((inv["available"], inv["after"], inv["short"]), (20, 16, 0))
        call("POST", "/api/orders/status", {"orderId": o["orderId"], "status": "confirmed"})
        self.assertEqual(stock(self.p1["id"], self.v1["id"]), 16)
        for s in ("preparing", "packed", "ready", "dispatched"):
            st, res = call("POST", "/api/orders/status", {"orderId": o["orderId"], "status": s})
            self.assertEqual(st, 200, res)
        self.assertEqual(stock(self.p1["id"], self.v1["id"]), 16, "moving along must not deduct again")
        d = self.detail(o["orderId"])
        inv = next(i for i in d["order"]["items"] if i["productId"] == self.p1["id"])["inventory"]
        self.assertEqual((inv["available"], inv["after"]), (20, 16), "reserved stock counts for this order")

    def test_cancel_returns_stock_once(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 10)
        o = self.place(3, 1)
        call("POST", "/api/orders/status", {"orderId": o["orderId"], "status": "confirmed"})
        self.assertEqual(stock(self.p1["id"], self.v1["id"]), 7)
        st, _ = call("POST", "/api/orders/status", {"orderId": o["orderId"], "status": "cancelled"})
        self.assertEqual(st, 200)
        self.assertEqual(stock(self.p1["id"], self.v1["id"]), 10)
        call("POST", "/api/orders/status", {"orderId": o["orderId"], "status": "cancelled"})
        self.assertEqual(stock(self.p1["id"], self.v1["id"]), 10)

    def test_short_stock_blocks_confirm_and_is_flagged(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 2)
        o = self.place(1, 1)
        set_stock(self.p1["id"], self.v1["id"], 0)     # sold out after the order was placed
        d = self.detail(o["orderId"])
        inv = next(i for i in d["order"]["items"] if i["productId"] == self.p1["id"])["inventory"]
        self.assertEqual(inv["state"], "short")
        self.assertTrue(any(r["short"] for r in d["restock"]))
        st, res = call("POST", "/api/orders/status", {"orderId": o["orderId"], "status": "confirmed"})
        self.assertEqual(st, 409, res)
        self.assertIn("Not enough stock", res["error"])
        set_stock(self.p1["id"], self.v1["id"], 25)

    # ------------------------------------------------------------------ checklist
    def test_checklist_progress_and_packing(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 25)
        set_stock(self.p2["id"], self.v2["id"], 25)
        o = self.place(1, 1)
        call("POST", "/api/orders/status", {"orderId": o["orderId"], "status": "confirmed"})
        key = f"{self.p1['id']}|{self.v1['id']}"
        st, d = call("POST", "/api/orders/prepare", {"orderId": o["orderId"], "key": key, "prepared": True})
        self.assertEqual(st, 200, d)
        self.assertEqual((d["prep"]["prepared"], d["prep"]["total"]), (1, 2))
        self.assertEqual(d["order"]["status"], "preparing", "first tick moves a confirmed order to Preparing")
        call("POST", "/api/orders/prepare", {"orderId": o["orderId"], "all": True})
        st, d = call("POST", "/api/orders/status", {"orderId": o["orderId"], "status": "packed"})
        self.assertEqual(d["prep"]["prepared"], 2)
        st, res = call("POST", "/api/orders/prepare", {"orderId": o["orderId"], "key": key, "prepared": False})
        self.assertEqual(st, 400, "can't untick a packed order")
        kinds = [a["kind"] for a in d["activity"]]
        self.assertIn("prepared", kinds)
        self.assertIn("status", kinds)

    # ------------------------------------------------------------------ 4. payments
    def test_payment_rules(self) -> None:
        o = self.place(1, 1, method="upi")
        d = self.detail(o["orderId"])
        self.assertEqual(d["order"]["payment"]["status"], "unpaid", "checkout never marks an order as paid")
        self.assertEqual(d["order"]["checkout"]["customerRef"], "CUSTREF123")
        total = d["order"]["grandTotal"]
        oid = o["orderId"]
        bad = [
            ({"via": "upi", "txnId": "", "amount": total}, "transaction ID"),
            ({"via": "upi", "txnId": "ABC 123 456", "amount": total - 1}, "less than"),
            ({"via": "upi", "txnId": "UTR998877", "amount": total, "paidAt": "2099-01-01T10:00"}, "future"),
        ]
        for body, msg in bad:
            st, res = call("POST", "/api/orders/payment", {"orderId": oid, "action": "record", **body})
            self.assertEqual(st, 400, res)
            self.assertIn(msg, res["error"])
        st, res = call("POST", "/api/orders/payment", {"orderId": oid, "status": "paid"})
        self.assertEqual(st, 400, "paid needs a recorded transaction")
        st, d = call("POST", "/api/orders/payment", {"orderId": oid, "action": "record", "via": "upi", "txnId": "utr 4455 6677", "amount": total})
        self.assertEqual(st, 200, d)
        p = d["order"]["payment"]
        self.assertEqual((p["status"], p["txnId"], p["verifiedBy"]), ("paid", "UTR44556677", "owner"))
        st, res = call("POST", "/api/orders/payment", {"orderId": oid, "action": "record", "via": "upi", "txnId": "UTR00001111", "amount": total})
        self.assertEqual(st, 409, "can't record twice")
        o2 = self.place(1, 1)
        st, res = call("POST", "/api/orders/payment", {"orderId": o2["orderId"], "action": "record", "via": "upi", "txnId": "UTR44556677", "amount": 99999})
        self.assertEqual(st, 409, res)
        self.assertIn(oid, res["error"])
        st, res = call("POST", "/api/orders/payment", {"orderId": oid, "status": "refunded"})
        self.assertEqual(st, 400, "refund needs a reason")
        st, d = call("POST", "/api/orders/payment", {"orderId": oid, "status": "refunded", "reason": "Customer returned"})
        self.assertEqual(d["order"]["payment"]["status"], "refunded")

    def test_orders_cannot_be_deleted(self) -> None:
        o = self.place()
        st, res = call("DELETE", f"/api/orders?id={o['orderId']}")
        self.assertEqual(st, 405, res)
        self.assertEqual(self.detail(o["orderId"])["order"]["orderId"], o["orderId"])

    # ------------------------------------------------------------------ 5. WhatsApp
    def test_whatsapp_message_uses_business_number_and_real_data(self) -> None:
        st, res = call("PUT", "/api/settings", {"businessWhatsappNumber": "12345"})
        self.assertEqual(st, 400, "invalid numbers are refused")
        call("PUT", "/api/settings", {"businessWhatsappNumber": "+91 98111 22334"})
        st, pub = call("GET", "/api/settings", headers=PUBLIC)
        self.assertNotIn("businessWhatsappNumber", pub["settings"], "internal number isn't public")
        o = self.place(2, 1)
        st, wa = call("GET", f"/api/orders/whatsapp?id={o['orderId']}")
        self.assertEqual(st, 200, wa)
        self.assertEqual(wa["number"], "919811122334")
        self.assertTrue(wa["url"].startswith("https://wa.me/919811122334?text="))
        t = wa["text"]
        self.assertIn(o["orderId"], t)
        self.assertIn(self.p1["displayName"], t)
        self.assertIn("Quantity: 2 ×", t)
        self.assertIn("not yet verified", t)
        self.assertIn("411001", t)
        os.environ["BUSINESS_WHATSAPP_NUMBER"] = "919000000001"
        try:
            st, wa = call("GET", f"/api/orders/whatsapp?id={o['orderId']}")
            self.assertEqual((wa["number"], wa["source"]), ("919000000001", "env"))
        finally:
            os.environ.pop("BUSINESS_WHATSAPP_NUMBER", None)
        st, res = call("POST", "/api/orders/activity", {"orderId": o["orderId"], "kind": "whatsapp_sent"})
        self.assertEqual(st, 400, "the browser can't claim a message was sent")
        call("POST", "/api/orders/activity", {"orderId": o["orderId"], "kind": "whatsapp_opened"})
        kinds = [a["kind"] for a in self.detail(o["orderId"])["activity"]]
        self.assertIn("whatsapp_prepared", kinds)
        self.assertIn("whatsapp_opened", kinds)
        self.assertFalse(any("sent" in k or "deliver" in k for k in kinds))

    def test_new_order_message_does_not_claim_paid(self) -> None:
        st, res = call("POST", "/api/orders", {
            "mode": "Store Pickup", "payment": {"method": "upi", "ref": "ABC"},
            "customer": {"name": "Upi Tester", "phone": "9876543211"},
            "items": [{"productId": self.p1["id"], "variantId": self.v1["id"], "qty": 1}],
        }, PUBLIC)
        self.assertEqual(st, 201, res)
        blob = json.dumps(res)
        self.assertNotIn("Paid via UPI", blob)

    # ------------------------------------------------------------------ customer tracking
    def track(self, oid, phone):
        with connect_db() as db:
            db.execute("DELETE FROM rate_limits WHERE bucket = ?", ("track:127.0.0.1",))
        return call("POST", "/api/orders/track", {"orderId": oid, "phone": phone}, PUBLIC)

    def test_customer_tracks_with_order_number_and_phone_only(self) -> None:
        o = self.place(1, 1, "upi")
        st, t = self.track(o["orderId"].lower(), "+91 98765 43210")
        self.assertEqual(st, 200, t)
        self.assertEqual((t["orderId"], t["status"], t["statusLabel"], t["grandTotal"]), (o["orderId"], "new", "Pending", o["grandTotal"]))
        self.assertEqual((t["payStatus"], t["paymentVerified"], t["trackingId"]), ("PENDING", False, ""))
        self.assertEqual([e["label"] for e in t["events"]], ["Order placed"])
        blob = json.dumps(t)
        for private in ("Test Customer", "9876543210", "Ring twice", "CUSTREF123"):
            self.assertNotIn(private, blob)
        self.assertEqual(t["address"], ["Flat 4B, 12 Test Street", "Test Nagar, Pune", "Maharashtra – 411001"])   # the customer's own, after both matched
        self.assertEqual([(i["name"], i["qty"], i["lineTotal"]) for i in t["items"]], [(i["displayName"], i["qty"], i["lineTotal"]) for i in o["items"]])
        self.assertEqual(t["delivery"], {"step": "", "startedAt": "", "startedAtIST": "", "live": None})
        wrong_phone, wrong_id = self.track(o["orderId"], "9876543219"), self.track("PL-ZZZZZZ", "9876543210")
        self.assertEqual(wrong_phone[0], 404)
        self.assertEqual(wrong_phone, wrong_id, "the answer must not reveal which part was wrong")
        for bad in ("", None, "3210", [], {}):
            self.assertEqual(self.track(o["orderId"], bad)[0], 404)
        self.assertEqual(call("GET", f"/api/orders/track?orderId={o['orderId']}&phone=9876543210", headers=PUBLIC)[0], 404)

    def test_tracking_follows_the_real_order(self) -> None:
        set_stock(self.p1["id"], self.v1["id"], 20)
        set_stock(self.p2["id"], self.v2["id"], 20)
        o = self.place(1, 1)
        call("POST", "/api/orders/status", {"orderId": o["orderId"], "status": "confirmed"})
        t = self.track(o["orderId"], "9876543210")[1]
        self.assertEqual((t["status"], [e["label"] for e in t["events"]]), ("confirmed", ["Order placed", "Confirmed"]))
        with connect_db() as db:
            if db.mode != "postgres":
                return
            db.execute("CREATE SCHEMA IF NOT EXISTS portal")
            db.execute("CREATE TABLE IF NOT EXISTS portal.order_meta (order_id TEXT PRIMARY KEY, courier TEXT, tracking_id TEXT)")
            db.execute("INSERT INTO portal.order_meta VALUES (?, ?, ?)", (o["orderId"], "Test Courier", "AWB123456"))
        t = self.track(o["orderId"], "9876543210")[1]
        self.assertEqual((t["courier"], t["trackingId"]), ("Test Courier", "AWB123456"))

    def test_tracking_guesses_are_limited(self) -> None:
        self.track("PL-ZZZZZZ", "9876543210")
        codes = [call("POST", "/api/orders/track", {"orderId": "PL-ZZZZZZ", "phone": "9876543210"}, PUBLIC)[0] for _ in range(45)]
        self.assertEqual((codes[0], codes[-1]), (404, 429))

    def test_a_right_answer_does_not_use_up_the_guesses(self) -> None:
        o = self.place(1, 1)
        self.track("PL-ZZZZZZ", "9876543210")
        ask = lambda oid: call("POST", "/api/orders/track", {"orderId": oid, "phone": "9876543210"}, PUBLIC)[0]
        self.assertEqual({ask(o["orderId"]) for _ in range(60)}, {200})        # a page that keeps itself up to date
        for _ in range(45):
            ask("PL-ZZZZZZ")
        self.assertEqual(ask(o["orderId"]), 429, "once blocked, a right guess must not be told apart from a wrong one")

    def test_private_notes_on_a_status_stay_private(self) -> None:
        """The Admin Portal writes 'Packed → Dispatched · its private note'."""
        o = self.place(1, 1)
        with connect_db() as db:
            for n, line in enumerate(("Pending → Confirmed", "Confirmed → Dispatched · Out for delivery with Secret Name")):
                db.execute("INSERT INTO order_activity (id, order_id, at, kind, admin_id, detail) VALUES (?, ?, ?, 'status', '', ?)", (f"n{n}{o['orderId']}", o["orderId"], f"2026-12-25T0{n + 1}:00:00Z", line))
            db.execute("UPDATE orders SET status = 'dispatched' WHERE order_id = ?", (o["orderId"],))
        t = self.track(o["orderId"], "9876543210")[1]
        self.assertNotIn("Secret Name", json.dumps(t))
        self.assertEqual([e["label"] for e in t["events"]], ["Order placed", "Confirmed", "Dispatched"])
        self.assertEqual((t["stages"]["dispatched"]["at"], t["stages"]["dispatched"]["atIST"]), ("2026-12-25T02:00:00Z", "25 Dec 2026, 7:30 AM IST"))
        self.assertNotIn("packed", t["stages"], "a step nobody recorded has no time")

    def test_arrival_estimate_needs_real_movement(self) -> None:
        home, at = (19.05, 72.90), lambda km: (19.05 + km / 111.19, 72.90)
        self.assertEqual(ORD._eta([(0, at(4)), (600, at(2))], home), [10, 15])            # 2 km closer in 10 minutes, 2 km to go
        self.assertIsNone(ORD._eta([(0, at(2)), (600, at(2))], home), "standing still")
        self.assertIsNone(ORD._eta([(0, at(2)), (600, at(4))], home), "driving away")
        self.assertIsNone(ORD._eta([(0, at(4)), (30, at(3.8))], home), "too short to tell")
        self.assertIsNone(ORD._eta([(0, at(2))], home))

    def test_live_trip(self) -> None:
        with connect_db() as db:
            if db.mode != "postgres":
                self.skipTest("deliveries are kept in the shared Postgres database")
            db.execute("CREATE SCHEMA IF NOT EXISTS portal")
            for ddl in PORTAL_TABLES:
                db.execute(ddl)
        o = self.place(1, 1)
        oid, now = o["orderId"], int(time.time() * 1000)
        run = lambda sql, *a: self._run(sql, a)
        look = lambda: self.track(oid, "9876543210")[1]
        run("UPDATE orders SET status = 'dispatched', customer_json = ? WHERE order_id = ?", json.dumps({"flat": "1", "pinnedLocation": {"lat": 19.05, "lng": 72.90}}), oid)
        self.assertEqual((look()["delivery"]["step"], look()["delivery"]["live"]), ("", None))           # sent some other way
        did = run("INSERT INTO portal.deliveries(order_id, rider_name, status, assigned_by, assigned_at, status_at, note, reason) VALUES(?, 'Secret Rider', 'out', 'x', ?, ?, 'secret note', 'secret reason') RETURNING id", oid, now, now)
        tid = run("INSERT INTO portal.delivery_trips(delivery_id, started_at, gps) VALUES(?, ?, 0) RETURNING id", did, now - 600000)
        d = look()["delivery"]
        self.assertEqual((d["step"], d["live"]), ("out", None), "a trip without a position shows none")
        self.assertTrue(d["startedAtIST"])
        run("UPDATE portal.delivery_trips SET last_lat = 19.068, last_lng = 72.90, last_at = ? WHERE id = ?", now, tid)
        live = look()["delivery"]["live"]
        self.assertEqual((live["lat"], live["home"], live["km"], live["etaMinutes"]), (19.068, {"lat": 19.05, "lng": 72.9}, 2.0, None))
        self.assertLess(live["ageSeconds"], 30)
        run("INSERT INTO portal.delivery_points(trip_id, at, lat, lng) VALUES(?, ?, 19.086, 72.90)", tid, now - 600000)
        t = look()
        self.assertEqual(t["delivery"]["live"]["etaMinutes"], [10, 15])
        self.assertNotIn("ecret", json.dumps(t))
        run("UPDATE portal.delivery_trips SET last_at = ? WHERE id = ?", now - 900000, tid)
        live = look()["delivery"]["live"]
        self.assertEqual((live["etaMinutes"], live["ageSeconds"] > 850), (None, True), "an old position gives no arrival time")
        run("UPDATE orders SET customer_json = ? WHERE order_id = ?", "{}", oid)
        self.assertEqual((look()["delivery"]["live"]["home"], look()["delivery"]["live"]["km"]), (None, None))
        run("UPDATE portal.deliveries SET status = 'customer_unavailable' WHERE id = ?", did)
        d = look()["delivery"]
        self.assertEqual((d["step"], d["problem"], d["live"]), ("problem", "customer_unavailable", None))
        run("UPDATE portal.deliveries SET status = 'delivered', active = 0 WHERE id = ?", did)
        self.assertEqual(look()["delivery"]["step"], "")
        run("UPDATE orders SET status = 'completed' WHERE order_id = ?", oid)
        d = look()["delivery"]
        self.assertEqual((d["live"], bool(d["startedAtIST"])), (None, True), "nobody is followed after the delivery, even if the trip was left open")

    def _run(self, sql, args):
        with connect_db() as db:
            if "RETURNING" in sql:
                return db.fetchone(sql, args)["id"]
            db.execute(sql, args)

    # ------------------------------------------------------------------ 6. PDF
    def test_pdf_is_a_real_multi_page_document(self) -> None:
        with connect_db() as db:
            rows = db.fetchall("SELECT p.id pid, v.id vid FROM products p JOIN product_variants v ON v.product_id = p.id WHERE v.price IS NOT NULL")
            for r in rows:
                db.execute("UPDATE product_variants SET stock_qty = 50, available = 1 WHERE product_id = ? AND id = ?", (r["pid"], r["vid"]))
        items = [{"productId": r["pid"], "variantId": r["vid"], "qty": 1} for r in rows[:40]]
        st, res = call("POST", "/api/orders", {"mode": "Home Delivery", "payment": {"method": "later"},
                                                "customer": {"name": "Big Order", "phone": "9876543212", "flat": "1", "address": "1 Road", "area": "Camp", "city": "Pune", "pin": "411001", "state": "Maharashtra"},
                                                "items": items}, PUBLIC)
        self.assertEqual(st, 201, res)
        oid = res["order"]["orderId"]
        status, payload, _ = dispatch_api_request("GET", f"/api/orders/pdf?id={oid}&download=1", ADMIN, b"", "127.0.0.1")
        self.assertEqual(status, 200)
        self.assertIsInstance(payload, BinaryBody)
        self.assertTrue(payload.data.startswith(b"%PDF"))
        disp = dict(payload.headers)["Content-Disposition"]
        self.assertIn(f'attachment; filename="Paramparik-Life-Order-{oid}.pdf"', disp)
        self.assertGreaterEqual(payload.data.count(b"/Type /Page\n") + payload.data.count(b"/Type /Page "), 2)
        kinds = [a["kind"] for a in self.detail(oid)["activity"]]
        self.assertIn("pdf_downloaded", kinds)

    # ------------------------------------------------------------------ 7. Down for a while (503) is not the same as broken (500)
    def test_an_unreachable_database_is_reported_as_down(self) -> None:
        places = [{"SQLITE_PATH": _TMP, "DATABASE_URL": ""}]   # a folder can't be opened as a database
        try:
            import psycopg  # noqa: F401
            places.append({"DATABASE_URL": "postgresql://nobody:secret-word@127.0.0.1:1/none?connect_timeout=2"})
        except ImportError:
            pass
        for env in places:
            with mock.patch.dict(os.environ, env):
                for method, path, body in (("GET", "/api/health", None), ("GET", "/api/catalog", None), ("POST", "/api/orders/track", {"orderId": "PL-ABCDEF", "phone": "9876543210"})):
                    st, res = call(method, path, body, PUBLIC)
                    self.assertEqual((st, res["details"]["code"]), (503, "unavailable"), path)
                    self.assertNotIn("secret-word", json.dumps(res))
                st, res = call("POST", "/api/orders", {"items": []}, PUBLIC)
                self.assertEqual((st, res["details"]["code"]), (503, "not_saved"))
        self.assertEqual(call("GET", "/api/health", headers=PUBLIC)[0], 200)

    def test_an_unexpected_failure_stays_a_500_without_details(self) -> None:
        with mock.patch("api.index.connect_db", side_effect=ValueError("inner secret")):
            st, res = call("GET", "/api/health", headers=PUBLIC)
        self.assertEqual(st, 500)
        self.assertNotIn("secret", json.dumps(res))


if __name__ == "__main__":
    unittest.main()
