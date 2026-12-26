"""Core business logic for Paramparik Life API."""

from __future__ import annotations

import json
import re
import secrets
import time
from typing import Any

from backend import business, stores
from backend.db import (
    DEFAULT_CATEGORY_ICONS,
    DEFAULT_CATEGORY_IMAGES,
    _DBSession,
    seed_from_catalogue_json,
    utc_now_iso,
)
from backend.validation import (
    ALLOWED_ORDER_MODES,
    ALLOWED_ORDER_STATUSES,
    ALLOWED_PAYMENT_METHODS,
    INDIAN_STATES,
    build_maps_directions_url,
    build_whatsapp_url,
    clean_bool,
    clean_int,
    clean_text,
    format_inr,
    is_valid_email,
    is_valid_indian_phone,
    is_valid_pin,
    is_valid_upi_vpa,
    normalize_indian_phone,
    normalize_tags,
    sanitize_location,
    slugify,
    to_number,
    validate_image_url,
    validate_social_url,
    validate_variant_payload,
    validate_whatsapp_number,
)


class ApiError(Exception):
    def __init__(self, status: int, message: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.details = details or {}


# =============================================================================
# Rate limiting (DB-backed so limits survive across serverless cold starts)
# =============================================================================

def check_rate_limit(db: _DBSession, bucket: str, max_hits: int, window_seconds: int) -> None:
    now = int(time.time())
    row = db.fetchone("SELECT count, reset_at FROM rate_limits WHERE bucket = ?", (bucket,))
    if not row or int(row["reset_at"]) <= now:
        reset_at = now + window_seconds
        if row:
            db.execute("UPDATE rate_limits SET count = ?, reset_at = ? WHERE bucket = ?", (1, reset_at, bucket))
        else:
            # two first requests can arrive together: the second one counts instead of failing
            db.execute(
                "INSERT INTO rate_limits (bucket, count, reset_at) VALUES (?, ?, ?) ON CONFLICT (bucket) DO UPDATE SET count = rate_limits.count + 1",
                (bucket, 1, reset_at),
            )
        return
    if int(row["count"]) >= max_hits:
        retry_after = max(1, int(row["reset_at"]) - now)
        raise ApiError(429, f"Too many requests. Please try again in {retry_after} seconds.", {"code": "busy"})
    db.execute("UPDATE rate_limits SET count = count + 1 WHERE bucket = ?", (bucket,))


def refuse_if_limited(db: _DBSession, bucket: str, max_hits: int) -> None:
    """Refuses like check_rate_limit once the limit is reached, but doesn't count this request."""
    row = db.fetchone("SELECT count, reset_at FROM rate_limits WHERE bucket = ?", (bucket,))
    left = int(row["reset_at"]) - int(time.time()) if row else 0
    if left > 0 and int(row["count"]) >= max_hits:
        raise ApiError(429, f"Too many requests. Please try again in {left} seconds.", {"code": "busy"})


def clear_rate_limit(db: _DBSession, bucket: str) -> None:
    db.execute("DELETE FROM rate_limits WHERE bucket = ?", (bucket,))


# =============================================================================
# Catalogue
# =============================================================================

def parse_details(text: Any) -> list[dict[str, str]]:
    """'Ingredients: Mustard seeds' lines -> [{label, value}]; a line without a label keeps label ''."""
    out: list[dict[str, str]] = []
    for line in str(text or "").splitlines():
        line = line.strip()
        if not line:
            continue
        m = re.match(r"^([^:]{2,40}):\s*(.+)$", line)
        out.append({"label": m.group(1).strip(), "value": m.group(2).strip()} if m else {"label": "", "value": line})
        if len(out) >= 12:
            break
    return out


def get_catalog(db: _DBSession, include_inactive: bool = False) -> dict[str, Any]:
    cat_rows = db.fetchall("SELECT id, name, sort_order, icon, image FROM categories ORDER BY sort_order ASC, name ASC")
    where = "" if include_inactive else "WHERE p.active = 1"
    prod_rows = db.fetchall(
        f"""SELECT p.id, p.name, p.display_name, p.hindi_name, p.brand, p.category_id,
                   p.image, p.intro, p.description, p.details, p.tags_json, p.active, p.sort_order,
                   p.created_at, p.updated_at, c.name AS category_name
            FROM products p
            JOIN categories c ON c.id = p.category_id
            {where}
            ORDER BY p.sort_order ASC, p.display_name ASC"""
    )
    var_rows = db.fetchall(
        """SELECT id, product_id, label, mrp, price, available, stock_qty, sort_order
           FROM product_variants
           ORDER BY sort_order ASC, label ASC"""
    )
    # Customers see what can actually be sold right now: across active stores, minus units held for
    # pending payments / paid orders. Admin (include_inactive) sees the raw on-hand stock.
    sellable = {} if include_inactive else stores.sellable_map(db)
    by_prod: dict[str, list[dict[str, Any]]] = {}
    for v in var_rows:
        raw_qty = int(v["stock_qty"] or 0)
        stock_qty = raw_qty if include_inactive else int(sellable.get((v["product_id"], v["id"]), raw_qty))
        avail = bool(v["available"]) and v["price"] is not None and (stock_qty > 0 or include_inactive)
        by_prod.setdefault(v["product_id"], []).append(
            {
                "id": v["id"],
                "label": v["label"],
                "mrp": v["mrp"],
                "price": v["price"],
                "available": bool(v["available"]) and v["price"] is not None and stock_qty > 0,
                "inStock": bool(v["available"]) and v["price"] is not None and stock_qty > 0,
                "stockQty": stock_qty,
                "_visible": avail,
            }
        )

    products: list[dict[str, Any]] = []
    cat_counts: dict[str, int] = {}
    for p in prod_rows:
        variants_raw = by_prod.get(p["id"], [])
        variants = [
            {k: val for k, val in v.items() if k != "_visible"}
            for v in variants_raw
            if include_inactive or v["_visible"]
        ]
        # Keep products with available variants on storefront; keep all for admin.
        if not include_inactive and not any(v["available"] for v in variants):
            continue
        try:
            tags = json.loads(p["tags_json"] or "[]")
            if not isinstance(tags, list):
                tags = []
        except ValueError:
            tags = []
        products.append(
            {
                "id": p["id"],
                "name": p["name"],
                "displayName": p["display_name"],
                "hindiName": p["hindi_name"] or "",
                "brand": p["brand"],
                "category": p["category_name"],
                "categoryId": p["category_id"],
                "image": p["image"] or None,
                "intro": p.get("intro") or "",
                "description": p["description"] or "",
                "details": parse_details(p.get("details")),
                "detailsText": p.get("details") or "",
                "tags": tags,
                "active": bool(p["active"]),
                "variants": variants,
                "updatedAt": p["updated_at"],
            }
        )
        cat_counts[p["category_id"]] = cat_counts.get(p["category_id"], 0) + 1

    categories: list[dict[str, Any]] = []
    for c in cat_rows:
        cnt = cat_counts.get(c["id"], 0)
        if not include_inactive and cnt == 0:
            continue
        categories.append(
            {
                "id": c["id"],
                "name": c["name"],
                "count": cnt,
                "icon": c["icon"] or DEFAULT_CATEGORY_ICONS.get(c["id"], "bottle"),
                "image": c["image"] or DEFAULT_CATEGORY_IMAGES.get(c["id"]),
            }
        )

    return {"categories": categories, "products": products, "source": "db"}


def _ensure_category(db: _DBSession, category_name: str, category_id: str | None = None) -> tuple[str, str]:
    clean_name = clean_text(category_name, 80)
    cid = slugify(category_id or clean_name)
    if not cid:
        raise ApiError(400, "Category is required.")
    existing = db.fetchone("SELECT id, name FROM categories WHERE id = ?", (cid,))
    if existing:
        return existing["id"], existing["name"]
    if not clean_name:
        raise ApiError(400, "Category name is required.")
    db.execute(
        "INSERT INTO categories (id, name, sort_order, icon, image) VALUES (?, ?, ?, ?, ?)",
        (cid, clean_name, 50, DEFAULT_CATEGORY_ICONS.get(cid, "bottle"), DEFAULT_CATEGORY_IMAGES.get(cid)),
    )
    return cid, clean_name


def _display_name_from_full(name: str, brand: str) -> str:
    prefix = brand.strip()
    if prefix and name.lower().startswith(prefix.lower() + " "):
        stripped = name[len(prefix) :].strip()
        if stripped:
            return stripped
    return name


def create_product(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise ApiError(400, "Invalid JSON payload.")
    name = clean_text(body.get("name"), 140)
    if len(name) < 2:
        raise ApiError(400, "Product name is required (at least 2 characters).")
    brand = clean_text(body.get("brand"), 80) or "Paramparik Life"
    display_name = clean_text(body.get("displayName"), 120) or _display_name_from_full(name, brand)
    hindi_name = clean_text(body.get("hindiName"), 140)
    description = clean_text(body.get("description"), 2000)
    intro = " ".join(clean_text(body.get("intro"), 160).split())
    details = clean_text(body.get("details"), 1200)
    tags = normalize_tags(body.get("tags"))
    active = clean_bool(body.get("active"), default=True)

    img_ok, image, img_err = validate_image_url(body.get("image"))
    if not img_ok:
        raise ApiError(400, img_err)

    cid, _ = _ensure_category(db, clean_text(body.get("category"), 80), body.get("categoryId"))

    # Accept either variants[] (Paramparik native) or flat pack/price/stockQty (Project B compat).
    raw_variants = body.get("variants")
    if not isinstance(raw_variants, list) or len(raw_variants) == 0:
        if body.get("pack") is not None:
            raw_variants = [
                {
                    "label": body.get("pack"),
                    "mrp": body.get("mrp"),
                    "price": body.get("price"),
                    "available": body.get("inStock", True),
                    "stockQty": body.get("stockQty", 10),
                }
            ]
        else:
            raise ApiError(400, "At least one pack size variant is required.")

    variants: list[dict[str, Any]] = []
    seen_vids: set[str] = set()
    for idx, rv in enumerate(raw_variants):
        parsed, err = validate_variant_payload(rv, idx)
        if err or not parsed:
            raise ApiError(400, err or "Invalid variant.")
        if parsed["id"] in seen_vids:
            parsed["id"] = f"{parsed['id']}-{idx + 1}"
        seen_vids.add(parsed["id"])
        variants.append(parsed)

    base_pid = slugify(body.get("id") or name) or f"product-{secrets.token_hex(4)}"
    pid = base_pid
    if db.fetchone("SELECT id FROM products WHERE id = ?", (pid,)):
        pid = f"{base_pid}-{secrets.token_hex(2)}"

    now = utc_now_iso()
    db.execute(
        """INSERT INTO products (
            id, name, display_name, hindi_name, brand, category_id,
            image, intro, description, details, tags_json, active, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            pid,
            name,
            display_name,
            hindi_name,
            brand,
            cid,
            image,
            intro,
            description,
            details,
            json.dumps(tags, ensure_ascii=False),
            1 if active else 0,
            -1,  # Place newly added products near the top
            now,
            now,
        ),
    )

    for v in variants:
        db.execute(
            """INSERT INTO product_variants (
                id, product_id, label, mrp, price, available, stock_qty, sort_order
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                v["id"],
                pid,
                v["label"],
                v["mrp"],
                v["price"],
                1 if v["available"] else 0,
                v["stockQty"],
                v["sortOrder"],
            ),
        )

    catalog = get_catalog(db, include_inactive=True)
    created = next((p for p in catalog["products"] if p["id"] == pid), None)
    return {"product": created, **catalog}


def update_product(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise ApiError(400, "Invalid JSON payload.")
    pid = clean_text(body.get("id"), 120)
    if not pid:
        raise ApiError(400, "Product id is required.")
    existing = db.fetchone("SELECT * FROM products WHERE id = ?", (pid,))
    if not existing:
        raise ApiError(404, "Product not found.")

    now = utc_now_iso()

    # Fast path: inline single-variant update (price / mrp / stockQty / available)
    variant_id = clean_text(body.get("variantId"), 80)
    if variant_id and "variants" not in body:
        vrow = db.fetchone(
            "SELECT * FROM product_variants WHERE product_id = ? AND id = ?",
            (pid, variant_id),
        )
        if not vrow:
            raise ApiError(404, "Variant not found.")
        next_label = clean_text(body.get("label"), 60) if body.get("label") is not None else vrow["label"]
        next_mrp = to_number(body["mrp"]) if "mrp" in body else vrow["mrp"]
        next_price = to_number(body["price"]) if "price" in body else vrow["price"]
        if next_mrp is not None and (next_mrp < 0 or next_mrp > 1_000_000):
            raise ApiError(400, "MRP must be between 0 and 10,00,000.")
        if next_price is not None and (next_price < 0 or next_price > 1_000_000):
            raise ApiError(400, "Price must be between 0 and 10,00,000.")
        next_stock = clean_int(body["stockQty"], default=int(vrow["stock_qty"] or 0), min_val=0, max_val=100000) if "stockQty" in body else int(vrow["stock_qty"] or 0)
        if "available" in body or "inStock" in body:
            next_avail = clean_bool(body.get("available") if "available" in body else body.get("inStock"))
            if next_avail and next_stock == 0:
                next_stock = max(1, int(vrow["stock_qty"] or 10))
            elif not next_avail:
                next_stock = 0
        else:
            next_avail = bool(vrow["available"]) if "stockQty" not in body else next_stock > 0
        if next_avail and (next_price is None or next_price <= 0):
            raise ApiError(400, "Selling price must be greater than 0 when variant is available.")
        if next_stock == 0:
            next_avail = False
        db.execute(
            """UPDATE product_variants
               SET label = ?, mrp = ?, price = ?, available = ?, stock_qty = ?
               WHERE product_id = ? AND id = ?""",
            (next_label, next_mrp, next_price, 1 if next_avail else 0, next_stock, pid, variant_id),
        )
        db.execute("UPDATE products SET updated_at = ? WHERE id = ?", (now, pid))
        return get_catalog(db, include_inactive=True)

    # Full product update
    name = clean_text(body.get("name"), 140) if body.get("name") is not None else existing["name"]
    if len(name) < 2:
        raise ApiError(400, "Product name must be at least 2 characters.")
    brand = clean_text(body.get("brand"), 80) if body.get("brand") is not None else existing["brand"]
    if not brand:
        brand = "Paramparik Life"
    display_name = (
        clean_text(body.get("displayName"), 120)
        if body.get("displayName") is not None and clean_text(body.get("displayName"), 120)
        else (existing["display_name"] if body.get("name") is None else _display_name_from_full(name, brand))
    )
    hindi_name = clean_text(body.get("hindiName"), 140) if "hindiName" in body else existing["hindi_name"]
    description = clean_text(body.get("description"), 2000) if "description" in body else existing["description"]
    intro = " ".join(clean_text(body.get("intro"), 160).split()) if "intro" in body else (existing.get("intro") or "")
    details = clean_text(body.get("details"), 1200) if "details" in body else (existing.get("details") or "")
    tags = normalize_tags(body["tags"]) if "tags" in body else json.loads(existing["tags_json"] or "[]")
    active = clean_bool(body["active"], default=bool(existing["active"])) if "active" in body else bool(existing["active"])

    if "image" in body:
        img_ok, image, img_err = validate_image_url(body.get("image"))
        if not img_ok:
            raise ApiError(400, img_err)
    else:
        image = existing["image"]

    if "category" in body or "categoryId" in body:
        cid, _ = _ensure_category(db, clean_text(body.get("category"), 80), body.get("categoryId"))
    else:
        cid = existing["category_id"]

    db.execute(
        """UPDATE products
           SET name = ?, display_name = ?, hindi_name = ?, brand = ?, category_id = ?,
               image = ?, intro = ?, description = ?, details = ?, tags_json = ?, active = ?, updated_at = ?
           WHERE id = ?""",
        (
            name,
            display_name,
            hindi_name,
            brand,
            cid,
            image,
            intro,
            description,
            details,
            json.dumps(tags, ensure_ascii=False),
            1 if active else 0,
            now,
            pid,
        ),
    )

    if isinstance(body.get("variants"), list):
        if len(body["variants"]) == 0:
            raise ApiError(400, "A product must have at least one variant.")
        parsed_variants: list[dict[str, Any]] = []
        seen_vids: set[str] = set()
        for idx, rv in enumerate(body["variants"]):
            parsed, err = validate_variant_payload(rv, idx)
            if err or not parsed:
                raise ApiError(400, err or "Invalid variant.")
            if parsed["id"] in seen_vids:
                parsed["id"] = f"{parsed['id']}-{idx + 1}"
            seen_vids.add(parsed["id"])
            parsed_variants.append(parsed)
        db.execute("DELETE FROM product_variants WHERE product_id = ?", (pid,))
        for v in parsed_variants:
            db.execute(
                """INSERT INTO product_variants (
                    id, product_id, label, mrp, price, available, stock_qty, sort_order
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    v["id"],
                    pid,
                    v["label"],
                    v["mrp"],
                    v["price"],
                    1 if v["available"] else 0,
                    v["stockQty"],
                    v["sortOrder"],
                ),
            )

    return get_catalog(db, include_inactive=True)


def delete_product(db: _DBSession, pid: str) -> dict[str, Any]:
    pid = clean_text(pid, 120)
    if not pid:
        raise ApiError(400, "Query parameter 'id' is required.")
    existing = db.fetchone("SELECT id FROM products WHERE id = ?", (pid,))
    if not existing:
        raise ApiError(404, "Product not found.")
    db.execute("DELETE FROM product_variants WHERE product_id = ?", (pid,))
    db.execute("DELETE FROM products WHERE id = ?", (pid,))
    return get_catalog(db, include_inactive=True)


def reset_catalog(db: _DBSession, body: dict[str, Any] | None = None, is_prod: bool = False, allow_reset: bool = False) -> dict[str, Any]:
    if is_prod and not allow_reset:
        raise ApiError(403, "Catalogue reset is disabled in production. Set ALLOW_CATALOG_RESET=true if needed.")
    mode = clean_text((body or {}).get("mode"), 20).lower() or "missing"
    replace = False
    if mode == "replace":
        if clean_text((body or {}).get("confirm"), 20) != "RESET":
            raise ApiError(400, "Destructive replace requires confirm: 'RESET'.")
        replace = True
    stats = seed_from_catalogue_json(db, replace=replace)
    return {"reset": stats, **get_catalog(db, include_inactive=True)}


# =============================================================================
# Settings
# =============================================================================

def _format_settings_row(row: dict[str, Any]) -> dict[str, Any]:
    loc = None
    if row.get("store_location_json"):
        try:
            loc = json.loads(row["store_location_json"])
        except ValueError:
            loc = None
    return {
        "whatsappNumber": row.get("whatsapp_number") or "",
        "businessWhatsappNumber": row.get("business_whatsapp_number") or "",
        "upiVpa": row.get("upi_vpa") or "",
        "upiPayeeName": row.get("upi_payee_name") or "Paramparik Life",
        "upiMerchantCode": row.get("upi_merchant_code") or "",
        "deliveryCharge": row.get("delivery_charge"),
        "freeDeliveryAbove": row.get("free_delivery_above"),
        "deliveryNote": row.get("delivery_note") or "",
        "pickupNote": row.get("pickup_note") or "",
        "pickupEnabled": bool(row.get("pickup_enabled", 1)),
        "requireGpsPin": bool(row.get("require_gps_pin", 0)),
        "storeAddress": row.get("store_address") or "",
        "storeHours": row.get("store_hours") or "",
        "storeLocation": loc,
        "contactPhone": row.get("contact_phone") or "",
        "contactEmail": row.get("contact_email") or "",
        "socialInstagram": row.get("social_instagram") or "",
        "socialFacebook": row.get("social_facebook") or "",
        "socialYoutube": row.get("social_youtube") or "",
        "policyPrivacy": row.get("policy_privacy") or "",
        "policyTerms": row.get("policy_terms") or "",
        "policyRefund": row.get("policy_refund") or "",
        "policyDelivery": row.get("policy_delivery") or "",
        "policyCancellation": row.get("policy_cancellation") or "",
        "policyShop": row.get("policy_shop") or "",
        "updatedAt": row.get("updated_at") or "",
    }


POLICY_KEYS = ("privacy", "terms", "delivery", "refund", "cancellation", "shop")


def get_policies(db: _DBSession) -> dict[str, Any]:
    """Public policy records (Feature 09) + shop contact details for the policy dialogs."""
    s = get_settings(db)
    return {
        "policies": {
            "privacy": s.get("policyPrivacy", ""),
            "terms": s.get("policyTerms", ""),
            "delivery": s.get("policyDelivery", ""),
            "refund": s.get("policyRefund", ""),
            "cancellation": s.get("policyCancellation", ""),
            "shop": s.get("policyShop", ""),
        },
        "contact": {
            "name": (s.get("business") or {}).get("name") or s.get("upiPayeeName") or "Paramparik Life",
            "phone": s.get("contactPhone") or "",
            "email": s.get("contactEmail") or "",
            "address": s.get("storeAddress") or "",
            "hours": s.get("storeHours") or "",
            "whatsapp": s.get("whatsappNumber") or "",
        },
    }


def get_settings(db: _DBSession) -> dict[str, Any]:
    row = db.fetchone("SELECT * FROM store_settings WHERE key = ?", ("default",))
    if not row:
        return {}
    out = _format_settings_row(row)
    out["business"] = business.load(db)  # name, colours, opening, minimum order ... set in the admin portal
    if out["business"]["name"] and not row.get("upi_payee_name"):
        out["upiPayeeName"] = out["business"]["name"]
    return out


def update_settings(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise ApiError(400, "Invalid JSON payload.")
    cur = get_settings(db)

    wa_raw = body["whatsappNumber"] if "whatsappNumber" in body else cur.get("whatsappNumber", "")
    wa_raw_s = clean_text(wa_raw, 30)
    if wa_raw_s:
        wa_check = validate_whatsapp_number(wa_raw_s, "91")
        if not wa_check["valid"]:
            raise ApiError(400, wa_check["error"])
        whatsapp_number = wa_check["normalized"]
    else:
        whatsapp_number = ""

    upi_vpa = clean_text(body["upiVpa"], 120) if "upiVpa" in body else cur.get("upiVpa", "")
    if not is_valid_upi_vpa(upi_vpa):
        raise ApiError(400, "Enter a valid UPI ID (for example: name@okhdfcbank).")

    upi_payee_name = clean_text(body["upiPayeeName"], 80) if "upiPayeeName" in body else cur.get("upiPayeeName", "Paramparik Life")
    upi_merchant_code = clean_text(body["upiMerchantCode"], 12) if "upiMerchantCode" in body else cur.get("upiMerchantCode", "")
    if upi_merchant_code and not (upi_merchant_code.isdigit() and len(upi_merchant_code) == 4):
        raise ApiError(400, "Merchant code (MCC) must be 4 digits or left blank.")

    delivery_charge = to_number(body["deliveryCharge"]) if "deliveryCharge" in body else cur.get("deliveryCharge")
    if delivery_charge is not None and (delivery_charge < 0 or delivery_charge > 10000):
        raise ApiError(400, "Delivery charge must be between 0 and 10,000.")
    free_above = to_number(body["freeDeliveryAbove"]) if "freeDeliveryAbove" in body else cur.get("freeDeliveryAbove")
    if free_above is not None and (free_above < 0 or free_above > 100000):
        raise ApiError(400, "Free delivery threshold must be between 0 and 1,00,000.")

    contact_email = clean_text(body["contactEmail"], 120) if "contactEmail" in body else cur.get("contactEmail", "")
    if not is_valid_email(contact_email):
        raise ApiError(400, "Enter a valid contact email address.")

    social_vals: dict[str, str] = {}
    for key in ("socialInstagram", "socialFacebook", "socialYoutube"):
        val = body[key] if key in body else cur.get(key, "")
        ok, cleaned, err = validate_social_url(val)
        if not ok:
            raise ApiError(400, err)
        social_vals[key] = cleaned

    if "storeLocation" in body:
        store_loc = sanitize_location(body.get("storeLocation")) if body.get("storeLocation") is not None else None
    else:
        store_loc = cur.get("storeLocation")

    now = utc_now_iso()
    db.execute(
        """UPDATE store_settings
           SET whatsapp_number = ?, upi_vpa = ?, upi_payee_name = ?, upi_merchant_code = ?,
               delivery_charge = ?, free_delivery_above = ?, delivery_note = ?, pickup_note = ?,
               pickup_enabled = ?, require_gps_pin = ?, store_address = ?, store_hours = ?,
               store_location_json = ?, contact_phone = ?, contact_email = ?,
               social_instagram = ?, social_facebook = ?, social_youtube = ?,
               policy_privacy = ?, policy_terms = ?, policy_refund = ?,
               policy_delivery = ?, policy_cancellation = ?, policy_shop = ?, updated_at = ?
           WHERE key = ?""",
        (
            whatsapp_number,
            upi_vpa,
            upi_payee_name or "Paramparik Life",
            upi_merchant_code,
            delivery_charge,
            free_above,
            clean_text(body["deliveryNote"], 300) if "deliveryNote" in body else cur.get("deliveryNote", ""),
            clean_text(body["pickupNote"], 300) if "pickupNote" in body else cur.get("pickupNote", ""),
            1 if (clean_bool(body["pickupEnabled"]) if "pickupEnabled" in body else cur.get("pickupEnabled", True)) else 0,
            1 if (clean_bool(body["requireGpsPin"]) if "requireGpsPin" in body else cur.get("requireGpsPin", False)) else 0,
            clean_text(body["storeAddress"], 300) if "storeAddress" in body else cur.get("storeAddress", ""),
            clean_text(body["storeHours"], 120) if "storeHours" in body else cur.get("storeHours", ""),
            json.dumps(store_loc, ensure_ascii=False) if store_loc else None,
            clean_text(body["contactPhone"], 30) if "contactPhone" in body else cur.get("contactPhone", ""),
            contact_email,
            social_vals["socialInstagram"],
            social_vals["socialFacebook"],
            social_vals["socialYoutube"],
            clean_text(body["policyPrivacy"], 12000) if "policyPrivacy" in body else cur.get("policyPrivacy", ""),
            clean_text(body["policyTerms"], 12000) if "policyTerms" in body else cur.get("policyTerms", ""),
            clean_text(body["policyRefund"], 12000) if "policyRefund" in body else cur.get("policyRefund", ""),
            clean_text(body["policyDelivery"], 12000) if "policyDelivery" in body else cur.get("policyDelivery", ""),
            clean_text(body["policyCancellation"], 12000) if "policyCancellation" in body else cur.get("policyCancellation", ""),
            clean_text(body["policyShop"], 12000) if "policyShop" in body else cur.get("policyShop", ""),
            now,
            "default",
        ),
    )
    if "businessWhatsappNumber" in body:
        raw_b = clean_text(body.get("businessWhatsappNumber"), 30)
        biz = ""
        if raw_b:
            chk = validate_whatsapp_number(raw_b, "91")
            if not chk["valid"]:
                raise ApiError(400, f"Business WhatsApp number: {chk['error']}")
            biz = chk["normalized"]
        db.execute("UPDATE store_settings SET business_whatsapp_number = ? WHERE key = ?", (biz, "default"))
    return get_settings(db)


# =============================================================================
# Orders (authoritative server-side price & total calculation)
# =============================================================================

def _generate_order_id(db: _DBSession) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(8):
        code = "".join(secrets.choice(alphabet) for _ in range(6))
        oid = f"PL-{code}"
        if not db.fetchone("SELECT order_id FROM orders WHERE order_id = ?", (oid,)):
            return oid
    return f"PL-{secrets.token_hex(4).upper()}"


def _build_whatsapp_message(
    order_id: str,
    mode: str,
    customer: dict[str, Any],
    items: list[dict[str, Any]],
    subtotal: float,
    delivery_charge: float | None,
    delivery_known: bool,
    grand_total: float,
    payment_method: str,
    payment_ref: str | None,
    instructions: str,
    settings: dict[str, Any],
) -> str:
    lines = ["*PARAMPARIK LIFE — NEW ORDER*", f"*Order ID:* {order_id}", f"*Mode:* {mode}", ""]
    lines.append(f"*Customer Name:* {customer['name']}")
    lines.append(f"*WhatsApp Number:* +91 {customer['phone']}")
    if mode == "Home Delivery":
        lines.append("*Delivery Address:*")
        lines.append(f"{customer['flat']}, {customer['address']}")
        lines.append(f"{customer['area']}, {customer['city']}")
        lines.append(f"{customer['state']} – {customer['pin']}")
    elif settings.get("storeAddress"):
        lines.append(f"*Store Pickup Address:* {settings['storeAddress']}")
    pin = customer.get("pinnedLocation")
    if isinstance(pin, dict):
        if pin.get("nearLocation"):
            lines.append(f"*Near Location:* {pin['nearLocation']}")
        if pin.get("mapsUrl"):
            lines.append(f"*Exact Pin:* {pin['mapsUrl']}")
        if pin.get("directionsUrl") and mode == "Home Delivery":
            lines.append(f"*Route (Store → House):* {pin['directionsUrl']}")
    lines.extend(["", "*ORDER ITEMS:*"])
    for idx, it in enumerate(items, start=1):
        lines.append(f"{idx}. *{it['name']}*")
        lines.append(f"   Variant: {it['label']}")
        lines.append(f"   Quantity: {it['qty']}")
        lines.append(f"   Unit Price: {format_inr(it['unitPrice'])}")
        lines.append(f"   Line Total: {format_inr(it['lineTotal'])}")
        lines.append("")
    lines.append(f"*Subtotal:* {format_inr(subtotal)}")
    if mode == "Store Pickup":
        lines.append("*Delivery Charge:* Free (Store Pickup)")
        lines.append(f"*Final Total:* {format_inr(grand_total)}")
    else:
        dlv = ("Free" if delivery_charge == 0 else format_inr(delivery_charge or 0)) if delivery_known else "To be confirmed"
        lines.append(f"*Delivery Charge:* {dlv}")
        lines.append(f"*Final Total:* {format_inr(grand_total)}" + ("" if delivery_known else " (excluding delivery)"))
    lines.append("")
    lines.append(f"*Customer Instructions:* {instructions or 'None'}")
    lines.append("")
    if payment_method == "upi":
        lines.append(f"*Payment Status:* UPI payment initiated - {format_inr(grand_total)} (verification pending, awaiting automatic confirmation)")
    else:
        lines.append("*Payment Status:* Not paid yet - verification pending, please share payment details")
    if mode == "Store Pickup" and settings.get("pickupNote"):
        lines.extend(["", f"_{settings['pickupNote']}_"])
    return "\n".join(lines)


def _format_order_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "orderId": row["order_id"],
        "status": row["status"],
        "mode": row["mode"],
        "paymentMethod": row["payment_method"],
        "paymentRef": row.get("payment_ref") or "",
        "customer": json.loads(row["customer_json"] or "{}"),
        "items": json.loads(row["items_json"] or "[]"),
        "subtotal": row["subtotal"],
        "savings": row["savings"],
        "deliveryCharge": row["delivery_charge"],
        "deliveryKnown": bool(row["delivery_known"]),
        "grandTotal": row["grand_total"],
        "stockDeducted": bool(row.get("stock_deducted", 0)),
        "payStatus": row.get("pay_status") or "unpaid",
        "payTxnId": row.get("pay_txn_id") or "",
        "storeId": row.get("store_id") or "",
        "paymentAttemptId": row.get("payment_attempt_id") or "",
        "whatsappDispatched": bool(row.get("whatsapp_dispatched", 0)),
        "prepared": len(json.loads(row.get("prep_json") or "{}") or {}),
        "whatsappUrl": row.get("whatsapp_url") or "",
        "whatsappMessage": row.get("whatsapp_message") or "",
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


_REQUEST_ID = re.compile(r"[A-Za-z0-9-]{16,64}")


def _order_result(row: dict[str, Any], settings: dict[str, Any], repeated: bool) -> dict[str, Any]:
    return {"order": _format_order_row(row), "whatsappConfigured": bool(settings.get("whatsappNumber")), "repeated": repeated}


def _refuse_payment_method(biz: dict[str, Any], payment_method: str) -> None:
    if not biz["payUpi" if payment_method == "upi" else "payLater"]:
        raise ApiError(400, "That way of paying isn't offered right now. Please choose the other one.", {"code": "pay_method"})


def _repeat_order(
    db: _DBSession,
    request_id: str,
    phone: str,
    mode: str,
    qty_by_key: dict[tuple[str, str], int],
    payment_method: str,
    settings: dict[str, Any],
) -> dict[str, Any] | None:
    """The order this checkout attempt already created, if any.

    A phone that lost the reply sends the same request again: it gets its first order back, not a second one. If only the
    payment choice changed (UPI, then "Pay later instead"), that order is updated while it is still new and unpaid.
    """
    row = db.fetchone("SELECT * FROM orders WHERE request_id = ?", (request_id,))
    if not row:
        return None
    items = json.loads(row["items_json"] or "[]")
    same = (
        row["customer_phone"] == phone
        and row["mode"] == mode
        and {(i["productId"], i["variantId"]): int(i["qty"]) for i in items} == qty_by_key
    )
    if not same or row["status"] == "cancelled":
        raise ApiError(409, "This order has changed since it was sent. Please place it again.", {"code": "request_used"})
    if row["payment_method"] != payment_method and row["status"] == "new" and (row.get("pay_status") or "unpaid") == "unpaid":
        _refuse_payment_method(settings.get("business") or business.load(db), payment_method)
        if payment_method != "upi":  # a payment that was started for it no longer holds stock
            from backend import payments

            payments.cancel_order_attempts(db, row)
        customer = json.loads(row["customer_json"] or "{}")
        ref = row["order_id"].replace("-", "") if payment_method == "upi" else None
        msg = _build_whatsapp_message(
            order_id=row["order_id"], mode=mode, customer=customer, items=items, subtotal=row["subtotal"],
            delivery_charge=row["delivery_charge"], delivery_known=bool(row["delivery_known"]), grand_total=row["grand_total"],
            payment_method=payment_method, payment_ref=ref, instructions=customer.get("instructions") or "", settings=settings,
        )
        db.execute(
            "UPDATE orders SET payment_method = ?, payment_ref = ?, whatsapp_message = ?, whatsapp_url = ?, updated_at = ? WHERE order_id = ?",
            (payment_method, ref, msg, build_whatsapp_url(settings.get("whatsappNumber", ""), msg), utc_now_iso(), row["order_id"]),
        )
        row = db.fetchone("SELECT * FROM orders WHERE order_id = ?", (row["order_id"],))
    return _order_result(row, settings, repeated=True)


def find_attempt(db: _DBSession, request_id: Any) -> dict[str, Any]:
    """Did this checkout attempt create an order? For a phone that lost the answer, before it sends anything again.

    The key is random, made on the customer's phone and never shown, so it only opens the order of whoever placed it. Changes nothing.
    """
    if not (isinstance(request_id, str) and _REQUEST_ID.fullmatch(request_id)):
        raise ApiError(400, "Invalid request id.")
    row = db.fetchone("SELECT * FROM orders WHERE request_id = ?", (request_id,))
    return {"found": True, **_order_result(row, get_settings(db), repeated=True)} if row else {"found": False}


def create_order(db: _DBSession, body: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise ApiError(400, "Invalid JSON payload.")
    settings = get_settings(db)
    request_id = body.get("requestId") or None
    if request_id is not None and not (isinstance(request_id, str) and _REQUEST_ID.fullmatch(request_id)):
        raise ApiError(400, "Invalid request id.")

    mode = clean_text(body.get("mode"), 30) or "Home Delivery"
    if mode not in ALLOWED_ORDER_MODES:
        raise ApiError(400, "Order mode must be 'Home Delivery' or 'Store Pickup'.")
    if mode == "Store Pickup" and not settings.get("pickupEnabled", True):
        raise ApiError(400, "Store pickup is currently disabled.", {"code": "pickup"})

    payment = body.get("payment") if isinstance(body.get("payment"), dict) else {}
    payment_method = clean_text(payment.get("method") or body.get("paymentMethod"), 20) or "later"
    if payment_method not in ALLOWED_PAYMENT_METHODS:
        raise ApiError(400, "Payment method must be 'upi' or 'later'.")
    payment_ref = clean_text(payment.get("ref") or body.get("paymentRef"), 40) or None

    raw_cust = body.get("customer") if isinstance(body.get("customer"), dict) else {}
    name = clean_text(raw_cust.get("name"), 120)
    if len(name) < 2 or any(ch.isdigit() for ch in name):
        raise ApiError(400, "Please enter a valid full name (at least 2 letters, no digits).", {"code": "details", "field": "name"})

    phone = normalize_indian_phone(raw_cust.get("phone"))
    if not is_valid_indian_phone(phone):
        raise ApiError(400, "Please enter a valid 10-digit Indian WhatsApp mobile number.", {"code": "details", "field": "phone"})

    pinned_loc = sanitize_location(raw_cust.get("pinnedLocation"))
    if settings.get("requireGpsPin") and mode == "Home Delivery" and not pinned_loc:
        raise ApiError(400, "Exact GPS location pin is required for delivery orders.", {"code": "address", "field": "location"})
    if pinned_loc:
        pinned_loc["directionsUrl"] = build_maps_directions_url(
            settings.get("storeLocation"),
            settings.get("storeAddress", ""),
            pinned_loc["lat"],
            pinned_loc["lng"],
        )

    address = clean_text(raw_cust.get("address"), 300)
    flat = clean_text(raw_cust.get("flat"), 80)
    area = clean_text(raw_cust.get("area"), 120)
    city = clean_text(raw_cust.get("city"), 80)
    state = clean_text(raw_cust.get("state"), 80)
    pin_code = clean_text(raw_cust.get("pin"), 10).replace(" ", "")
    if mode == "Home Delivery":
        if len(address) < 5:
            raise ApiError(400, "Please enter your street / building address.", {"code": "address", "field": "address"})
        if not flat:
            raise ApiError(400, "Please enter your flat or house number.", {"code": "address", "field": "flat"})
        if len(area) < 2:
            raise ApiError(400, "Please enter your area or locality.", {"code": "address", "field": "area"})
        if len(city) < 2:
            raise ApiError(400, "Please enter your city.", {"code": "address", "field": "city"})
        if state not in INDIAN_STATES:
            raise ApiError(400, "Please select a valid Indian state.", {"code": "address", "field": "state"})
        if not is_valid_pin(pin_code):
            raise ApiError(400, "Please enter a valid 6-digit PIN code.", {"code": "address", "field": "pin"})

    instructions = clean_text(body.get("instructions") or raw_cust.get("note"), 500)
    customer_obj = {
        "name": name,
        "phone": phone,
        "mode": mode,
        "address": address,
        "flat": flat,
        "area": area,
        "city": city,
        "state": state,
        "pin": pin_code,
        "instructions": instructions,
        "pinnedLocation": pinned_loc,
    }

    raw_items = body.get("items")
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        raise ApiError(400, "Order must contain at least one item.")
    if len(raw_items) > 100:
        raise ApiError(400, "Order cannot contain more than 100 line items.")

    # Aggregate duplicates and verify every price & stock level against DB.
    qty_by_key: dict[tuple[str, str], int] = {}
    for entry in raw_items:
        if not isinstance(entry, dict):
            raise ApiError(400, "Each order item must be an object.")
        pid = clean_text(entry.get("productId") or entry.get("id"), 120)
        vid = clean_text(entry.get("variantId"), 80)
        qty = clean_int(entry.get("qty"), default=0, min_val=0, max_val=200)
        if not pid or not vid or qty < 1:
            raise ApiError(400, "Each order item requires valid productId, variantId, and qty >= 1.")
        key = (pid, vid)
        qty_by_key[key] = qty_by_key.get(key, 0) + qty

    if request_id:  # before the stock check: the first attempt may have taken the last units
        repeat = _repeat_order(db, request_id, phone, mode, qty_by_key, payment_method, settings)
        if repeat:
            return repeat

    # After that: an order the shop already has is answered as such, even if the shop has paused since.
    biz = settings.get("business") or business.load(db)
    if not biz["acceptingOrders"]:
        raise ApiError(409, biz["pauseMessage"], {"code": "paused"})
    _refuse_payment_method(biz, payment_method)

    computed_items: list[dict[str, Any]] = []
    subtotal = 0.0
    savings = 0.0
    for (pid, vid), qty in qty_by_key.items():
        row = db.fetchone(
            """SELECT p.id AS pid, p.name, p.display_name, p.active,
                      v.id AS vid, v.label, v.mrp, v.price, v.available, v.stock_qty
               FROM products p
               JOIN product_variants v ON v.product_id = p.id
               WHERE p.id = ? AND v.id = ?""",
            (pid, vid),
        )
        item = {"productId": pid, "variantId": vid}
        if not row or not row["active"]:
            what = f"{row['display_name']} ({row['label']})" if row else "One of the products in your order"
            raise ApiError(409, f"{what} is no longer available.", {"code": "unavailable", **item})
        if not row["available"] or row["price"] is None:
            raise ApiError(409, f"{row['display_name']} ({row['label']}) is currently out of stock.", {"code": "stock", "available": 0, **item})
        unit_price = round(float(row["price"]), 2)
        mrp = round(float(row["mrp"]), 2) if row["mrp"] is not None else None
        line_total = round(unit_price * qty, 2)
        mrp_line = round((mrp if mrp and mrp > unit_price else unit_price) * qty, 2)
        subtotal = round(subtotal + line_total, 2)
        savings = round(savings + (mrp_line - line_total), 2)
        computed_items.append(
            {
                "productId": row["pid"],
                "variantId": row["vid"],
                "name": row["name"],
                "displayName": row["display_name"],
                "label": row["label"],
                "qty": qty,
                "unitPrice": unit_price,
                "mrp": mrp,
                "lineTotal": line_total,
            }
        )

    # Store allocation: the whole order goes to the nearest active store that can fill every line in full;
    # sellable stock = on-hand at that store minus units held for pending payments / paid orders.
    store_row = stores.allocate_store(db, computed_items, customer_obj)
    if not store_row:
        for it in computed_items:
            have = stores.total_available(db, it["productId"], it["variantId"])
            if have <= 0:
                raise ApiError(409, f"{it['displayName']} ({it['label']}) is currently out of stock.", {"code": "stock", "available": 0, "productId": it["productId"], "variantId": it["variantId"]})
            if have < it["qty"]:
                raise ApiError(409, f"Only {have} unit(s) available for {it['displayName']} ({it['label']}).", {"code": "stock", "available": have, "productId": it["productId"], "variantId": it["variantId"]})
        raise ApiError(409, "Some items in your order aren't available together at one store right now. Please reduce quantities or edit your order.", {"code": "stock"})
    store_id = store_row["id"]

    if biz["minOrder"] and subtotal < biz["minOrder"]:
        raise ApiError(400, f"The smallest order is \u20b9{biz['minOrder']:g}. Please add a little more.", {"code": "minimum"})

    # Server-side delivery calculation matching frontend rules.
    delivery_charge: float | None
    delivery_known = False
    if mode == "Store Pickup":
        delivery_charge = 0.0
        delivery_known = True
    else:
        free_above = settings.get("freeDeliveryAbove")
        base_charge = settings.get("deliveryCharge")
        if isinstance(free_above, (int, float)) and free_above > 0 and subtotal >= free_above:
            delivery_charge = 0.0
            delivery_known = True
        elif isinstance(base_charge, (int, float)):
            delivery_charge = round(float(base_charge), 2)
            delivery_known = True
        else:
            delivery_charge = None
            delivery_known = False

    grand_total = round(subtotal + (delivery_charge or 0.0), 2)
    order_id = _generate_order_id(db)
    if payment_method == "upi" and not payment_ref:
        payment_ref = order_id.replace("-", "")

    wa_msg = _build_whatsapp_message(
        order_id=order_id,
        mode=mode,
        customer=customer_obj,
        items=computed_items,
        subtotal=subtotal,
        delivery_charge=delivery_charge,
        delivery_known=delivery_known,
        grand_total=grand_total,
        payment_method=payment_method,
        payment_ref=payment_ref,
        instructions=instructions,
        settings=settings,
    )
    wa_url = build_whatsapp_url(settings.get("whatsappNumber", ""), wa_msg)
    now = utc_now_iso()

    inserted = db.execute(
        """INSERT INTO orders (
            id, order_id, status, mode, payment_method, payment_ref, store_id,
            customer_name, customer_phone, customer_json, items_json,
            subtotal, savings, delivery_charge, delivery_known, grand_total,
            stock_deducted, whatsapp_url, whatsapp_message, created_at, updated_at, request_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (request_id) WHERE request_id IS NOT NULL DO NOTHING""",
        (
            order_id,
            order_id,
            "new",
            mode,
            payment_method,
            payment_ref,
            store_id,
            name,
            phone,
            json.dumps(customer_obj, ensure_ascii=False),
            json.dumps(computed_items, ensure_ascii=False),
            subtotal,
            savings,
            delivery_charge,
            1 if delivery_known else 0,
            grand_total,
            0,
            wa_url,
            wa_msg,
            now,
            now,
            request_id,
        ),
    )
    if request_id and inserted.rowcount == 0:  # the same attempt arrived twice at once and the other one won
        repeat = _repeat_order(db, request_id, phone, mode, qty_by_key, payment_method, settings)
        if repeat:
            return repeat
        raise ApiError(409, "This order is already being placed. Please try again.", {"code": "in_progress"})

    row = db.fetchone("SELECT * FROM orders WHERE order_id = ?", (order_id,))
    return _order_result(row, settings, repeated=False)


def list_orders(db: _DBSession, status_filter: str = "", store_id: str | None = None) -> dict[str, Any]:
    sf = clean_text(status_filter, 20).lower()
    where: list[str] = []
    params: list[Any] = []
    if sf and sf in ALLOWED_ORDER_STATUSES:
        where.append("status = ?")
        params.append(sf)
    if store_id:
        where.append("store_id = ?")
        params.append(store_id)
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    rows = db.fetchall(f"SELECT * FROM orders{clause} ORDER BY created_at DESC LIMIT 250", params)
    count_where = " WHERE store_id = ?" if store_id else ""
    counts_rows = db.fetchall(f"SELECT status, COUNT(*) AS cnt FROM orders{count_where} GROUP BY status", ([store_id] if store_id else []))
    counts = {s: 0 for s in ALLOWED_ORDER_STATUSES}
    for cr in counts_rows:
        counts[cr["status"]] = int(cr["cnt"])
    return {"orders": [_format_order_row(r) for r in rows], "counts": counts, "storeScope": store_id or ""}


def update_order_status(db: _DBSession, body: dict[str, Any], admin_id: str | None = None) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise ApiError(400, "Invalid JSON payload.")
    from backend.orders import OrderError, change_status

    order_id = clean_text(body.get("orderId") or body.get("id"), 40)
    next_status = clean_text(body.get("status"), 20).lower()
    if not order_id:
        raise ApiError(400, "orderId is required.")
    if next_status not in ALLOWED_ORDER_STATUSES:
        raise ApiError(400, f"Invalid status. Allowed: {', '.join(ALLOWED_ORDER_STATUSES)}.")
    try:
        change_status(db, order_id, next_status, admin_id, adjust_stock=clean_bool(body.get("adjustStock"), default=True))
    except OrderError as err:
        raise ApiError(err.status, err.message) from err
    updated = db.fetchone("SELECT * FROM orders WHERE order_id = ?", (order_id,))
    return {"order": _format_order_row(updated), **list_orders(db)}


def delete_order(db: _DBSession, order_id: str) -> dict[str, Any]:
    raise ApiError(405, "Orders can't be deleted, so the record is never lost. Set the status to Cancelled instead.")
