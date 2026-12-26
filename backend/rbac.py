"""Role-based access control and store scoping contracts.

- The built-in environment admin (ADMIN_ID / ADMIN_PASSWORD) is the Super Admin: every permission,
  every store.
- Additional accounts can be created in `admin_users` as Store Admins, each tied to one store
  (`store_id`) and an explicit permission list. They only see and change that store's orders,
  payments and inventory. This is the backend contract a future Super Admin UI builds on; the
  storefront API itself never needs to change when that UI arrives.
"""

from __future__ import annotations

import json
import secrets
from typing import Any

from backend.auth import hash_password, verify_password
from backend.db import _DBSession, utc_now_iso
from backend.validation import clean_bool, clean_text

ROLE_SUPER = "super_admin"
ROLE_STORE = "store_admin"

PERMISSIONS = (
    "orders:read",
    "orders:write",
    "payments:verify",
    "inventory:read",
    "inventory:write",
    "promotions:manage",
    "reports:read",
)
DEFAULT_STORE_PERMISSIONS = ("orders:read", "orders:write", "payments:verify", "inventory:read", "inventory:write")
SUPER_ONLY = {"catalog:write", "settings:manage", "stores:manage", "users:manage"}


class RbacError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def _permissions(raw: Any) -> list[str]:
    try:
        vals = json.loads(raw or "[]") if isinstance(raw, str) else (raw or [])
    except ValueError:
        vals = []
    out: list[str] = []
    for p in vals if isinstance(vals, list) else []:
        key = clean_text(p, 40)
        if key in PERMISSIONS and key not in out:
            out.append(key)
    return out


def format_user(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "email": row.get("email") or "",
        "name": row.get("name") or "",
        "role": row.get("role") or ROLE_STORE,
        "storeId": row.get("store_id") or None,
        "permissions": _permissions(row.get("permissions_json")),
        "active": bool(row.get("active", 1)),
        "createdAt": row.get("created_at") or "",
        "updatedAt": row.get("updated_at") or "",
    }


def actor_for_session(db: _DBSession, session: dict[str, Any]) -> dict[str, Any] | None:
    """Resolve a verified session token to the live actor (role, store, permissions)."""
    from backend.auth import get_admin_config

    cfg = get_admin_config()
    sub = str(session.get("sub") or "")
    if not sub:
        return None
    if sub == cfg.get("admin_id"):
        return {"id": sub, "role": ROLE_SUPER, "storeId": None, "permissions": [], "isSuper": True, "email": "", "name": "Super Admin"}
    role = str(session.get("role") or "")
    if role != ROLE_STORE:
        return None
    row = db.fetchone("SELECT * FROM admin_users WHERE id = ?", (sub,))
    if not row or not int(row.get("active") or 0):
        return None
    if (row.get("role") or ROLE_STORE) != ROLE_STORE:
        return None
    u = format_user(row)
    return {"id": u["id"], "role": ROLE_STORE, "storeId": u["storeId"], "permissions": u["permissions"], "isSuper": False, "email": u["email"], "name": u["name"]}


def can(actor: dict[str, Any] | None, permission: str) -> bool:
    if not actor:
        return False
    if actor.get("isSuper"):
        return True
    return permission in (actor.get("permissions") or [])


def authorize(actor: dict[str, Any] | None, permission: str) -> None:
    if not actor:
        raise RbacError(401, "Unauthorized. Please sign in as admin.")
    if permission in SUPER_ONLY:
        if not actor.get("isSuper"):
            raise RbacError(403, "Only the Super Admin can do that.")
        return
    if not can(actor, permission):
        raise RbacError(403, "Your admin account doesn't have permission to do that.")


def scope_store(actor: dict[str, Any], requested_store_id: str | None = None) -> str | None:
    """Returns the store id to filter by (None = all stores, Super Admin only); raises 403 if out of scope."""
    wanted = clean_text(requested_store_id, 60) or None
    if actor.get("isSuper"):
        return wanted
    own = actor.get("storeId")
    if not own:
        raise RbacError(403, "This admin account isn't assigned to a store.")
    if wanted and wanted != own:
        raise RbacError(403, "That belongs to another store.")
    return own


def check_order_scope(actor: dict[str, Any], order_row: dict[str, Any]) -> None:
    if actor.get("isSuper"):
        return
    if not actor.get("storeId") or order_row.get("store_id") != actor.get("storeId"):
        raise RbacError(403, "That order belongs to another store.")


def authenticate_db_admin(db: _DBSession, entered_id: str, password: str) -> dict[str, Any] | None:
    key = clean_text(entered_id, 120)
    if not key or not password:
        return None
    row = db.fetchone(
        "SELECT * FROM admin_users WHERE active = 1 AND (lower(email) = lower(?) OR id = ?)",
        (key, key),
    )
    if not row or not verify_password(password, row.get("password_hash") or ""):
        return None
    return format_user(row)


# --------------------------------------------------------------------------- Store Admin management (Super Admin)
def list_users(db: _DBSession) -> dict[str, Any]:
    rows = db.fetchall("SELECT * FROM admin_users ORDER BY created_at ASC")
    return {"users": [format_user(r) for r in rows]}


def _clean_user_payload(db: _DBSession, body: dict[str, Any], existing: dict[str, Any] | None = None) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise RbacError(400, "Invalid JSON payload.")
    cur = existing or {}
    email = clean_text(body.get("email"), 120).lower() if "email" in body else (cur.get("email") or "")
    if "@" not in email or "." not in email.split("@")[-1]:
        raise RbacError(400, "Enter a valid email address for the Store Admin.")
    name = clean_text(body.get("name"), 120) if "name" in body else (cur.get("name") or "")
    if len(name) < 2:
        raise RbacError(400, "Enter the Store Admin's name.")
    store_id = clean_text(body.get("storeId"), 60) if "storeId" in body else (cur.get("store_id") or "")
    if not store_id:
        raise RbacError(400, "Assign this Store Admin to a store.")
    if not db.fetchone("SELECT id FROM stores WHERE id = ? AND active = 1", (store_id,)):
        raise RbacError(400, "That store doesn't exist or is switched off.")
    if "permissions" in body:
        perms = _permissions(body.get("permissions"))
    elif existing:
        perms = _permissions(cur.get("permissions_json"))
    else:
        perms = list(DEFAULT_STORE_PERMISSIONS)
    active = clean_bool(body.get("active"), default=bool(cur.get("active", 1))) if "active" in body else bool(cur.get("active", 1))
    return {"email": email, "name": name, "store_id": store_id, "permissions": perms, "active": active}


def create_user(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    vals = _clean_user_payload(db, body)
    password = str(body.get("password") or "")
    if len(password) < 8:
        raise RbacError(400, "Set a password of at least 8 characters for the Store Admin.")
    if db.fetchone("SELECT id FROM admin_users WHERE lower(email) = lower(?)", (vals["email"],)):
        raise RbacError(409, "A Store Admin with that email already exists.")
    uid = clean_text(body.get("id"), 50) or ("sa-" + secrets.token_hex(4))
    if db.fetchone("SELECT id FROM admin_users WHERE id = ?", (uid,)):
        raise RbacError(409, "A Store Admin with that id already exists.")
    now = utc_now_iso()
    db.execute(
        """INSERT INTO admin_users (id, email, name, password_hash, role, store_id, permissions_json, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (uid, vals["email"], vals["name"], hash_password(password), ROLE_STORE, vals["store_id"], json.dumps(vals["permissions"]), 1 if vals["active"] else 0, now, now),
    )
    row = db.fetchone("SELECT * FROM admin_users WHERE id = ?", (uid,)) or {}
    return {"user": format_user(row)}


def update_user(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    uid = clean_text(body.get("id"), 50)
    if not uid:
        raise RbacError(400, "id is required.")
    existing = db.fetchone("SELECT * FROM admin_users WHERE id = ?", (uid,))
    if not existing:
        raise RbacError(404, "Store Admin not found.")
    vals = _clean_user_payload(db, body, existing)
    dup = db.fetchone("SELECT id FROM admin_users WHERE lower(email) = lower(?) AND id <> ?", (vals["email"], uid))
    if dup:
        raise RbacError(409, "Another Store Admin already uses that email.")
    db.execute(
        "UPDATE admin_users SET email = ?, name = ?, store_id = ?, permissions_json = ?, active = ?, updated_at = ? WHERE id = ?",
        (vals["email"], vals["name"], vals["store_id"], json.dumps(vals["permissions"]), 1 if vals["active"] else 0, utc_now_iso(), uid),
    )
    if body.get("password"):
        password = str(body.get("password"))
        if len(password) < 8:
            raise RbacError(400, "Password must be at least 8 characters.")
        db.execute("UPDATE admin_users SET password_hash = ? WHERE id = ?", (hash_password(password), uid))
    row = db.fetchone("SELECT * FROM admin_users WHERE id = ?", (uid,)) or {}
    return {"user": format_user(row)}


def deactivate_user(db: _DBSession, user_id: str) -> dict[str, Any]:
    uid = clean_text(user_id, 50)
    existing = db.fetchone("SELECT * FROM admin_users WHERE id = ?", (uid,))
    if not existing:
        raise RbacError(404, "Store Admin not found.")
    db.execute("UPDATE admin_users SET active = 0, updated_at = ? WHERE id = ?", (utc_now_iso(), uid))
    return {"ok": True, "id": uid}
