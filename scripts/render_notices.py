#!/usr/bin/env python3
"""Renders the artwork of the two notice screens (assets/notice/*.webp), in the same light and camera as scripts/render_parcel.py.

    order not placed    a sage parcel with a hinged lid, and a coral warning sign
    no connection       a floating parcel with a blue ribbon, a small leaf character (calm and startled) and a cloud

Only needed to change the artwork itself. The printed percentages are where each layer sits on the square stage (js/notice.js).

    pip install numpy pillow && python3 scripts/render_notices.py [quick]
"""
import json

import numpy as np
from PIL import Image

from render_parcel import (BACK, CAM, CENTRE, FRESH, GREEN, IVORY, KEY, LEAF, LOGO, LOGO_A, QUICK, RIGHT, ROOT, SIZE, SPAN, SS, UP, capsule, ellipsoid, extrude, flat,  # noqa: F401
                           leaf2, length, rbox, render, rot, smax, smin)

OUT = ROOT / "assets" / "notice"
SAGE, SAGE_IN, CORAL, BLUE = [np.array(c) for c in ([0.30, 0.42, 0.24], [0.16, 0.25, 0.13], [0.74, 0.105, 0.065], [0.115, 0.27, 0.40])]

def label(p, n, base, half, z, w, lw, lh, y0=0.0):
    """An ivory paper label with the real logo on the front of a parcel."""
    front = (n[:, 2] > 0.85) & (p[:, 2] > z - 0.05); x, y = p[:, 0], p[:, 1] - y0
    q = np.maximum(np.abs(np.stack([x, y], -1)) - np.array([lw - 0.07, lh - 0.07]), 0); paper = front & (np.sqrt((q * q).sum(-1)) < 0.07)
    out = base.copy(); out[paper] = IVORY; h = w * LOGO.height / LOGO.width; u, v = (x + w / 2) / w, (h / 2 - y) / h
    on = paper & (u > 0) & (u < 1) & (v > 0) & (v < 1); H, W = LOGO_A.shape[:2]; k = max(1, int(W / (w / SPAN * SIZE * SS) + 0.5)); px = np.zeros((on.sum(), 4))
    for i in range(k):
        for j in range(k): px += LOGO_A[np.clip((v[on] * H + i - k // 2).astype(int), 0, H - 1), np.clip((u[on] * W + j - k // 2).astype(int), 0, W - 1)] / (k * k)
    out[on] = out[on] * (1 - px[:, 3:]) + (np.clip(px[:, :3], 0, 1) ** 2.2) * 0.92 * px[:, 3:]; return out, paper

# ---------------------------------------------------------------- order not placed
B, WALL, DOWN = (0.98, 0.56, 0.80), 0.07, np.array([0, -0.42, 0])
def box(p):
    p = p - DOWN; outer = rbox(p, B, 0.10); inner = rbox(p - np.array([0, WALL * 1.6, 0]), (B[0] - WALL, B[1] + 0.02, B[2] - WALL), 0.05)
    return smax(smax(outer, -inner, 0.03), p[..., 1] - (B[1] - 0.03), 0.03)
def box_colour(p, n):
    p = p - DOWN; base = np.tile(SAGE, (len(p), 1)); inside = (np.abs(p[:, 0]) < B[0] - WALL * 0.8) & (np.abs(p[:, 2]) < B[2] - WALL * 0.8); base[inside] = SAGE_IN
    base, paper = label(p, n, base, B, B[2], 0.92, 0.60, 0.29); return base, 0.10, 0.5, np.where(paper, 0.30, 0.04)[:, None]
LID_Y = B[1] + 0.05
def lid(p):
    q = p - DOWN - np.array([0, LID_Y, 0]); shell = rbox(q, (B[0] + 0.06, 0.13, B[2] + 0.06), 0.09)
    hollow = rbox(q + np.array([0, 0.09, 0]), (B[0] + 0.005, 0.13, B[2] + 0.005), 0.04); s = smax(shell, -hollow, 0.02)
    band = rbox(q - np.array([0, 0.005, 0]), (0.115, 0.148, B[2] + 0.075), 0.05); return smin(s, smax(band, -hollow, 0.02), 0.012)
def lid_colour(p, n):
    q = p - DOWN - np.array([0, LID_Y, 0]); base = np.tile(IVORY, (len(p), 1)); band = np.abs(q[:, 0]) < 0.112; base[band] = CORAL * 0.95; return base, 0.16, 0.5, np.where(band, 0.05, 0.22)[:, None]
box_front = lambda p, n: ((p - DOWN)[:, 2] > B[2] - WALL * 1.02) | ((p - DOWN)[:, 0] < -B[0] + WALL * 1.02)

WARN = CAM @ rot("y", 14) @ rot("x", 6); WARN_AT = np.array([0.0, 1.52, 0.0])
def triangle(x, y, top, foot, half):
    """Distance to an upright triangle (x is already mirrored)."""
    ex, ey = half, foot - top; t = np.clip((x * ex + (y - top) * ey) / (ex * ex + ey * ey), 0, 1); slope = np.hypot(x - t * ex, y - top - t * ey)
    level = np.hypot(x - np.clip(x, 0, half), y - foot); inside = (y > foot) & (x * -ey + (y - top) * ex < 0); d = np.minimum(slope, level); return np.where(inside, -d, d)
def warn_parts(p):
    q = (p - WARN_AT) @ WARN; x, y, z = np.abs(q[..., 0]), q[..., 1], q[..., 2]; d2 = triangle(x, y, 0.40, -0.33, 0.46) - 0.22   # a soft, rounded sign
    sign = extrude(d2, z + 0.10 * (q[..., 0] ** 2 + y * y) * 0.5, 0.17, 0.165) * 0.9; f = q - np.array([0, 0, 0.155])
    t = np.clip((f[..., 1] + 0.10) / 0.36, 0, 1); bar = length(np.stack([f[..., 0], f[..., 1] + 0.10 - t * 0.36, f[..., 2]], -1)) - (0.052 + 0.022 * t)
    return sign, np.minimum(bar, length(f - np.array([0, -0.30, 0])) - 0.076)
def warn_colour(p, n): s, m = warn_parts(p); on = m < s; base = np.tile(CORAL * np.array([1.0, 1.25, 1.2]), (len(p), 1)); base[on] = IVORY; return base, np.where(on, 0.3, 0.75), 0.8, np.where(on, 0.35, 0.10)[:, None]

# ---------------------------------------------------------------- no connection
P = rot("y", 24) @ rot("z", 7) @ rot("x", 7); P_AT, PB = RIGHT * 0.34 + np.array([0, 0.62, 0]), (0.74, 0.60, 0.62)
def parcel_parts(p):
    q = (p - P_AT) @ P; a, b, c = PB; body = rbox(q, PB, 0.15); rib = 0.13
    ribbon = np.minimum(np.maximum(rbox(q, (a + 0.022, b + 0.022, c + 0.022), 0.16), np.abs(q[..., 0]) - rib), np.maximum(rbox(q, (a + 0.022, b + 0.022, c + 0.022), 0.16), np.abs(q[..., 2]) - rib))
    t = q - np.array([0, b + 0.05, 0]); bow = length(t * np.array([1, 1.2, 1]) - np.array([0, 0.05, 0])) - 0.095
    for s in (-1, 1):
        w = (t - np.array([s * 0.24, 0.15, 0.02])) @ rot("z", s * -58) @ rot("y", s * 18); bow = smin(bow, extrude(leaf2(w[..., 0], w[..., 1], 0.30, 0.155), w[..., 2] + 0.5 * w[..., 0] ** 2, 0.05, 0.045) * 0.8, 0.05)
    return body, ribbon, bow, q
parcel = lambda p: np.minimum(np.minimum(*parcel_parts(p)[:2]), parcel_parts(p)[2])
def parcel_colour(p, n):
    body, rib, bow, q = parcel_parts(p); base = np.tile(IVORY, (len(p), 1)); r = (rib < body) & (rib < bow); w = (bow < body) & (bow < rib); base[r] = BLUE; base[w] = LEAF * 0.8
    return base, np.where(r | w, 0.4, 0.12), 0.55, np.where(r | w, 0.04, 0.26)[:, None]

L_AT = RIGHT * -1.42 + np.array([0, -0.20, 0]) + BACK * 0.3; LM = CAM @ rot("z", 9) @ rot("y", 16)
def leaf_parts(p, oh):
    q = (p - L_AT) @ LM; x, y, z = q[..., 0], q[..., 1], q[..., 2]; x = x + 0.05 * np.sin(y * 2.1); z = z + 0.10 * y * y
    body = extrude(leaf2(x, y, 0.70, 0.40), z, 0.18, 0.17) * 0.85; vein = np.maximum(np.abs(x) - 0.011, np.maximum(0.18 - y, y - 0.58)); body = smax(body, -np.maximum(vein, 0.145 - z), 0.03)
    stem = np.minimum(capsule(q, (-0.04, 0.65, -0.06), (-0.09, 0.80, -0.09), 0.032), capsule(q, (-0.09, 0.80, -0.09), (-0.19, 0.87, -0.09), 0.032))
    if oh: arms = np.minimum(capsule(q, (-0.31, -0.12, 0.05), (-0.45, 0.14, 0.12), 0.05), capsule(q, (0.31, -0.12, 0.05), (0.47, 0.15, 0.12), 0.05))
    else: arms = np.minimum(capsule(q, (-0.31, -0.12, 0.04), (-0.44, -0.30, 0.10), 0.05), capsule(q, (0.31, -0.12, 0.05), (0.52, 0.02, 0.12), 0.05))
    feet = np.minimum(capsule(q, (-0.10, -0.60, 0.02), (-0.13, -0.74, 0.07), 0.052), capsule(q, (0.10, -0.60, 0.02), (0.13, -0.74, 0.07), 0.052))
    f = q - np.array([0.02, 0.0, 0]); zf = 0.178; up = 0.03 if oh else 0.0; er = (0.050, 0.066, 0.036) if oh else (0.043, 0.058, 0.034)
    eyes = np.minimum(ellipsoid(f - np.array([-0.118, 0.02 + up, zf]), er), ellipsoid(f - np.array([0.118, 0.02 + up, zf]), er)); g = 0.02 if oh else 0.012
    glint = np.minimum(length(f - np.array([-0.118 + g, 0.045 + up, zf + 0.031])) - 0.0145, length(f - np.array([0.118 + g, 0.045 + up, zf + 0.031])) - 0.0145)
    if oh: mouth = ellipsoid(f - np.array([0, -0.115, zf]), (0.036, 0.046, 0.03)); brow = np.minimum(capsule(f, (-0.185, 0.135, zf + 0.002), (-0.085, 0.176, zf + 0.012), 0.014), capsule(f, (0.185, 0.135, zf + 0.002), (0.085, 0.176, zf + 0.012), 0.014)); face = np.minimum(np.minimum(eyes, mouth), brow)
    else:
        a = np.clip(np.arctan2(-(f[..., 1] + 0.08), f[..., 0]), 0.62, np.pi - 0.62); r = 0.062
        face = np.minimum(eyes, length(f - np.stack([r * np.cos(a), -0.08 - r * np.sin(a), np.full_like(a, zf + 0.012)], -1)) - 0.0125)
    return smin(smin(smin(body, stem, 0.05), arms, 0.06), feet, 0.05), face, glint, f
leaf = lambda oh: lambda p: np.minimum(np.minimum(*leaf_parts(p, oh)[:2]), leaf_parts(p, oh)[2])
def leaf_colour(oh):
    def colour(p, n):
        body, dark, glint, f = leaf_parts(p, oh); up = np.clip((f[:, 1] + 0.7) / 1.4, 0, 1)[:, None]; base = LEAF * 0.85 * (1 - up) + FRESH * up
        for s in (-1, 1): c = np.exp(-(((f[:, 0] - s * 0.20) / 0.056) ** 2 + ((f[:, 1] + 0.07) / 0.038) ** 2))[:, None] * (n @ LM[:, 2] > 0.3)[:, None] * 0.6; base = base * (1 - c) + np.array([0.80, 0.34, 0.20]) * c
        m = (dark < body) & (dark < glint); base[m] = np.array([0.012, 0.035, 0.018]); base[(glint < body) & (glint < dark)] = 1.0; return base, np.where(m, 0.8, 0.24), 0.55, 0.0
    return colour

C_AT = RIGHT * -1.35 + np.array([0, -1.22, 0])
def cloud(p):
    q = (p - C_AT) @ CAM; d = ellipsoid(q - np.array([0, -0.06, 0]), (0.66, 0.24, 0.36))
    for c, r in (((-0.36, 0.02, 0.06), 0.27), ((0.34, 0.05, 0.04), 0.31), ((0.0, 0.10, -0.10), 0.30), ((0.66, -0.07, 0.03), 0.19), ((-0.66, -0.07, 0.04), 0.18)): d = smin(d, length(q - np.array(c)) - r, 0.05)
    return smax(d, -(q[..., 1] + 0.25), 0.10)

LAYERS = {
    "denied-box": (box, box_colour, None), "denied-front": (box, box_colour, box_front), "denied-lid": (lid, lid_colour, None),
    "denied-warn": (lambda p: np.minimum(*warn_parts(p)), warn_colour, None), "offline-parcel": (parcel, parcel_colour, None),
    "offline-calm": (leaf(False), leaf_colour(False), None), "offline-oh": (leaf(True), leaf_colour(True), None), "offline-cloud": (cloud, flat(np.array([0.66, 0.82, 0.92]), 0.05, 0.4, 0.38), None),
}
if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (sdf, colour, keep) in LAYERS.items():
        im = render(sdf, colour, keep); x0, y0, x1, y1 = im.getbbox(); x0, y0, x1, y1 = max(0, x0 - 1), max(0, y0 - 1), min(SIZE, x1 + 1), min(SIZE, y1 + 1); im = im.crop((x0, y0, x1, y1))
        at = {k: round(100 * v / SIZE, 2) for k, v in (("left", x0), ("top", y0), ("width", x1 - x0), ("height", y1 - y0))}
        f = OUT / f"{name}.webp"; im.save(f, quality=86, alpha_quality=92, method=6); print(name, im.size, f"{f.stat().st_size / 1024:.1f} KB", json.dumps(at), flush=True)
