"""Database abstraction supporting PostgreSQL (production/Vercel) and SQLite (local dev).

- When DATABASE_URL is a postgres:// or postgresql:// URL, connects via psycopg v3.
- When DATABASE_URL is unset AND not running on Vercel, uses local SQLite at
  data/paramparik.db (or SQLITE_PATH override for isolated tests).
- On Vercel without DATABASE_URL, raises DatabaseConfigError (HTTP 503).
"""

from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from . import settings

ROOT_DIR = Path(__file__).resolve().parent.parent
SEED_CATALOG_PATH = ROOT_DIR / "data" / "catalogue.json"
DEFAULT_SQLITE_PATH = ROOT_DIR / "data" / "paramparik.db"

DEFAULT_CATEGORY_ICONS = {
    "a2-desi-ghee": "jar",
    "body-skin-care": "lotus",
    "cold-pressed-edible-oil": "bottle",
    "cold-pressed-essential-oil": "dropper",
    "essential-oils": "dropper",
    "flour": "sack",
    "grains-pulses-and-cereals": "wheat",
    "hair-care": "hair",
    "natural-sweetener": "cube",
}

DEFAULT_CATEGORY_IMAGES = {
    "cold-pressed-edible-oil": "assets/products/mustard-oil.jpg",
    "cold-pressed-essential-oil": "assets/products/almond-oil.jpg",
    "essential-oils": "assets/products/lavender-oil.jpg",
    "hair-care": "assets/products/red-onion-hair-oil.jpg",
    "body-skin-care": "assets/products/massage-oil.jpg",
}


class DatabaseConfigError(RuntimeError):
    """Raised when production database configuration is missing."""


class DatabaseUnavailable(RuntimeError):
    """The database is configured but does not answer: the shop is down for a while, it is not broken."""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def get_db_info() -> dict[str, Any]:
    db_url, problem = settings.database()
    if db_url:
        return {"mode": "postgres", "configured": True}
    if problem:  # malformed, or a remote database outside production
        return {"mode": "postgres", "configured": False}
    if os.environ.get("VERCEL") or os.environ.get("ENV", "").lower() == "production":
        return {"mode": "postgres", "configured": False}
    sqlite_path = Path(os.environ.get("SQLITE_PATH") or str(DEFAULT_SQLITE_PATH))
    return {"mode": "sqlite", "configured": True, "path": str(sqlite_path)}


class _DBSession:
    """Thin DB wrapper normalizing parameter placeholders ('?' -> '%s' for Postgres)."""

    def __init__(self, conn: Any, mode: str) -> None:
        self.conn = conn
        self.mode = mode

    def _sql(self, sql: str) -> str:
        return sql.replace("?", "%s") if self.mode == "postgres" else sql

    def execute(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> Any:
        cur = self.conn.cursor()
        cur.execute(self._sql(sql), tuple(params))
        return cur

    def fetchall(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> list[dict[str, Any]]:
        cur = self.execute(sql, params)
        rows = cur.fetchall()
        if self.mode == "postgres":
            cols = [d[0] for d in cur.description] if cur.description else []
            return [dict(zip(cols, r)) for r in rows]
        return [dict(r) for r in rows]

    def fetchone(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> dict[str, Any] | None:
        rows = self.fetchall(sql, params)
        return rows[0] if rows else None


_INITIALIZED_TARGETS: set[str] = set()


@contextmanager
def connect_db(auto_init: bool = True) -> Iterator[_DBSession]:
    db_url, problem = settings.database()
    if problem:
        raise DatabaseConfigError(problem)
    is_pg = bool(db_url)

    if is_pg:
        try:
            import psycopg  # type: ignore
        except ImportError as exc:
            raise DatabaseConfigError(
                "psycopg is required for PostgreSQL connections. Install requirements.txt."
            ) from exc
        if db_url.startswith("postgres://"):
            db_url = "postgresql://" + db_url[len("postgres://") :]
        try:
            conn = psycopg.connect(db_url, autocommit=False)
        except psycopg.OperationalError as exc:
            raise DatabaseUnavailable("The database does not answer.") from exc
        session = _DBSession(conn, "postgres")
        target_key = f"pg:{hash(db_url)}"
    else:
        if os.environ.get("VERCEL") or os.environ.get("ENV", "").lower() == "production":
            raise DatabaseConfigError(
                "Database is not configured. Set DATABASE_URL (Supabase / Neon / Vercel Postgres)."
            )
        sqlite_path = Path(os.environ.get("SQLITE_PATH") or str(DEFAULT_SQLITE_PATH))
        sqlite_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            conn = sqlite3.connect(str(sqlite_path), timeout=15)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys = ON")
            conn.execute("PRAGMA journal_mode = WAL")
        except sqlite3.OperationalError as exc:
            raise DatabaseUnavailable("The database does not answer.") from exc
        session = _DBSession(conn, "sqlite")
        target_key = f"sqlite:{sqlite_path.resolve()}"

    try:
        if auto_init and target_key not in _INITIALIZED_TARGETS:
            init_schema_and_seed(session)
            conn.commit()
            _INITIALIZED_TARGETS.add(target_key)
        yield session
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _schema_statements() -> list[str]:
    schema_path = Path(__file__).resolve().parent / "schema.sql"
    raw = schema_path.read_text(encoding="utf-8")
    # Strip full-line comments and split statements cleanly.
    lines = [line for line in raw.splitlines() if not line.strip().startswith("--")]
    return [stmt.strip() for stmt in "\n".join(lines).split(";") if stmt.strip()]


def _has_column(db: _DBSession, table: str, column: str) -> bool:
    if db.mode == "sqlite":
        return any(r["name"] == column for r in db.fetchall(f"PRAGMA table_info({table})"))
    return db.fetchone(
        "SELECT 1 AS x FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?",
        (table, column),
    ) is not None


# Additive, idempotent migrations: only ever ADD columns/tables with safe defaults.
# Existing rows, orders and products are never rewritten or deleted.
_ADDED_COLUMNS: list[tuple[str, str, str]] = [
    ("products", "intro", "TEXT NOT NULL DEFAULT ''"),            # one line on the product card
    ("products", "details", "TEXT NOT NULL DEFAULT ''"),          # "Label: value" lines (ingredients, usage...)
    ("store_settings", "business_whatsapp_number", "TEXT NOT NULL DEFAULT ''"),  # where order sheets are sent
    ("orders", "prep_json", "TEXT NOT NULL DEFAULT '{}'"),        # {"pid|vid": {"at": iso, "by": admin}}
    ("orders", "pay_status", "TEXT NOT NULL DEFAULT 'unpaid'"),   # unpaid | processing | paid | failed | cancelled | refunded
    ("orders", "pay_via", "TEXT"),                                # upi | credit_card | debit_card | netbanking | cash | other
    ("orders", "pay_txn_id", "TEXT"),                             # UTR / transaction ID copied from the bank statement
    ("orders", "pay_amount", "DOUBLE PRECISION"),
    ("orders", "pay_at", "TEXT"),
    ("orders", "pay_verified_by", "TEXT"),
    ("orders", "pay_note", "TEXT"),
    ("orders", "admin_note", "TEXT NOT NULL DEFAULT ''"),
    ("orders", "request_id", "TEXT"),                             # one checkout attempt; a repeated send finds the same order
    ("orders", "store_id", "TEXT"),                                   # store allocated to fulfil this order
    ("orders", "payment_attempt_id", "TEXT"),                         # active/last UPI payment attempt
    ("orders", "whatsapp_dispatched", "INTEGER NOT NULL DEFAULT 0"),  # confirmation sent through WhatsApp Cloud API
    ("orders", "courier", "TEXT NOT NULL DEFAULT ''"),
    ("orders", "tracking_id", "TEXT NOT NULL DEFAULT ''"),
    ("store_settings", "policy_delivery", "TEXT NOT NULL DEFAULT ''"),
    ("store_settings", "policy_cancellation", "TEXT NOT NULL DEFAULT ''"),
    ("store_settings", "policy_shop", "TEXT NOT NULL DEFAULT ''"),
]


def _migrate(db: _DBSession) -> None:
    real = "REAL" if db.mode == "sqlite" else "DOUBLE PRECISION"
    for table, column, ddl in _ADDED_COLUMNS:
        if not _has_column(db, table, column):
            db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl.replace('DOUBLE PRECISION', real)}")
    db.execute(
        """CREATE TABLE IF NOT EXISTS order_activity (
            id TEXT PRIMARY KEY,
            order_id TEXT NOT NULL,
            at TEXT NOT NULL,
            kind TEXT NOT NULL,
            admin_id TEXT,
            detail TEXT NOT NULL DEFAULT ''
        )"""
    )
    db.execute("CREATE INDEX IF NOT EXISTS idx_activity_order ON order_activity(order_id, at)")
    # one verified transaction ID can only ever pay for one order
    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_pay_txn ON orders(pay_txn_id) WHERE pay_txn_id IS NOT NULL")
    # one checkout attempt can only ever create one order, however many times it is sent
    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_request ON orders(request_id) WHERE request_id IS NOT NULL")


def init_schema_and_seed(db: _DBSession) -> None:
    for stmt in _schema_statements():
        if db.mode == "sqlite":
            stmt = stmt.replace("DOUBLE PRECISION", "REAL")
        db.execute(stmt)
    _migrate(db)

    # Seed store_settings row once (never overwrites existing values).
    now = utc_now_iso()
    existing_settings = db.fetchone("SELECT key FROM store_settings WHERE key = ?", ("default",))
    if not existing_settings:
        db.execute(
            """INSERT INTO store_settings (
                key, whatsapp_number, upi_vpa, upi_payee_name, upi_merchant_code,
                delivery_charge, free_delivery_above, delivery_note, pickup_note,
                pickup_enabled, require_gps_pin, store_address, store_hours,
                store_location_json, contact_phone, contact_email,
                social_instagram, social_facebook, social_youtube,
                policy_privacy, policy_terms, policy_refund, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                "default",
                "",
                "",
                "Paramparik Life",
                "",
                None,
                2000,
                "Delivery charges, if any, are confirmed by Paramparik Life on WhatsApp.",
                "Ready for pickup once confirmed on WhatsApp. Show your Order ID at the counter.",
                1,
                0,
                "",
                "",
                None,
                "",
                "",
                "",
                "",
                "",
                "",
                "",
                "",
                now,
            ),
        )

    # Seed the default store once from store settings (never overwrites existing stores).
    store_row = db.fetchone("SELECT COUNT(*) AS cnt FROM stores")
    if store_row and int(store_row["cnt"]) == 0:
        srow = db.fetchone("SELECT * FROM store_settings WHERE key = ?", ("default",)) or {}
        name = "Paramparik Life"
        try:
            from backend import business as _business

            name = _business.load(db).get("name") or name
        except Exception:
            pass
        loc: dict[str, Any] = {}
        try:
            loc = json.loads(srow.get("store_location_json") or "{}") or {}
        except ValueError:
            loc = {}
        lat = loc.get("lat") if isinstance(loc, dict) and isinstance(loc.get("lat"), (int, float)) else None
        lng = loc.get("lng") if isinstance(loc, dict) and isinstance(loc.get("lng"), (int, float)) else None
        db.execute(
            """INSERT INTO stores (
                id, name, address, city, state, pin, phone, hours, lat, lng,
                active, accepting_orders, is_default, sort_order, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                "main",
                name,
                srow.get("store_address") or "",
                "",
                "",
                "",
                srow.get("contact_phone") or "",
                srow.get("store_hours") or "",
                lat,
                lng,
                1,
                1,
                1,
                0,
                now,
                now,
            ),
        )

    # Seed catalogue only when products table is empty (protects live admin edits).
    count_row = db.fetchone("SELECT COUNT(*) AS cnt FROM products")
    if count_row and int(count_row["cnt"]) == 0:
        seed_from_catalogue_json(db, replace=False)


def load_seed_catalogue() -> dict[str, Any]:
    if not SEED_CATALOG_PATH.exists():
        return {"categories": [], "products": []}
    return json.loads(SEED_CATALOG_PATH.read_text(encoding="utf-8"))


def seed_from_catalogue_json(db: _DBSession, replace: bool = False) -> dict[str, int]:
    """Idempotently imports Paramparik Life's catalogue.json (39 products / 73 variants)."""
    data = load_seed_catalogue()
    now = utc_now_iso()
    if replace:
        db.execute("DELETE FROM product_variants")
        db.execute("DELETE FROM products")
        db.execute("DELETE FROM categories")

    cats_inserted = 0
    for idx, cat in enumerate(data.get("categories", [])):
        cid = str(cat["id"])
        existing = db.fetchone("SELECT id FROM categories WHERE id = ?", (cid,))
        if existing:
            continue
        db.execute(
            "INSERT INTO categories (id, name, sort_order, icon, image) VALUES (?, ?, ?, ?, ?)",
            (
                cid,
                str(cat["name"]),
                idx,
                DEFAULT_CATEGORY_ICONS.get(cid, "bottle"),
                DEFAULT_CATEGORY_IMAGES.get(cid),
            ),
        )
        cats_inserted += 1

    prods_inserted = 0
    variants_inserted = 0
    for idx, p in enumerate(data.get("products", [])):
        pid = str(p["id"])
        cid = str(p["categoryId"])
        if not db.fetchone("SELECT id FROM categories WHERE id = ?", (cid,)):
            db.execute(
                "INSERT INTO categories (id, name, sort_order, icon, image) VALUES (?, ?, ?, ?, ?)",
                (
                    cid,
                    str(p.get("category") or cid),
                    99,
                    DEFAULT_CATEGORY_ICONS.get(cid, "bottle"),
                    DEFAULT_CATEGORY_IMAGES.get(cid),
                ),
            )
            cats_inserted += 1

        if db.fetchone("SELECT id FROM products WHERE id = ?", (pid,)):
            continue

        db.execute(
            """INSERT INTO products (
                id, name, display_name, hindi_name, brand, category_id,
                image, description, tags_json, active, sort_order, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                pid,
                str(p["name"]),
                str(p.get("displayName") or p["name"]),
                str(p.get("hindiName") or ""),
                str(p.get("brand") or "Paramparik Life"),
                cid,
                p.get("image") or None,
                str(p.get("description") or ""),
                json.dumps(p.get("tags") or [], ensure_ascii=False),
                1,
                idx,
                now,
                now,
            ),
        )
        prods_inserted += 1

        for v_idx, v in enumerate(p.get("variants", [])):
            avail = 1 if v.get("available") and v.get("price") is not None else 0
            stock_qty = int(v.get("stockQty", 25 if avail else 0)) if avail else 0
            db.execute(
                """INSERT INTO product_variants (
                    id, product_id, label, mrp, price, available, stock_qty, sort_order
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    str(v["id"]),
                    pid,
                    str(v["label"]),
                    v.get("mrp"),
                    v.get("price"),
                    avail,
                    stock_qty,
                    v_idx,
                ),
            )
            variants_inserted += 1

    return {
        "categoriesInserted": cats_inserted,
        "productsInserted": prods_inserted,
        "variantsInserted": variants_inserted,
    }


def reset_init_cache() -> None:
    _INITIALIZED_TARGETS.clear()
