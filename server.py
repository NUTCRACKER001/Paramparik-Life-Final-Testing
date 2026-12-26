#!/usr/bin/env python3
"""Local development server for Paramparik Life (macOS / Linux / Windows).

Serves static storefront files AND routes /api/* straight into api/index.py
so local behavior matches Vercel production closely. Uses SQLite at
data/paramparik.db when DATABASE_URL is not set.

Usage:
  python3 server.py               # default http://localhost:4173
  python3 server.py --port 8080
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from api.index import MAX_BODY_BYTES, BinaryBody, dispatch_api_request
from backend.auth import get_admin_config
from backend.db import DatabaseConfigError, connect_db, get_db_info

ROOT_DIR = Path(__file__).resolve().parent
BLOCKED_PREFIXES = ("backend", "api", "scripts", ".git", ".vscode", ".env", "server.py", "requirements.txt", "vercel.json")
BLOCKED_EXTS = {".db", ".db-wal", ".db-shm", ".xlsx", ".py", ".sql"}


def load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v


class DevHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        print(f"[{self.command}] {self.path} -> {args[1] if len(args) > 1 else ''}")

    def _send_security_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Permissions-Policy", "geolocation=(self), camera=(), microphone=()")

    def _handle_api(self, method: str) -> None:
        raw_body = b""
        if method in ("POST", "PUT", "PATCH", "DELETE"):
            try:
                length = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                length = 0
            if length > MAX_BODY_BYTES:
                self._write_bytes(413, "application/json; charset=utf-8", b'{"error":"Payload too large"}', [])
                return
            if length > 0:
                raw_body = self.rfile.read(length)
        remote_ip = self.client_address[0] if self.client_address else "127.0.0.1"
        status, payload, extra_headers = dispatch_api_request(
            method=method,
            raw_path=self.path,
            headers=self.headers,
            raw_body=raw_body,
            remote_addr=remote_ip,
        )
        if isinstance(payload, BinaryBody):
            self._write_bytes(status, payload.content_type, payload.data, [*payload.headers, *extra_headers])
            return
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers = [("Cache-Control", "no-store"), *extra_headers]
        self._write_bytes(status, "application/json; charset=utf-8", body, headers)

    def _write_bytes(self, status: int, content_type: str, body: bytes, extra_headers: list[tuple[str, str]]) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self._send_security_headers()
        for k, v in extra_headers:
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _serve_static(self) -> None:
        parsed = urlparse(self.path).path
        if parsed in ("/admin", "/admin.html"):
            self.send_response(302)
            self.send_header("Location", "/#/admin")
            self.end_headers()
            return

        rel = parsed.lstrip("/") or "index.html"
        # Block backend source, database files, dotfiles, and spreadsheets.
        top = rel.split("/", 1)[0]
        if top.startswith(".") or top in BLOCKED_PREFIXES:
            self._write_bytes(403, "text/plain; charset=utf-8", b"403 Forbidden", [])
            return
        if rel.startswith("data/") and not rel.endswith("catalogue.js"):
            self._write_bytes(403, "text/plain; charset=utf-8", b"403 Forbidden", [])
            return

        candidate = (ROOT_DIR / rel).resolve()
        try:
            candidate.relative_to(ROOT_DIR)
        except ValueError:
            self._write_bytes(403, "text/plain; charset=utf-8", b"403 Forbidden", [])
            return

        if candidate.suffix.lower() in BLOCKED_EXTS:
            self._write_bytes(403, "text/plain; charset=utf-8", b"403 Forbidden", [])
            return

        if candidate.is_file():
            mime, _ = mimetypes.guess_type(str(candidate))
            if candidate.suffix.lower() == ".js":
                mime = "application/javascript; charset=utf-8"
            elif candidate.suffix.lower() == ".css":
                mime = "text/css; charset=utf-8"
            elif candidate.suffix.lower() == ".html":
                mime = "text/html; charset=utf-8"
            content_type = mime or "application/octet-stream"
            self._write_bytes(200, content_type, candidate.read_bytes(), [("Cache-Control", "no-cache")])
            return

        page = ROOT_DIR / "404.html"  # the same page Vercel shows for an unknown address
        if page.is_file() and "text/html" in (self.headers.get("Accept") or ""):
            self._write_bytes(404, "text/html; charset=utf-8", page.read_bytes(), [("Cache-Control", "no-cache")])
            return
        self._write_bytes(404, "text/plain; charset=utf-8", f"404 Not Found: {rel}".encode("utf-8"), [])

    def do_GET(self) -> None:
        if urlparse(self.path).path.startswith("/api/"):
            return self._handle_api("GET")
        self._serve_static()

    def do_POST(self) -> None:
        if urlparse(self.path).path.startswith("/api/"):
            return self._handle_api("POST")
        self._write_bytes(405, "text/plain; charset=utf-8", b"Method Not Allowed", [])

    def do_PUT(self) -> None:
        if urlparse(self.path).path.startswith("/api/"):
            return self._handle_api("PUT")
        self._write_bytes(405, "text/plain; charset=utf-8", b"Method Not Allowed", [])

    def do_DELETE(self) -> None:
        if urlparse(self.path).path.startswith("/api/"):
            return self._handle_api("DELETE")
        self._write_bytes(405, "text/plain; charset=utf-8", b"Method Not Allowed", [])


def main() -> None:
    parser = argparse.ArgumentParser(description="Paramparik Life local dev server")
    parser.add_argument("--port", type=int, default=4173)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()

    load_dotenv(ROOT_DIR / ".env.local")
    load_dotenv(ROOT_DIR / ".env")

    # Ensure dev server boots cleanly with initialized DB.
    try:
        with connect_db() as db:
            row = db.fetchone("SELECT COUNT(*) AS cnt FROM products")
            cnt = int(row["cnt"]) if row else 0
    except DatabaseConfigError as exc:
        raise SystemExit(f"\nNot started: {exc}\n") from None

    # If no admin credentials exist in .env.local, generate an ephemeral session-only credential.
    cfg = get_admin_config()
    if not cfg["configured"]:
        dev_id = "admin"
        dev_pw = secrets.token_urlsafe(9)
        os.environ["ADMIN_ID"] = dev_id
        os.environ["ADMIN_PASSWORD"] = dev_pw
        os.environ["SESSION_SECRET"] = secrets.token_hex(24)
        print("------------------------------------------------------------")
        print("No .env.local admin credentials found — generated TEMPORARY")
        print("credentials for this local server session only:")
        print(f"  Admin ID       : {dev_id}")
        print(f"  Admin Password : {dev_pw}")
        print("Copy .env.example to .env.local to set persistent dev creds.")
        print("------------------------------------------------------------")

    info = get_db_info()
    print(f"Paramparik Life server running at http://{args.host}:{args.port}/")
    print(f"Admin portal available at      http://{args.host}:{args.port}/#/admin")
    print(f"Database mode: {info['mode']} ({cnt} products loaded)")
    httpd = ThreadingHTTPServer((args.host, args.port), DevHandler)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
