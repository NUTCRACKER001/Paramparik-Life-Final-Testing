"""Stateless HMAC-signed admin sessions, password hashing, and CSRF checks.

No hardcoded admin credentials live in source code:
- In production (VERCEL=1 or ENV=production), configure ADMIN_ID,
  ADMIN_PASSWORD_HASH (recommended, generated via scripts/hash_password.py),
  and SESSION_SECRET as environment variables.
- For local development via server.py, credentials can be placed in .env.local
  or injected into the process environment at startup.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Any

COOKIE_NAME = "pl_admin_session"
SESSION_TTL_SECONDS = 12 * 60 * 60  # 12 hours

_SCRYPT_N = 16384
_SCRYPT_R = 8
_SCRYPT_P = 1


def is_production() -> bool:
    return bool(os.environ.get("VERCEL")) or os.environ.get("ENV", "").lower() == "production"


def hash_password(password: str, salt_hex: str | None = None) -> str:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=32,
    )
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    if not password or not stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False
    try:
        n, r, p = int(parts[1]), int(parts[2]), int(parts[3])
        salt = bytes.fromhex(parts[4])
        expected = bytes.fromhex(parts[5])
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=n,
            r=r,
            p=p,
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def get_admin_config() -> dict[str, Any]:
    admin_id = (os.environ.get("ADMIN_ID") or "").strip()
    pw_hash = (os.environ.get("ADMIN_PASSWORD_HASH") or "").strip()
    pw_plain = os.environ.get("ADMIN_PASSWORD") or ""
    session_secret = (os.environ.get("SESSION_SECRET") or "").strip()
    configured = bool(admin_id and (pw_hash or pw_plain) and len(session_secret) >= 16)
    return {
        "configured": configured,
        "admin_id": admin_id,
        "password_hash": pw_hash,
        "password_plain": pw_plain,
        "session_secret": session_secret,
    }


def check_credentials(entered_id: str, entered_password: str) -> tuple[bool, str]:
    cfg = get_admin_config()
    if not cfg["configured"]:
        return False, "Admin authentication is not configured. Set ADMIN_ID, ADMIN_PASSWORD_HASH, and SESSION_SECRET."
    id_ok = hmac.compare_digest(entered_id.strip().encode("utf-8"), cfg["admin_id"].encode("utf-8"))
    if cfg["password_hash"]:
        pw_ok = verify_password(entered_password, cfg["password_hash"])
    else:
        pw_ok = hmac.compare_digest(entered_password.encode("utf-8"), cfg["password_plain"].encode("utf-8"))
    if id_ok and pw_ok:
        return True, ""
    return False, "Invalid Admin ID or Password."


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    pad = "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode(data + pad)


def _sign_payload(payload: dict[str, Any]) -> str:
    cfg = get_admin_config()
    if not cfg["session_secret"]:
        raise RuntimeError("SESSION_SECRET is not configured.")
    encoded = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(cfg["session_secret"].encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).digest()
    return f"{encoded}.{_b64url_encode(sig)}"


def create_session_token(admin_id: str) -> str:
    now = int(time.time())
    payload = {
        "sub": admin_id,
        "role": "super_admin",
        "iat": now,
        "exp": now + SESSION_TTL_SECONDS,
        "jti": secrets.token_hex(8),
    }
    return _sign_payload(payload)


def create_user_session_token(user_id: str, role: str, store_id: str | None = None, permissions: list[str] | None = None) -> str:
    """Signed session for a Store Admin account (admin_users). The role/store/permissions are re-checked on every request."""
    now = int(time.time())
    payload = {
        "sub": user_id,
        "uid": user_id,
        "role": role,
        "sid": store_id or "",
        "perms": permissions or [],
        "iat": now,
        "exp": now + SESSION_TTL_SECONDS,
        "jti": secrets.token_hex(8),
    }
    return _sign_payload(payload)


def verify_session_token(token: str | None) -> dict[str, Any] | None:
    if not token or "." not in token:
        return None
    cfg = get_admin_config()
    if not cfg["session_secret"] or len(cfg["session_secret"]) < 16:
        return None
    parts = token.split(".")
    if len(parts) != 2:
        return None
    encoded, sig_b64 = parts
    expected_sig = hmac.new(cfg["session_secret"].encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).digest()
    if not hmac.compare_digest(sig_b64.encode("ascii"), _b64url_encode(expected_sig).encode("ascii")):
        return None
    try:
        payload = json.loads(_b64url_decode(encoded).decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None
    now = int(time.time())
    if not isinstance(payload, dict) or int(payload.get("exp", 0)) <= now:
        return None
    sub = str(payload.get("sub", ""))
    if hmac.compare_digest(sub.encode("utf-8"), cfg["admin_id"].encode("utf-8")):
        return payload
    # Store Admin sessions: signature + expiry already verified; the dispatcher re-loads the account
    # (active flag, assigned store, permissions) from admin_users so revocation takes effect immediately.
    if payload.get("role") == "store_admin" and payload.get("uid") and sub == str(payload.get("uid")):
        return payload
    return None


def extract_cookie_token(cookie_header: str | None) -> str | None:
    if not cookie_header:
        return None
    for part in cookie_header.split(";"):
        piece = part.strip()
        if piece.startswith(COOKIE_NAME + "="):
            return piece[len(COOKIE_NAME) + 1 :]
    return None


def build_session_cookie(token: str, secure: bool) -> str:
    attrs = [
        f"{COOKIE_NAME}={token}",
        "HttpOnly",
        "Path=/",
        "SameSite=Lax",
        f"Max-Age={SESSION_TTL_SECONDS}",
    ]
    if secure:
        attrs.append("Secure")
    return "; ".join(attrs)


def build_clear_cookie(secure: bool) -> str:
    attrs = [
        f"{COOKIE_NAME}=",
        "HttpOnly",
        "Path=/",
        "SameSite=Lax",
        "Max-Age=0",
    ]
    if secure:
        attrs.append("Secure")
    return "; ".join(attrs)


def is_same_origin(origin_header: str | None, referer_header: str | None, host_header: str | None) -> bool:
    """Rejects cross-site browser mutations when Origin/Referer disagrees with Host."""
    candidate = (origin_header or "").strip()
    if not candidate and referer_header:
        candidate = referer_header.strip()
    if not candidate:
        # Non-browser or same-origin callers omitting Origin are allowed when cookie auth is verified.
        return True
    if not host_header:
        return False
    # Strip scheme and path
    stripped = candidate.split("://", 1)[-1].split("/", 1)[0].strip().lower()
    host = host_header.split(",", 1)[0].strip().lower()
    return stripped == host
