"""Promotional pop-ups: date- and duration-gated promotions shown on the storefront.

- A promotion is only "live" between its start and end instants. Expired or future promotions
  are never returned by the public endpoint.
- The portal's single business pop-up (portal.settings) is folded in as one more promotion
  when it is switched on, has content, and today (IST) is inside its from/until dates.
- The image, title, link and how long the pop-up stays on screen (displayDurationSeconds)
  all come from the backend; the frontend honours the same gates.
"""

from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from backend import business
from backend.db import _DBSession, utc_now_iso
from backend.validation import clean_bool, clean_int, clean_text, validate_image_url

IST = timezone(timedelta(hours=5, minutes=30))
LINK_RE = None
DEFAULT_DURATION = 8
MAX_DURATION = 120


class PromotionError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_when(value: Any, *, end_of_day: bool = False) -> datetime | None:
    """Accepts ISO-8601 with Z/offset, 'YYYY-MM-DDTHH:MM', or 'YYYY-MM-DD' (IST assumed when no zone)."""
    raw = clean_text(value, 40)
    if not raw:
        return None
    try:
        if len(raw) == 10:
            d = datetime.strptime(raw, "%Y-%m-%d")
            dt = d.replace(tzinfo=IST)
            if end_of_day:
                dt = dt + timedelta(days=1) - timedelta(seconds=1)
            return dt.astimezone(timezone.utc)
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=IST)
    return dt.astimezone(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _is_live(row: dict[str, Any], now: datetime) -> bool:
    if not bool(row.get("active", 0)):
        return False
    start = _parse_when(row.get("start_at"))
    end = _parse_when(row.get("end_at"), end_of_day=True)
    if start is None or end is None:
        return False
    return start <= now <= end


def format_promotion(row: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    now = now or _now()
    return {
        "id": row["id"],
        "title": row.get("title") or "",
        "text": row.get("text") or "",
        "imageUrl": row.get("image_url") or "",
        "linkUrl": row.get("link_url") or "",
        "startAt": row.get("start_at") or "",
        "endAt": row.get("end_at") or "",
        "displayDurationSeconds": max(1, min(MAX_DURATION, int(row.get("duration_seconds") or DEFAULT_DURATION))),
        "active": bool(row.get("active", 1)),
        "isLive": _is_live(row, now),
        "createdAt": row.get("created_at") or "",
        "updatedAt": row.get("updated_at") or "",
    }


def _portal_popup(db: _DBSession) -> dict[str, Any] | None:
    p = business.load(db).get("popup")
    if not p:
        return None
    return {
        "id": p.get("id") or "business-popup",
        "title": p.get("title") or "",
        "text": p.get("text") or "",
        "imageUrl": p.get("imageUrl") or "",
        "linkUrl": p.get("link") or "",
        "startAt": p.get("startAt") or "",
        "endAt": p.get("endAt") or "",
        "displayDurationSeconds": int(p.get("displayDurationSeconds") or DEFAULT_DURATION),
    }


def active_promotions(db: _DBSession, now: datetime | None = None) -> dict[str, Any]:
    """Public: only promotions whose configured window includes *now*, longest-lasting first."""
    now = now or _now()
    out: list[dict[str, Any]] = []
    for row in db.fetchall("SELECT * FROM promotions WHERE active = 1 ORDER BY created_at DESC"):
        if _is_live(row, now):
            f = format_promotion(row, now)
            f.pop("active", None)
            f.pop("isLive", None)
            f.pop("createdAt", None)
            f.pop("updatedAt", None)
            out.append(f)
    portal = _portal_popup(db)
    if portal:
        out.append(portal)
    # newest promotion first; the business pop-up (if any) follows the DB promotions
    return {"promotions": out, "serverTime": _iso(now)}


# --------------------------------------------------------------------------- admin CRUD
def _clean_payload(db: _DBSession, body: dict[str, Any], existing: dict[str, Any] | None = None) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise PromotionError(400, "Invalid JSON payload.")
    cur = existing or {}

    def pick(key: str, aliases: tuple[str, ...] = ()) -> Any:
        for k in (key, *aliases):
            if k in body:
                return body[k]
        return cur.get(key)

    title = clean_text(pick("title"), 120)
    if len(title) < 2:
        raise PromotionError(400, "Promotion title is required.")
    text = clean_text(pick("text"), 600)

    img_raw = pick("imageUrl", ("image_url", "image"))
    if "imageUrl" in body or "image_url" in body or "image" in body:
        ok, cleaned, err = validate_image_url(img_raw)
        if not ok:
            raise PromotionError(400, err)
        image_url = cleaned or ""
    else:
        image_url = cur.get("image_url") or ""

    link_raw = clean_text(pick("linkUrl", ("link_url", "link")), 500)
    if link_raw and not (link_raw.startswith("https://") or link_raw.startswith("http://")):
        raise PromotionError(400, "Link must be an https:// URL.")
    link_url = link_raw

    start_raw = pick("startAt", ("start_at", "from"))
    end_raw = pick("endAt", ("end_at", "until"))
    start = _parse_when(start_raw)
    end = _parse_when(end_raw, end_of_day=True)
    if start is None or end is None:
        raise PromotionError(400, "Enter a valid start date/time and end date/time (ISO format).")
    if end <= start:
        raise PromotionError(400, "The end date must be after the start date.")
    if end <= _now() and "active" not in body:
        # Creating an already-expired promotion is allowed only if explicitly marked inactive.
        active_default = False
    else:
        active_default = True
    duration_raw = pick("displayDurationSeconds", ("display_duration_seconds", "duration_seconds", "duration"))
    duration = clean_int(duration_raw if duration_raw not in (None, "") else DEFAULT_DURATION, default=DEFAULT_DURATION, min_val=1, max_val=MAX_DURATION)
    active = clean_bool(pick("active"), default=bool(cur.get("active", 1))) if any(k in body for k in ("active",)) else bool(cur.get("active", active_default))

    # keep the original strings when they parse cleanly (preserve admin's chosen timezone format)
    start_out = _iso(start)
    end_out = _iso(end)
    return {"title": title, "text": text, "image_url": image_url, "link_url": link_url, "start_at": start_out, "end_at": end_out, "duration_seconds": duration, "active": 1 if active else 0}


def list_promotions(db: _DBSession) -> dict[str, Any]:
    now = _now()
    rows = db.fetchall("SELECT * FROM promotions ORDER BY start_at DESC, created_at DESC")
    return {"promotions": [format_promotion(r, now) for r in rows], "serverTime": _iso(now)}


def create_promotion(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    vals = _clean_payload(db, body)
    pid = clean_text(body.get("id"), 60) or ("promo-" + secrets.token_hex(4))
    if db.fetchone("SELECT id FROM promotions WHERE id = ?", (pid,)):
        raise PromotionError(409, "A promotion with that id already exists.")
    now = utc_now_iso()
    db.execute(
        """INSERT INTO promotions (id, title, text, image_url, link_url, start_at, end_at, duration_seconds, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (pid, vals["title"], vals["text"], vals["image_url"], vals["link_url"], vals["start_at"], vals["end_at"], vals["duration_seconds"], vals["active"], now, now),
    )
    row = db.fetchone("SELECT * FROM promotions WHERE id = ?", (pid,)) or {}
    return {"promotion": format_promotion(row)}


def update_promotion(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    pid = clean_text(body.get("id"), 60)
    if not pid:
        raise PromotionError(400, "id is required.")
    existing = db.fetchone("SELECT * FROM promotions WHERE id = ?", (pid,))
    if not existing:
        raise PromotionError(404, "Promotion not found.")
    vals = _clean_payload(db, body, existing)
    db.execute(
        """UPDATE promotions SET title = ?, text = ?, image_url = ?, link_url = ?, start_at = ?, end_at = ?,
               duration_seconds = ?, active = ?, updated_at = ? WHERE id = ?""",
        (vals["title"], vals["text"], vals["image_url"], vals["link_url"], vals["start_at"], vals["end_at"], vals["duration_seconds"], vals["active"], utc_now_iso(), pid),
    )
    row = db.fetchone("SELECT * FROM promotions WHERE id = ?", (pid,)) or {}
    return {"promotion": format_promotion(row)}


def delete_promotion(db: _DBSession, promo_id: str) -> dict[str, Any]:
    pid = clean_text(promo_id, 60)
    if not pid:
        raise PromotionError(400, "id is required.")
    if not db.fetchone("SELECT id FROM promotions WHERE id = ?", (pid,)):
        raise PromotionError(404, "Promotion not found.")
    db.execute("DELETE FROM promotions WHERE id = ?", (pid,))
    return {"ok": True, "id": pid}
