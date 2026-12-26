"""A4 order sheet PDF built from real order data (fpdf2, pure Python — runs on Vercel).

Green / white / subtle gold branding, Inter font (supports ₹), item table that repeats its
header on every page, totals, payment & order status, preparation checklist, page footer.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fpdf import FPDF

from backend.validation import format_inr

ROOT = Path(__file__).resolve().parent.parent
FONTS = Path(__file__).resolve().parent / "fonts"
LOGO = ROOT / "assets" / "brand" / "logo.png"

GREEN = (22, 138, 56)
DEEP = (7, 91, 43)
SOFT = (241, 248, 241)
GOLD = (184, 146, 61)
GOLD_SOFT = (251, 247, 234)
INK = (32, 40, 32)
MUTED = (115, 123, 115)
LINE = (226, 234, 224)


class _Sheet(FPDF):
    footer_text = ""

    def footer(self) -> None:
        self.set_y(-14)
        self.set_draw_color(*LINE)
        self.line(15, self.get_y() - 2, 195, self.get_y() - 2)
        self.set_font("Inter", "", 8)
        self.set_text_color(*MUTED)
        self.cell(120, 5, self.footer_text, align="L")
        self.cell(60, 5, f"Page {self.page_no()} of {{nb}}", align="R")


def _money(v: Any) -> str:
    try:
        return format_inr(round(float(v or 0), 2))
    except (TypeError, ValueError):
        return "—"


def order_pdf(d: dict[str, Any], settings: dict[str, Any]) -> bytes:
    o = d["order"]
    c = o.get("customer") or {}
    pay = o["payment"]
    pdf = _Sheet(format="A4", unit="mm")
    pdf.add_font("Inter", "", str(FONTS / "Inter-Regular.ttf"))
    pdf.add_font("Inter", "B", str(FONTS / "Inter-Bold.ttf"))
    pdf.add_font("Inter", "I", str(FONTS / "Inter-SemiBold.ttf"))   # semibold used as the "I" style slot
    pdf.set_margins(15, 15, 15)
    pdf.set_auto_page_break(True, margin=20)
    contact = " · ".join(x for x in [settings.get("contactPhone"), settings.get("contactEmail")] if x)
    pdf.footer_text = f"Paramparik Life · Order #{o['orderId']}" + (f" · {contact}" if contact else "")
    pdf.set_title(f"Paramparik Life Order {o['orderId']}")
    pdf.set_author("Paramparik Life")
    pdf.add_page()

    # ---- header band
    pdf.set_fill_color(*SOFT)
    pdf.rect(0, 0, 210, 38, "F")
    pdf.set_fill_color(*GOLD)
    pdf.rect(0, 38, 210, 0.8, "F")
    if LOGO.exists():
        try:
            pdf.image(str(LOGO), x=15, y=8, h=20)
        except Exception:  # a broken logo must never stop the sheet
            pass
    pdf.set_xy(110, 9)
    pdf.set_font("Inter", "B", 18)
    pdf.set_text_color(*DEEP)
    pdf.cell(85, 9, "ORDER SHEET", align="R", new_x="LMARGIN", new_y="NEXT")
    pdf.set_x(110)
    pdf.set_font("Inter", "I", 10.5)
    pdf.set_text_color(*INK)
    pdf.cell(85, 6, f"#{o['orderId']}", align="R", new_x="LMARGIN", new_y="NEXT")
    pdf.set_x(110)
    pdf.set_font("Inter", "", 9)
    pdf.set_text_color(*MUTED)
    pdf.cell(85, 5, o.get("createdAtIST") or "", align="R")

    # ---- status strip
    pdf.set_y(44)
    chips = [("Order", o["statusLabel"]), ("Payment", pay["statusLabel"]), ("Mode", o["mode"]),
             ("Prepared", f"{d['prep']['prepared']}/{d['prep']['total']}")]
    w = 180 / len(chips)
    for label, val in chips:
        x = pdf.get_x()
        pdf.set_fill_color(255, 255, 255)
        pdf.set_draw_color(*LINE)
        pdf.rect(x, 44, w - 3, 13, "DF")
        pdf.set_xy(x + 3, 45.5)
        pdf.set_font("Inter", "", 7.5)
        pdf.set_text_color(*MUTED)
        pdf.cell(w - 9, 4, label.upper())
        pdf.set_xy(x + 3, 50)
        pdf.set_font("Inter", "B", 10)
        pdf.set_text_color(*DEEP)
        pdf.cell(w - 9, 5, str(val)[:30])
        pdf.set_xy(x + w, 44)
    pdf.set_y(62)

    # ---- customer + delivery boxes
    def box(x: float, title: str, lines: list[str]) -> float:
        pdf.set_xy(x, 62)
        pdf.set_font("Inter", "B", 8)
        pdf.set_text_color(*GREEN)
        pdf.cell(86, 5, title.upper(), new_x="LEFT", new_y="NEXT")
        pdf.set_font("Inter", "", 9.5)
        pdf.set_text_color(*INK)
        for ln in lines:
            pdf.set_x(x)
            pdf.multi_cell(86, 5, ln, new_x="LEFT", new_y="NEXT")
        return pdf.get_y()

    cust_lines = [c.get("name") or "—"]
    if c.get("phone"):
        cust_lines.append(f"Phone / WhatsApp: +91 {c['phone']}")
    if o["mode"] == "Home Delivery":
        addr = ", ".join(x for x in [c.get("flat"), c.get("address")] if x)
        area = ", ".join(x for x in [c.get("area"), c.get("city")] if x)
        st = " – ".join(x for x in [c.get("state"), c.get("pin")] if x)
        dl = [x for x in [addr, area, st] if x] or ["—"]
    else:
        dl = ["Store pickup"] + ([settings["storeAddress"]] if settings.get("storeAddress") else [])
    y1 = box(15, "Customer", cust_lines)
    y2 = box(109, "Delivery address", dl)
    pdf.set_y(max(y1, y2) + 5)

    # ---- items table
    cols = [("#", 8, "L"), ("Product", 74, "L"), ("Size", 26, "L"), ("Qty", 14, "R"), ("Unit price", 28, "R"), ("Total", 30, "R")]

    def table_head() -> None:
        pdf.set_fill_color(*GREEN)
        pdf.set_text_color(255, 255, 255)
        pdf.set_font("Inter", "B", 8.5)
        for name, cw, al in cols:
            pdf.cell(cw, 8, name, fill=True, align=al)
        pdf.ln(8)

    table_head()
    pdf.set_font("Inter", "", 9)
    for i, it in enumerate(o["items"], 1):
        name = str(it.get("displayName") or it.get("name") or "")
        sku = f"{it.get('productId', '')} / {it.get('variantId', '')}"
        lines_needed = max(1, len(pdf.multi_cell(74, 4.6, name, dry_run=True, output="LINES")))
        h = 4.6 * lines_needed + 5.5
        if pdf.get_y() + h > pdf.h - 24:
            pdf.add_page()
            table_head()
            pdf.set_font("Inter", "", 9)
        y = pdf.get_y()
        if i % 2 == 0:
            pdf.set_fill_color(250, 252, 248)
            pdf.rect(15, y, 180, h, "F")
        pdf.set_text_color(*MUTED)
        pdf.set_xy(15, y + 1.5)
        pdf.cell(8, 4.6, str(i))
        pdf.set_text_color(*INK)
        pdf.set_xy(23, y + 1.5)
        pdf.set_font("Inter", "I", 9)
        pdf.multi_cell(74, 4.6, name)
        pdf.set_xy(23, y + 1.5 + 4.6 * lines_needed)
        pdf.set_font("Inter", "", 7)
        pdf.set_text_color(*MUTED)
        pdf.cell(74, 3.5, sku[:70])
        pdf.set_font("Inter", "", 9)
        pdf.set_text_color(*INK)
        x = 97
        for txt, cw, al in [(str(it.get("label") or ""), 26, "L"), (str(it.get("qty")), 14, "R"),
                            (_money(it.get("unitPrice")), 28, "R"), (_money(it.get("lineTotal")), 30, "R")]:
            pdf.set_xy(x, y + 1.5)
            pdf.cell(cw, 4.6, txt, align=al)
            x += cw
        pdf.set_draw_color(*LINE)
        pdf.line(15, y + h, 195, y + h)
        pdf.set_y(y + h)

    # ---- totals
    if pdf.get_y() + 42 > pdf.h - 24:
        pdf.add_page()
    pdf.ln(4)

    def trow(label: str, val: str, bold: bool = False) -> None:
        pdf.set_x(115)
        pdf.set_font("Inter", "B" if bold else "", 10 if bold else 9.5)
        pdf.set_text_color(*(DEEP if bold else INK))
        pdf.cell(45, 6.5, label)
        pdf.cell(35, 6.5, val, align="R", new_x="LMARGIN", new_y="NEXT")

    trow("Subtotal", _money(o["subtotal"]))
    if o.get("savings"):
        trow("You saved on MRP", "− " + _money(o["savings"]))
    trow("Discount", _money(o.get("discount") or 0))
    if o["mode"] == "Store Pickup":
        trow("Delivery", "Store pickup")
    elif o["deliveryKnown"]:
        trow("Delivery", "Free" if not o["deliveryCharge"] else _money(o["deliveryCharge"]))
    else:
        trow("Delivery", "To be confirmed")
    y = pdf.get_y() + 1.5
    pdf.set_fill_color(*GOLD_SOFT)
    pdf.set_draw_color(*GOLD)
    pdf.rect(113, y, 82, 10, "DF")
    pdf.set_y(y + 1.8)
    trow("Final amount" + ("" if o["deliveryKnown"] else " (excl. delivery)"), _money(o["grandTotal"]), bold=True)
    pdf.ln(4)

    # ---- payment & order info
    def heading(t: str, need: float) -> None:
        if pdf.get_y() + need > pdf.h - 24:
            pdf.add_page()
        pdf.ln(2)
        pdf.set_font("Inter", "B", 8.5)
        pdf.set_text_color(*GREEN)
        pdf.cell(180, 6, t.upper(), new_x="LMARGIN", new_y="NEXT")
        pdf.set_draw_color(*LINE)
        pdf.line(15, pdf.get_y(), 195, pdf.get_y())
        pdf.ln(1.5)

    def kv(k: str, v: str) -> None:
        pdf.set_font("Inter", "", 9)
        pdf.set_text_color(*MUTED)
        pdf.cell(45, 5.5, k)
        pdf.set_text_color(*INK)
        pdf.multi_cell(135, 5.5, v or "—", new_x="LMARGIN", new_y="NEXT")

    heading("Payment", 40)
    method = pay["viaLabel"] or ("UPI (chosen at checkout)" if o["checkout"]["method"] == "upi" else "Pay later (chosen at checkout)")
    kv("Payment method", method)
    kv("Payment status", pay["statusLabel"] + ("" if pay["status"] == "paid" else " — not verified"))
    if pay["status"] in ("paid", "refunded"):
        kv("Transaction ID", pay["txnId"] or "— (cash)")
        kv("Amount received", _money(pay["amount"]))
        kv("Paid at", pay["atIST"])
    if pay.get("note"):
        kv("Payment note", pay["note"])

    heading("Order", 22)
    kv("Order status", o["statusLabel"])
    kv("Order mode", o["mode"])
    if c.get("instructions"):
        kv("Customer notes", c["instructions"])

    # ---- preparation checklist
    heading("Preparation checklist", 20)
    for it in o["items"]:
        if pdf.get_y() + 7 > pdf.h - 24:
            pdf.add_page()
        y = pdf.get_y()
        pdf.set_draw_color(*GREEN)
        pdf.rect(16, y + 1.2, 4, 4)
        if it.get("prepared"):
            pdf.set_draw_color(*GREEN)
            pdf.set_line_width(0.6)
            pdf.line(16.8, y + 3.3, 17.8, y + 4.5)
            pdf.line(17.8, y + 4.5, 19.4, y + 1.9)
            pdf.set_line_width(0.2)
        pdf.set_xy(23, y)
        pdf.set_font("Inter", "", 9.5)
        pdf.set_text_color(*INK)
        pdf.cell(130, 6.5, f"{it.get('displayName') or it.get('name')} — {it.get('label')}")
        pdf.set_font("Inter", "B", 9.5)
        pdf.cell(42, 6.5, f"× {it.get('qty')}", align="R", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)
    pdf.set_font("Inter", "", 8.5)
    pdf.set_text_color(*MUTED)
    pdf.multi_cell(180, 4.6, f"{d['prep']['prepared']} of {d['prep']['total']} items prepared · {d['prep']['units']} units in total. "
                   "Packed by: ____________________   Checked by: ____________________")

    out = pdf.output()
    return bytes(out)
