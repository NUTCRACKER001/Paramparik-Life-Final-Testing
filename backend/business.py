"""Business settings made in the admin portal (its Settings screens), as far as the shop needs them.

They live in the portal's own table, portal.settings. The shop only ever reads it, and only the keys listed here. Anything
missing or malformed falls back to the default, so the shop keeps working on a database where the portal has never run.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

_KEYS = (
    "business_name", "brand_logo", "brand_tagline", "brand_color", "brand_accent", "accepting_orders", "pause_message", "min_order",
    "pay_upi_enabled", "pay_later_enabled", "payment_note", "popup_enabled", "popup_title", "popup_text", "popup_link", "popup_image",
    "popup_duration_seconds", "popup_from", "popup_until",
)
_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
_LINK = re.compile(r"^https://[^\s\"'<>]+$")
_IST = timezone(timedelta(hours=5, minutes=30))
BRANCH_MESSAGE = "Branches are switched on, so orders and stock are managed in the admin portal, not here. Nothing was changed."
DEFAULT_POPUP_DURATION_SECONDS = 8


def _raw(db: Any, keys: tuple[str, ...]) -> dict[str, str]:
    if db.mode != "postgres" or not (db.fetchone("SELECT to_regclass('portal.settings') AS t") or {}).get("t"):
        return {}
    marks = ", ".join("?" for _ in keys)
    return {r["key"]: r["value"] or "" for r in db.fetchall(f"SELECT key, value FROM portal.settings WHERE key IN ({marks})", keys)}


def _money(v: str) -> float | None:
    try:
        n = round(float(v), 2)
    except (TypeError, ValueError):
        return None
    return n if 0 < n <= 100000 else None


def _duration(v: str) -> int:
    try:
        n = int(float(v))
    except (TypeError, ValueError):
        return DEFAULT_POPUP_DURATION_SECONDS
    return max(1, min(120, n)) if n > 0 else DEFAULT_POPUP_DURATION_SECONDS


def _ist_day_start_utc(day: str) -> str | None:
    """'2026-12-24' -> '2026-12-23T18:30:00Z' (midnight IST expressed in UTC). Blank/invalid -> None."""
    try:
        d = datetime.strptime(day[:10], "%Y-%m-%d")
    except (TypeError, ValueError):
        return None
    dt = d.replace(tzinfo=_IST).astimezone(timezone.utc).replace(microsecond=0)
    return dt.isoformat().replace("+00:00", "Z")


def _ist_day_end_utc(day: str) -> str | None:
    """'2026-12-24' -> '2026-12-24T18:29:59Z' (end of that day in IST, expressed in UTC)."""
    try:
        d = datetime.strptime(day[:10], "%Y-%m-%d")
    except (TypeError, ValueError):
        return None
    dt = (d + timedelta(days=1)).replace(tzinfo=_IST).astimezone(timezone.utc).replace(microsecond=0) - timedelta(seconds=1)
    return dt.isoformat().replace("+00:00", "Z")


def load(db: Any, today: str | None = None) -> dict[str, Any]:
    s = _raw(db, _KEYS)
    on = lambda k, default: (s[k] == "1") if k in s else default  # noqa: E731
    match = lambda k, rx: s.get(k, "") if rx.match(s.get(k, "")) else ""  # noqa: E731
    upi, later = on("pay_upi_enabled", True), on("pay_later_enabled", True)
    day = today or datetime.now(_IST).strftime("%Y-%m-%d")
    from_raw, until_raw = (s.get("popup_from") or "")[:10], (s.get("popup_until") or "")[:10]
    showing = on("popup_enabled", False) and (not from_raw or from_raw <= day) and (not until_raw or day <= until_raw)
    has_content = bool(s.get("popup_title") or s.get("popup_text") or s.get("popup_image"))
    popup = None
    if showing and has_content:
        popup = {
            "id": "business-popup",
            "title": s.get("popup_title", ""),
            "text": s.get("popup_text", ""),
            "link": match("popup_link", _LINK),
            "imageUrl": match("popup_image", _LINK),
            "startAt": _ist_day_start_utc(from_raw) or "",
            "endAt": _ist_day_end_utc(until_raw) or "",
            "displayDurationSeconds": _duration(s.get("popup_duration_seconds", "")),
        }
    return {
        "name": s.get("business_name", ""), "tagline": s.get("brand_tagline", ""), "logo": match("brand_logo", _LINK), "color": match("brand_color", _COLOR), "accent": match("brand_accent", _COLOR),
        "acceptingOrders": on("accepting_orders", True), "pauseMessage": s.get("pause_message") or "We're not taking orders right now. Please check back soon.", "minOrder": _money(s.get("min_order", "")),
        "payUpi": upi or not later, "payLater": later, "paymentNote": s.get("payment_note", ""), "popup": popup,
    }


def branches_on(db: Any) -> bool:
    return _raw(db, ("branches_enabled",)).get("branches_enabled") == "1"
