#!/usr/bin/env python3
"""
Converts data/Paramparik_Life_Catalogue.xlsx -> data/catalogue.json + data/catalogue.js

Run after editing the Excel file:   python3 scripts/build_catalogue.py
Required columns : Category, Brand, Name, Variant, MRP, Selling Price
Optional columns : Image, Description, Tag   (Tag = Bestseller | Popular | New | Recommended, comma separated)
Photos can also be mapped in data/image_map.json.
Rows without a selling price are kept in the JSON as unavailable and reported below; the shop hides them.
"""
import json, re, sys, pathlib, openpyxl
ROOT = pathlib.Path(__file__).resolve().parent.parent
XLSX = ROOT / "data" / "Paramparik_Life_Catalogue.xlsx"
imgmap = json.loads((ROOT / "data" / "image_map.json").read_text())

def slug(s): return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")
def num(v):
    if v in (None, ""): return None
    try: return float(v) if not float(v).is_integer() else int(float(v))
    except ValueError: return None
def norm_label(v):
    if v is None or str(v).strip() == "": return None
    s = str(v).strip().replace("-", "")
    m = re.match(r"^(\d+(?:\.\d+)?)\s*([A-Za-z]+)$", s)
    if not m: return s
    q, u = m.groups(); ul = u.lower()
    u = {"l": "L", "ml": "ml", "kg": "Kg", "gm": "gm", "g": "g"}.get(ul, u)
    return f"{q} {u}"
def unit_value(label):
    if not label: return 0
    m = re.match(r"^([\d.]+)\s*(\w+)", label)
    if not m: return 0
    q, u = float(m.group(1)), m.group(2).lower()
    return q * {"l": 1000, "ml": 1, "kg": 1000, "gm": 1, "g": 1}.get(u, 1)

ws = openpyxl.load_workbook(XLSX, data_only=True).active
rows = list(ws.iter_rows(values_only=True))
hi = next(i for i, r in enumerate(rows) if r and r[0] and str(r[0]).strip().lower() == "category")
head = [str(c).strip().lower() if c else "" for c in rows[hi]]
col = lambda n: head.index(n) if n in head else None
C = {k: col(k) for k in ["category", "brand", "name", "variant", "mrp", "selling price", "image", "description", "tag"]}
get = lambda r, k: (r[C[k]] if C[k] is not None and C[k] < len(r) else None)

products, order, cats, warnings = {}, [], [], []
for r in rows[hi + 1:]:
    if not r or not get(r, "name"): continue
    name = str(get(r, "name")).strip(); pid = slug(name)
    cat = str(get(r, "category")).strip()
    if cat not in cats: cats.append(cat)
    p = products.get(pid)
    if not p:
        brand = str(get(r, "brand") or "Paramparik Life").strip()
        disp = re.sub(r"^" + re.escape(brand) + r"\s+", "", name, flags=re.I)
        tags = [t.strip().lower() for t in str(get(r, "tag") or "").split(",") if t.strip()]
        p = products[pid] = dict(id=pid, name=name, displayName=disp, brand=brand, category=cat,
            image=(str(get(r, "image")).strip() if get(r, "image") else imgmap.get(pid)),
            description=(str(get(r, "description")).strip() if get(r, "description") else ""),
            tags=tags, variants=[])
        order.append(pid)
    label = norm_label(get(r, "variant")); mrp, price = num(get(r, "mrp")), num(get(r, "selling price"))
    if mrp is None and price is None:
        warnings.append(f"skipped (no prices): {name} {label or ''}"); continue
    avail = price is not None
    if not avail: warnings.append(f"unavailable (no selling price): {name} {label or ''} - MRP {mrp}")
    if avail and mrp is not None and price > mrp:
        warnings.append(f"price above MRP: {name} {label}");
    p["variants"].append(dict(id=slug(label or "standard"), label=label or "Standard pack", mrp=mrp, price=price,
        available=avail, _u=unit_value(label)))

out = []
for pid in order:
    p = products[pid]
    p["variants"].sort(key=lambda v: v["_u"])
    for v in p["variants"]: v.pop("_u")
    if not any(v["available"] for v in p["variants"]): warnings.append(f"product hidden (nothing purchasable): {p['name']}"); continue
    out.append(p)
cats = [c for c in cats if any(p["category"] == c for p in out)]
data = dict(categories=[dict(id=slug(c), name=c, count=sum(p["category"] == c for p in out)) for c in cats],
            products=out)
for p in out: p["categoryId"] = slug(p["category"])
(ROOT / "data" / "catalogue.json").write_text(json.dumps(data, indent=1, ensure_ascii=False))
(ROOT / "data" / "catalogue.js").write_text("window.PL_CATALOGUE = " + json.dumps(data, ensure_ascii=False) + ";\n")
print(f"{len(out)} products, {len(cats)} categories, {sum(len(p['variants']) for p in out)} variants")
for w in warnings: print("  !", w)
