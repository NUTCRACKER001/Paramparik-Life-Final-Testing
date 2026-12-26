"""The shop follows the admin portal's business settings, and leaves stock alone when branches are on.

Run:  TEST_DATABASE_URL=<a throwaway LOCAL Postgres database> python3 tests/test_business.py
"""

from __future__ import annotations

import json
import os
import sys
import unittest
from pathlib import Path

URL = os.environ.get("TEST_DATABASE_URL", "")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.update({"DATABASE_URL": URL, "POSTGRES_URL": "", "VERCEL": "", "VERCEL_ENV": "", "ENV": "development", "ADMIN_ID": "owner", "ADMIN_PASSWORD": "test-only-password", "SESSION_SECRET": "x" * 48})
from api.index import dispatch_api_request  # noqa: E402
from backend import business  # noqa: E402
from backend.auth import COOKIE_NAME, create_session_token  # noqa: E402
from backend.db import connect_db  # noqa: E402

PUB = {"Host": "shop.test", "Origin": "http://shop.test"}
ADMIN = {**PUB, "Cookie": f"{COOKIE_NAME}={create_session_token('owner')}"}


def call(method, path, body=None, headers=None):
    status, payload, _ = dispatch_api_request(method, path, headers or PUB, json.dumps(body).encode() if body is not None else b"", "127.0.0.1")
    return status, payload


def order(method="later", qty=1):
    return {"mode": "Home Delivery", "payment": {"method": method}, "items": [{"productId": PID, "variantId": VID, "qty": qty}],
            "customer": {"name": "Asha Verma", "phone": "9876543210", "address": "12 Test Street", "flat": "4", "area": "Test Nagar", "city": "Pune", "state": "Maharashtra", "pin": "411001"}}


def put(**kv):
    with connect_db() as db:
        db.execute("CREATE SCHEMA IF NOT EXISTS portal")
        db.execute("CREATE TABLE IF NOT EXISTS portal.settings (key TEXT PRIMARY KEY, value TEXT, updated_at BIGINT, updated_by TEXT)")
        db.execute("DELETE FROM portal.settings")
        for k, v in kv.items():
            db.execute("INSERT INTO portal.settings(key, value) VALUES(?, ?)", (k, v))


@unittest.skipUnless(URL, "set TEST_DATABASE_URL to a throwaway local Postgres database")
class BusinessSettings(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        global PID, VID, PRICE
        with connect_db() as db:
            db.execute("DROP SCHEMA IF EXISTS portal CASCADE")
            row = db.fetchone("SELECT v.product_id p, v.id v, v.price c FROM product_variants v JOIN products p ON p.id = v.product_id WHERE p.active = 1 AND v.available = 1 AND v.stock_qty > 5 AND v.price > 0 ORDER BY v.price LIMIT 1")
        PID, VID, PRICE = row["p"], row["v"], float(row["c"])

    @classmethod
    def tearDownClass(cls):  # leave no settings behind for other tests on the same database
        with connect_db() as db:
            db.execute("DROP SCHEMA IF EXISTS portal CASCADE")

    def test_1_without_the_portal_nothing_changes(self):
        s, d = call("GET", "/api/settings")
        self.assertEqual(s, 200)
        b = d["settings"]["business"]
        self.assertEqual((b["acceptingOrders"], b["payUpi"], b["payLater"], b["minOrder"], b["popup"], b["name"]), (True, True, True, None, None, ""))
        self.assertEqual(call("POST", "/api/orders", order())[0], 201)

    def test_2_settings_reach_the_shop_and_bad_values_dont(self):
        put(business_name="Green Basket", brand_color="#1F5FBF", brand_accent="red;}", brand_logo="javascript:alert(1)", min_order="abc", notify_email="private@example.test", branches_enabled="")
        d = call("GET", "/api/settings")[1]
        b = d["settings"]["business"]
        self.assertEqual((b["name"], b["color"], b["accent"], b["logo"], b["minOrder"]), ("Green Basket", "#1F5FBF", "", "", None))
        self.assertNotIn("private@example.test", json.dumps(d), "the portal's private settings stay private")

    def test_3_paused_minimum_and_ways_to_pay_are_enforced_here_not_just_on_the_page(self):
        put(accepting_orders="", pause_message="Back on Monday")
        s, d = call("POST", "/api/orders", order())
        self.assertEqual((s, d["error"]), (409, "Back on Monday"))
        put(accepting_orders="1", min_order=str(PRICE * 2))
        self.assertEqual(call("POST", "/api/orders", order(qty=1))[0], 400)
        self.assertEqual(call("POST", "/api/orders", order(qty=2))[0], 201)
        put(pay_later_enabled="")
        self.assertEqual(call("POST", "/api/orders", order("later"))[0], 400)
        self.assertEqual(call("POST", "/api/orders", order("upi"))[0], 201)
        put(pay_later_enabled="", pay_upi_enabled="")
        self.assertEqual(call("POST", "/api/orders", order("upi"))[0], 201, "one way to pay always works")

    def test_4_popup_dates(self):
        put(popup_enabled="1", popup_title="Diwali", popup_from="2027-01-10", popup_until="2027-01-12")
        with connect_db() as db:
            self.assertEqual([bool(business.load(db, d)["popup"]) for d in ("2027-01-09", "2027-01-10", "2027-01-12", "2027-01-13")], [False, True, True, False])

    def test_5_with_branches_on_this_admin_cannot_touch_orders_or_stock(self):
        put()
        oid = call("POST", "/api/orders", order())[1]
        oid = oid.get("orderId") or oid.get("order", {}).get("orderId")
        put(branches_enabled="1")
        with connect_db() as db:
            before = db.fetchone("SELECT (SELECT string_agg(status || stock_deducted, ',' ORDER BY id) FROM orders) o, (SELECT sum(stock_qty) FROM product_variants) s, (SELECT count(*) FROM products) p")
        for m, p, b in [("PUT", "/api/orders", {"orderId": oid, "status": "confirmed"}), ("DELETE", "/api/orders", None), ("POST", "/api/orders/status", {"orderId": oid, "status": "confirmed"}), ("POST", "/api/orders/prepare", {"orderId": oid}), ("PUT", "/api/catalog", {"id": PID}), ("DELETE", "/api/catalog", None), ("POST", "/api/catalog", {}), ("POST", "/api/catalog/reset", {})]:
            s, d = call(m, p, b, ADMIN)
            self.assertEqual((s, d.get("error")), (409, business.BRANCH_MESSAGE), f"{m} {p}")
        with connect_db() as db:
            self.assertEqual(db.fetchone("SELECT (SELECT string_agg(status || stock_deducted, ',' ORDER BY id) FROM orders) o, (SELECT sum(stock_qty) FROM product_variants) s, (SELECT count(*) FROM products) p"), before)
        self.assertEqual(call("PUT", "/api/orders", {"orderId": oid, "status": "confirmed"})[0], 401, "still signed-in only")
        self.assertEqual(call("POST", "/api/orders", order())[0], 201, "customers can still order")


if __name__ == "__main__":
    unittest.main()
