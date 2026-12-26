"""Vercel Python Serverless Function entrypoint + shared HTTP API dispatcher.

All /api/* routes are rewritten here via vercel.json, and server.py calls
dispatch_api_request() directly for local development and testing.
"""

from __future__ import annotations

import json
import os
import sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.auth import (  # noqa: E402
    get_admin_config,
    is_production,
)
from backend.db import DatabaseConfigError, DatabaseUnavailable, connect_db, get_db_info  # noqa: E402
from backend import gateway, notify, orders as ORD, payments as PAY, promotions, stores  # noqa: E402
from backend.service import (  # noqa: E402
    ApiError,
    check_rate_limit,
    refuse_if_limited,
    create_order,
    find_attempt,
    get_catalog,
    get_policies,
    get_settings,
)

MAX_BODY_BYTES = 256 * 1024  # 256 KB cap protects against oversized JSON payloads


class BinaryBody:
    """A non-JSON response (the order PDF). Both the Vercel handler and server.py understand it."""

    def __init__(self, data: bytes, content_type: str, headers: list[tuple[str, str]] | None = None) -> None:
        self.data = data
        self.content_type = content_type
        self.headers = headers or []


def clean_text_safe(value: Any, max_len: int = 40) -> str:
    return str(value or "").strip()[:max_len]


def _client_ip(headers: Any, remote_addr: str = "") -> str:
    fwd = headers.get("X-Forwarded-For") or headers.get("x-forwarded-for") or ""
    if fwd:
        return fwd.split(",", 1)[0].strip()[:64]
    return (remote_addr or "local")[:64]


def _is_secure_request(headers: Any) -> bool:
    proto = (headers.get("X-Forwarded-Proto") or headers.get("x-forwarded-proto") or "").lower()
    return is_production() or proto == "https"


def _header(headers: Any, *names: str) -> str:
    for n in names:
        v = headers.get(n)
        if v:
            return str(v)
    return ""


def _normalize_api_path(raw_path: str, query: dict[str, list[str]]) -> str:
    # Vercel rewrite passes ?__path=... when mapping /api/(.*) -> /api/index
    if "__path" in query and query["__path"]:
        sub = query["__path"][0].strip("/")
        return f"/api/{sub}" if sub else "/api"
    parsed = urlparse(raw_path).path
    if parsed.endswith("/") and len(parsed) > 1:
        parsed = parsed[:-1]
    return parsed


def _parse_json(raw_body: bytes) -> dict[str, Any]:
    if not raw_body:
        return {}
    if len(raw_body) > MAX_BODY_BYTES:
        raise ApiError(413, "Request payload is too large.")
    try:
        parsed = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise ApiError(400, "Invalid JSON request body.") from exc
    if not isinstance(parsed, dict):
        raise ApiError(400, "JSON body must be an object.")
    return parsed


def dispatch_api_request(
    method: str,
    raw_path: str,
    headers: Any,
    raw_body: bytes = b"",
    remote_addr: str = "",
) -> tuple[int, dict[str, Any], list[tuple[str, str]]]:
    """Handles an /api/* HTTP request and returns (status, json_body, extra_headers)."""
    method = method.upper()
    parsed_url = urlparse(raw_path)
    query = parse_qs(parsed_url.query, keep_blank_values=False)
    path = _normalize_api_path(raw_path, query)
    extra_headers: list[tuple[str, str]] = []

    try:
        # 1. Health check (safe metadata only)
        if path == "/api/health" and method == "GET":
            info = get_db_info()
            if not info["configured"]:
                return (
                    503,
                    {"ok": False, "db": info["mode"], "dbConfigured": False, "adminConfigured": get_admin_config()["configured"]},
                    extra_headers,
                )
            with connect_db() as db:
                row = db.fetchone("SELECT COUNT(*) AS cnt FROM products")
                prod_count = int(row["cnt"]) if row else 0
            return (
                200,
                {
                    "ok": True,
                    "db": info["mode"],
                    "dbConfigured": True,
                    "adminConfigured": get_admin_config()["configured"],
                    "productsCount": prod_count,
                },
                extra_headers,
            )

        # 2. Catalogue endpoints (public read)
        if path == "/api/catalog" and method == "GET":
            with connect_db() as db:
                return (200, get_catalog(db, include_inactive=False), extra_headers)

        # 4. Settings + public policy records
        if path == "/api/payment-config" and method == "GET":
            return (200, gateway.public_config(), extra_headers)

        if path == "/api/settings" and method == "GET":
            with connect_db() as db:
                st = get_settings(db)
            st.pop("businessWhatsappNumber", None)
            return (200, {"settings": st}, extra_headers)

        if path == "/api/policies" and method == "GET":
            with connect_db() as db:
                return (200, get_policies(db), extra_headers)

        # 4b. Stores (public read), promotions (public active), payment webhook
        if path == "/api/stores" and method == "GET":
            with connect_db() as db:
                return (200, {"stores": stores.list_stores(db, active_only=True)}, extra_headers)

        if path == "/api/promotions/active" and method == "GET":
            with connect_db() as db:
                return (200, promotions.active_promotions(db), extra_headers)

        if path == "/api/payments/status" and method == "GET":
            oid = query.get("orderId", [""])[0]
            phone = query.get("phone", [""])[0]
            with connect_db() as db:
                return (200, PAY.payment_status(db, oid, phone), extra_headers)

        if path == "/api/webhooks/payment" and method == "POST":
            sig = _header(headers, "X-Payment-Signature", "x-payment-signature", "X-Razorpay-Signature", "x-razorpay-signature")
            with connect_db() as db:
                return (200, PAY.handle_webhook(db, raw_body, sig), extra_headers)

        # 6. Order customer endpoints under /api/orders/<id>/...
        if path.startswith("/api/orders/"):
            sub = path[len("/api/orders/"):]
            oid = query.get("id", [""])[0]
            parts = sub.split("/")
            # ---- customer-facing routes: /api/orders/<orderId>/<action> and /api/orders/track
            if sub == "track" and method == "POST":   # public; POST keeps the mobile number out of addresses and logs
                body = _parse_json(raw_body)
                ip = _client_ip(headers, remote_addr)
                with connect_db() as db:
                    # Wrong guesses are counted per connection. The page asks again by itself while an order is on its way, and many
                    # phones can share one connection, so a right answer counts only for its own order.
                    refuse_if_limited(db, f"track:{ip}", max_hits=40)
                    try:
                        found = ORD.track_order(db, body.get("orderId"), body.get("phone"))
                    except ORD.OrderError:
                        check_rate_limit(db, f"track:{ip}", max_hits=40, window_seconds=600)
                        db.conn.commit()   # it must count although it ends in an error
                        raise
                    check_rate_limit(db, f"tracked:{found['orderId']}", max_hits=200, window_seconds=600)
                    return (200, found, extra_headers)
            if sub == "attempt" and method == "POST":   # public; "did my order go through?" after a lost connection
                body = _parse_json(raw_body)
                ip = _client_ip(headers, remote_addr)
                with connect_db() as db:
                    check_rate_limit(db, f"attempt:{ip}", max_hits=120, window_seconds=600)
                    db.conn.commit()
                    return (200, find_attempt(db, body.get("requestId")), extra_headers)

            if len(parts) == 2 and parts[1] in ("payment-status", "payment-attempt", "gateway-checkout", "whatsapp-dispatch"):
                order_ref, action = parts[0], parts[1]
                q_phone = query.get("phone", [""])[0]
                if action == "payment-status" and method == "GET":
                    with connect_db() as db:
                        return (200, PAY.payment_status(db, order_ref, q_phone), extra_headers)
                if action == "payment-attempt" and method == "POST":
                    body = _parse_json(raw_body)
                    ph = body.get("phone") or q_phone
                    with connect_db() as db:
                        check_rate_limit(db, f"payattempt:{_client_ip(headers, remote_addr)}", max_hits=60, window_seconds=600)
                        settings = get_settings(db)
                        if body.get("action") == "cancel":
                            return (200, PAY.cancel_attempt(db, order_ref, ph, body.get("attemptId")), extra_headers)
                        return (200, PAY.create_attempt(db, order_ref, ph, settings), extra_headers)
                if action == "gateway-checkout" and method == "POST":
                    body = _parse_json(raw_body)
                    with connect_db() as db:
                        settings = get_settings(db)
                        return (200, gateway.create_checkout(db, order_ref, body.get("phone") or q_phone, body.get("attemptId") or "", settings), extra_headers)
                if action == "whatsapp-dispatch" and method == "POST":
                    body = _parse_json(raw_body)
                    with connect_db() as db:
                        settings = get_settings(db)
                        return (200, notify.dispatch_confirmation(db, order_ref, body.get("phone") or q_phone, settings), extra_headers)
                return (405, {"error": f"Method {method} not allowed for {path}."}, extra_headers)

            return (404, {"error": f"Unknown API endpoint: {method} {path}"}, extra_headers)

        # 5. Orders endpoint (customer checkout)
        if path == "/api/orders" and method == "POST":
            body = _parse_json(raw_body)
            ip = _client_ip(headers, remote_addr)
            placed = None
            try:
                with connect_db() as db:
                    check_rate_limit(db, f"orders:{ip}", max_hits=20, window_seconds=600)
                    placed = create_order(db, body)
                return (201, placed, extra_headers)
            except ApiError:
                raise
            except Exception as exc:
                if placed is not None:   # it broke while saving: the order may exist, so claim neither
                    raise
                raise ApiError(503, "The shop can't take orders just now.", {"code": "not_saved"}) from exc

        return (404, {"error": f"Unknown API endpoint: {method} {path}"}, extra_headers)

    except ApiError as err:
        payload: dict[str, Any] = {"error": err.message}
        if err.details:
            payload["details"] = err.details
        return (err.status, payload, extra_headers)
    except (ORD.OrderError,) as err:
        return (err.status, {"error": err.message}, extra_headers)
    except PAY.PaymentError as err:
        return (err.status, {"error": err.message}, extra_headers)
    except gateway.GatewayError as err:
        return (err.status, {"error": err.message}, extra_headers)
    except promotions.PromotionError as err:
        return (err.status, {"error": err.message}, extra_headers)
    except stores.StoreError as err:
        return (err.status, {"error": err.message}, extra_headers)
    except DatabaseConfigError as err:
        return (503, {"error": str(err)}, extra_headers)
    except DatabaseUnavailable:   # 503 = "back soon", 500 = "something is wrong": the shop shows a different screen for each
        return (503, {"error": "The shop is being refreshed. Please try again shortly.", "details": {"code": "unavailable"}}, extra_headers)
    except Exception:
        # Never leak stack traces or connection strings to clients.
        return (500, {"error": "Internal server error. Please try again."}, extra_headers)


class handler(BaseHTTPRequestHandler):
    """Vercel Python Serverless Function handler."""

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _handle(self, method: str) -> None:
        raw_body = b""
        if method in ("POST", "PUT", "PATCH", "DELETE"):
            length_hdr = self.headers.get("Content-Length") or "0"
            try:
                length = int(length_hdr)
            except ValueError:
                length = 0
            if length > MAX_BODY_BYTES:
                self._write_json(413, {"error": "Request payload is too large."}, [])
                return
            if length > 0:
                raw_body = self.rfile.read(length)
        remote_ip = self.client_address[0] if self.client_address else ""
        status, payload, extra_headers = dispatch_api_request(
            method=method,
            raw_path=self.path,
            headers=self.headers,
            raw_body=raw_body,
            remote_addr=remote_ip,
        )
        if isinstance(payload, BinaryBody):
            self.send_response(status)
            self.send_header("Content-Type", payload.content_type)
            self.send_header("X-Content-Type-Options", "nosniff")
            for key, value in [*payload.headers, *extra_headers]:
                self.send_header(key, value)
            self.send_header("Content-Length", str(len(payload.data)))
            self.end_headers()
            self.wfile.write(payload.data)
            return
        self._write_json(status, payload, extra_headers)

    def _write_json(self, status: int, payload: dict[str, Any], extra_headers: list[tuple[str, str]]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for key, value in extra_headers:
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        self._handle("GET")

    def do_POST(self) -> None:
        self._handle("POST")

    def do_PUT(self) -> None:
        self._handle("PUT")

    def do_DELETE(self) -> None:
        self._handle("DELETE")

    def do_PATCH(self) -> None:
        self._handle("PATCH")
