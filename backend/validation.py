"""Input validation, phone/WhatsApp normalization, and URL helpers.

Adapts Project B's WhatsApp number validator and location URL builders
to Paramparik Life's multi-variant catalogue and checkout rules.
"""

from __future__ import annotations

import math
import re
from typing import Any
from urllib.parse import quote

INDIAN_STATES = [
    "Andaman and Nicobar Islands",
    "Andhra Pradesh",
    "Arunachal Pradesh",
    "Assam",
    "Bihar",
    "Chandigarh",
    "Chhattisgarh",
    "Dadra and Nagar Haveli and Daman and Diu",
    "Delhi",
    "Goa",
    "Gujarat",
    "Haryana",
    "Himachal Pradesh",
    "Jammu and Kashmir",
    "Jharkhand",
    "Karnataka",
    "Kerala",
    "Ladakh",
    "Lakshadweep",
    "Madhya Pradesh",
    "Maharashtra",
    "Manipur",
    "Meghalaya",
    "Mizoram",
    "Nagaland",
    "Odisha",
    "Puducherry",
    "Punjab",
    "Rajasthan",
    "Sikkim",
    "Tamil Nadu",
    "Telangana",
    "Tripura",
    "Uttar Pradesh",
    "Uttarakhand",
    "West Bengal",
]

ALLOWED_ORDER_STATUSES = ("new", "confirmed", "preparing", "packed", "ready", "dispatched", "completed", "cancelled")
ALLOWED_ORDER_MODES = ("Home Delivery", "Store Pickup")
ALLOWED_PAYMENT_METHODS = ("upi", "later")
ALLOWED_TAGS = {"bestseller", "bestsellers", "popular", "new", "new arrival", "new arrivals", "recommended"}

_SLUG_RE = re.compile(r"[^a-z0-9]+")
_UPI_VPA_RE = re.compile(r"^[\w.\-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$")
_INDIAN_MOBILE_RE = re.compile(r"^[6-9]\d{9}$")
_PIN_RE = re.compile(r"^[1-9]\d{5}$")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_SAFE_REL_IMAGE_RE = re.compile(r"^assets/[A-Za-z0-9._/\-]+$")


def slugify(value: str) -> str:
    return _SLUG_RE.sub("-", str(value or "").strip().lower()).strip("-")


def clean_text(value: Any, max_len: int = 500) -> str:
    if value is None:
        return ""
    s = str(value).strip()
    return s[:max_len]


def to_number(value: Any, allow_none: bool = True) -> float | None:
    if value is None or value == "":
        return None if allow_none else 0.0
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num):
        return None
    return round(num, 2)


def clean_int(value: Any, default: int = 0, min_val: int = 0, max_val: int = 100000) -> int:
    try:
        num = int(float(value))
    except (TypeError, ValueError):
        return default
    return max(min_val, min(max_val, num))


def clean_bool(value: Any, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return default
    if isinstance(value, (int, float)):
        return bool(value)
    s = str(value).strip().lower()
    if s in ("true", "1", "yes", "on"):
        return True
    if s in ("false", "0", "no", "off", ""):
        return False
    return default


def validate_image_url(value: Any) -> tuple[bool, str | None, str]:
    raw = clean_text(value, 500)
    if not raw:
        return True, None, ""
    if ".." in raw or "\x00" in raw:
        return False, None, "Image path cannot contain '..'."
    if _SAFE_REL_IMAGE_RE.match(raw):
        return True, raw, ""
    if raw.startswith("https://") or raw.startswith("http://"):
        return True, raw, ""
    return False, None, "Image must be an 'assets/...' path or an https:// URL."


def validate_social_url(value: Any) -> tuple[bool, str, str]:
    raw = clean_text(value, 300)
    if not raw:
        return True, "", ""
    if raw.startswith("https://") or raw.startswith("http://"):
        return True, raw, ""
    return False, "", "Social link must start with https:// or http://."


def validate_whatsapp_number(raw_number: Any, default_country_code: str = "91") -> dict[str, Any]:
    """Port of Project B's validateWhatsAppNumber with strict Indian/international checks."""
    raw = str(raw_number or "").strip()
    if not raw:
        return {"valid": False, "normalized": "", "e164": "", "error": "Store WhatsApp number is missing."}

    has_plus = raw.startswith("+")
    has_double_zero = not has_plus and raw.startswith("00")
    digits = re.sub(r"[^\d]", "", raw)

    if not digits:
        return {"valid": False, "normalized": "", "e164": "", "error": f'Invalid WhatsApp number "{raw}": no digits found.'}

    if has_double_zero and len(digits) > 10:
        digits = digits[2:]

    if default_country_code == "91":
        if digits.startswith("91") and (has_plus or has_double_zero or len(digits) >= 11):
            sub = digits[2:]
            if len(sub) != 10:
                return {
                    "valid": False,
                    "normalized": "",
                    "e164": "",
                    "error": f'Invalid Indian WhatsApp number "{raw}": expected 10 digits after +91 (got {len(sub)}).',
                }
            if not _INDIAN_MOBILE_RE.match(sub):
                return {
                    "valid": False,
                    "normalized": "",
                    "e164": "",
                    "error": f'Invalid Indian mobile number "{raw}": must start with 6, 7, 8, or 9.',
                }
            return {"valid": True, "normalized": f"91{sub}", "e164": f"+91{sub}", "error": ""}

        if not has_plus and not has_double_zero and digits.startswith("0") and len(digits) == 11:
            sub = digits[1:]
            if not _INDIAN_MOBILE_RE.match(sub):
                return {
                    "valid": False,
                    "normalized": "",
                    "e164": "",
                    "error": f'Invalid Indian mobile number "{raw}": must start with 6, 7, 8, or 9.',
                }
            return {"valid": True, "normalized": f"91{sub}", "e164": f"+91{sub}", "error": ""}

        if not has_plus and not has_double_zero and len(digits) == 10:
            if not _INDIAN_MOBILE_RE.match(digits):
                return {
                    "valid": False,
                    "normalized": "",
                    "e164": "",
                    "error": f'Invalid Indian mobile number "{raw}": must start with 6, 7, 8, or 9.',
                }
            return {"valid": True, "normalized": f"91{digits}", "e164": f"+91{digits}", "error": ""}

    if (has_plus or has_double_zero) and 8 <= len(digits) <= 15:
        return {"valid": True, "normalized": digits, "e164": f"+{digits}", "error": ""}

    if not has_plus and not has_double_zero and 11 <= len(digits) <= 15 and not digits.startswith("0"):
        return {"valid": True, "normalized": digits, "e164": f"+{digits}", "error": ""}

    return {
        "valid": False,
        "normalized": "",
        "e164": "",
        "error": f'Invalid WhatsApp number "{raw}": incomplete ({len(digits)} digits) or missing country code.',
    }


def normalize_indian_phone(raw_phone: Any) -> str:
    digits = re.sub(r"[^\d]", "", str(raw_phone or ""))
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    return digits


def is_valid_indian_phone(raw_phone: Any) -> bool:
    return bool(_INDIAN_MOBILE_RE.match(normalize_indian_phone(raw_phone)))


def is_valid_upi_vpa(vpa: Any) -> bool:
    raw = str(vpa or "").strip()
    if not raw:
        return True
    return bool(_UPI_VPA_RE.match(raw))


def is_valid_pin(pin: Any) -> bool:
    return bool(_PIN_RE.match(re.sub(r"\s+", "", str(pin or ""))))


def is_valid_email(email: Any) -> bool:
    raw = str(email or "").strip()
    if not raw:
        return True
    return bool(_EMAIL_RE.match(raw))


def sanitize_location(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    lat = to_number(raw.get("lat"))
    lng = to_number(raw.get("lng"))
    if lat is None or lng is None:
        return None
    lat_f = float(raw.get("lat"))
    lng_f = float(raw.get("lng"))
    if not (math.isfinite(lat_f) and math.isfinite(lng_f)):
        return None
    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0):
        return None
    lat_r = round(lat_f, 6)
    lng_r = round(lng_f, 6)
    accuracy = clean_int(raw.get("accuracy"), default=0, min_val=0, max_val=100000)
    near_location = clean_text(raw.get("nearLocation"), 240)
    return {
        "lat": lat_r,
        "lng": lng_r,
        "accuracy": accuracy,
        "nearLocation": near_location,
        "mapsUrl": build_maps_pin_url(lat_r, lng_r),
    }


def build_maps_pin_url(lat: float, lng: float) -> str:
    return f"https://maps.google.com/?q={lat},{lng}"


def build_maps_directions_url(
    store_location: dict[str, Any] | None,
    store_address: str,
    dest_lat: float,
    dest_lng: float,
) -> str:
    origin = ""
    if isinstance(store_location, dict):
        slat = store_location.get("lat")
        slng = store_location.get("lng")
        if isinstance(slat, (int, float)) and isinstance(slng, (int, float)):
            origin = f"{slat},{slng}"
    if not origin:
        origin = clean_text(store_address, 300)
    if not origin:
        return build_maps_pin_url(dest_lat, dest_lng)
    return (
        f"https://www.google.com/maps/dir/?api=1&origin={quote(origin, safe=',')}"
        f"&destination={dest_lat},{dest_lng}&travelmode=driving"
    )


def format_inr(amount: float | int) -> str:
    """Format INR using Indian grouping (e.g., 12,345 or 1,23,456.5)."""
    val = float(amount)
    neg = val < 0
    val = abs(val)
    if val.is_integer():
        int_part = str(int(val))
        dec_part = ""
    else:
        formatted = f"{val:.2f}".rstrip("0").rstrip(".")
        int_part, dec_part = formatted.split(".") if "." in formatted else (formatted, "")
    if len(int_part) > 3:
        last3 = int_part[-3:]
        rest = int_part[:-3]
        groups = []
        while len(rest) > 2:
            groups.insert(0, rest[-2:])
            rest = rest[:-2]
        if rest:
            groups.insert(0, rest)
        int_part = ",".join(groups) + "," + last3
    out = f"₹{int_part}" + (f".{dec_part}" if dec_part else "")
    return f"-{out}" if neg else out


def build_whatsapp_url(normalized_number: str, message: str) -> str:
    if not normalized_number:
        return ""
    return f"https://wa.me/{normalized_number}?text={quote(message, safe='')}"


def normalize_tags(raw: Any) -> list[str]:
    if isinstance(raw, str):
        items = [x.strip().lower() for x in raw.split(",")]
    elif isinstance(raw, list):
        items = [str(x).strip().lower() for x in raw]
    else:
        return []
    out: list[str] = []
    for item in items:
        if item and item not in out:
            out.append(item[:40])
    return out[:12]


def validate_variant_payload(raw: Any, idx: int = 0) -> tuple[dict[str, Any] | None, str]:
    if not isinstance(raw, dict):
        return None, f"Variant #{idx + 1} must be an object."
    label = clean_text(raw.get("label"), 60)
    if not label:
        return None, f"Variant #{idx + 1} label (pack size) is required."
    vid = slugify(raw.get("id") or label) or f"variant-{idx + 1}"
    mrp = to_number(raw.get("mrp"))
    price = to_number(raw.get("price"))
    if mrp is not None and (mrp < 0 or mrp > 1_000_000):
        return None, f'Variant "{label}" has an invalid MRP.'
    if price is not None and (price < 0 or price > 1_000_000):
        return None, f'Variant "{label}" has an invalid selling price.'
    available = clean_bool(raw.get("available"), default=price is not None and price > 0)
    stock_qty = clean_int(raw.get("stockQty"), default=25 if available else 0, min_val=0, max_val=100000)
    if available and (price is None or price <= 0):
        return None, f'Variant "{label}" must have a selling price greater than 0 when available.'
    if not available:
        stock_qty = 0
    elif stock_qty == 0:
        available = False
    return {
        "id": vid,
        "label": label,
        "mrp": mrp,
        "price": price,
        "available": available,
        "stockQty": stock_qty,
        "sortOrder": clean_int(raw.get("sortOrder"), default=idx, min_val=0, max_val=10000),
    }, ""
