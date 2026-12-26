#!/usr/bin/env python3
"""Renders the order-confirmation artwork (assets/order/*.webp): a parcel, its lid, a tick, a small leaf character and loose leaves.

Only needed to change the artwork itself. Everything is modelled as smooth 3D shapes (signed distance fields), lit by one warm window
light plus soft sky light, and saved as separate see-through layers so css/order-done.css can move them with transforms alone.
All layers share one camera; the printed percentages are where each one sits on the square stage.

    pip install numpy pillow && python3 scripts/render_parcel.py [quick]
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "order"
QUICK = "quick" in sys.argv
SIZE, SS = (300, 1) if QUICK else (720, 3)
SPAN = 4.7                       # world units across the stage
CENTRE = np.array([0.0, 0.55, 0.0])

norm = lambda v: v / np.linalg.norm(v, axis=-1, keepdims=True)
def rot(axis, deg):
    a = np.radians(deg); c, s = np.cos(a), np.sin(a)
    return {"x": np.array([[1, 0, 0], [0, c, -s], [0, s, c]]), "y": np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]), "z": np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])}[axis]
CAM = rot("y", -27) @ rot("x", -21)      # looking slightly down at the front and the left side
RIGHT, UP, BACK = CAM[:, 0], CAM[:, 1], CAM[:, 2]
KEY = norm(RIGHT * -0.62 + UP * 0.92 + BACK * 1.05)

# ---------------------------------------------------------------- shapes
length = lambda v: np.sqrt((v * v).sum(-1))
def rbox(p, half, r):
    q = np.abs(p) - (np.array(half) - r)
    return length(np.maximum(q, 0)) + np.minimum(q.max(-1), 0) - r
def smax(a, b, k): h = np.clip(0.5 - 0.5 * (b - a) / k, 0, 1); return b * (1 - h) + a * h + k * h * (1 - h)
def smin(a, b, k): return -smax(-a, -b, k)
def capsule(p, a, b, r):
    a, b = np.array(a, float), np.array(b, float); pa, ba = p - a, b - a
    h = np.clip((pa @ ba) / (ba @ ba), 0, 1); return length(pa - h[..., None] * ba) - r
def ellipsoid(p, r):
    r = np.array(r); k0 = length(p / r); k1 = length(p / (r * r)); return k0 * (k0 - 1) / np.maximum(k1, 1e-6)
def leaf2(x, y, L, W):
    """A pointed leaf outline: where two circles overlap. L = half length, W = half width."""
    d = (L * L - W * W) / (2 * W); R = d + W
    ax, ay = np.abs(x), np.abs(y); inside = np.sqrt((ax + d) ** 2 + ay ** 2) - R
    tip = np.sqrt(ax ** 2 + (ay - L) ** 2)
    return np.where((ay - L) * d > ax * L, tip, inside)
def extrude(d2, z, h, r):
    qx, qy = d2 + r, np.abs(z) - h + r
    return np.minimum(np.maximum(qx, qy), 0) + np.sqrt(np.maximum(qx, 0) ** 2 + np.maximum(qy, 0) ** 2) - r

IVORY, GREEN, DEEP, LEAF, FRESH = [np.array(c) for c in ([1.0, 0.91, 0.70], [0.014, 0.185, 0.038], [0.012, 0.13, 0.045], [0.12, 0.47, 0.10], [0.30, 0.62, 0.14])]
B = (1.08, 0.72, 0.84)      # parcel half size
WALL = 0.075

def open_box(p):
    outer = rbox(p, B, 0.075)
    inner = rbox(p - np.array([0, WALL * 1.6, 0]), (B[0] - WALL, B[1] + 0.02, B[2] - WALL), 0.05)
    cut = -p[..., 1] * 0 + (p[..., 1] - (B[1] - 0.03))          # flat rim
    return smax(smax(outer, -inner, 0.03), cut, 0.03)
LID_Y = B[1] + 0.085
def lid(p):
    q = p - np.array([0, LID_Y, 0]); shell = rbox(q, (B[0] + 0.075, 0.2, B[2] + 0.075), 0.085)
    hollow = rbox(q + np.array([0, 0.12, 0]), (B[0] + 0.01, 0.2, B[2] + 0.01), 0.04)
    groove = np.abs(np.abs(q[..., 0]) - 0.2) - 0.012                                   # two pressed lines, as on a folded card lid
    return smax(smax(shell, -hollow, 0.02), -np.maximum(groove, 0.186 - q[..., 1]), 0.012)

TICK = CAM @ rot("y", 16) @ rot("x", 8)
def tick(p):
    q = (p - np.array([-0.05, 1.66, 0.0])) @ TICK
    return smin(capsule(q, (-0.46, 0.02, 0), (-0.12, -0.34, 0), 0.155), capsule(q, (-0.12, -0.34, 0), (0.56, 0.44, 0), 0.155), 0.05)

BUDDY_AT = np.array([0.0, 0.98, 0.0]) + RIGHT * 1.36 - BACK * 1.5; BUDDY = CAM @ rot("z", -14) @ rot("y", -10)
def buddy_parts(p):
    q = (p - BUDDY_AT) @ BUDDY; x, y, z = q[..., 0], q[..., 1], q[..., 2]
    x = x - 0.05 * np.sin(y * 2.1); z = z + 0.10 * y * y
    body = extrude(leaf2(x, y, 0.86, 0.47), z, 0.20, 0.19) * 0.85
    vein = np.maximum(np.abs(x) - 0.012, np.maximum(0.18 - y, y - 0.72))               # a pressed centre line on the forehead
    body = smax(body, -np.maximum(vein, 0.16 - z), 0.03)
    stem = np.minimum(capsule(q, (0.045, 0.80, -0.07), (0.10, 0.98, -0.10), 0.036), capsule(q, (0.10, 0.98, -0.10), (0.21, 1.06, -0.10), 0.036))
    arm = capsule(q, (-0.38, -0.12, 0.02), (-0.60, 0.10, 0.10), 0.055)
    f = q - np.array([0, 0.02, 0]); zf = 0.205
    eyes = np.minimum(ellipsoid(f - np.array([-0.135, 0.02, zf]), (0.05, 0.068, 0.04)), ellipsoid(f - np.array([0.135, 0.02, zf]), (0.05, 0.068, 0.04)))
    glint = np.minimum(length(f - np.array([-0.148, 0.045, zf + 0.034])) - 0.016, length(f - np.array([0.122, 0.045, zf + 0.034])) - 0.016)
    a = np.clip(np.arctan2(-(f[..., 1] + 0.085), f[..., 0]), 0.62, np.pi - 0.62)
    smile = length(f - np.stack([0.075 * np.cos(a), -0.085 - 0.075 * np.sin(a), np.full_like(a, zf + 0.013)], -1)) - 0.0145
    return smin(smin(body, stem, 0.05), arm, 0.07), np.minimum(eyes, smile), glint, f

def loose(seed):
    M = CAM @ rot("z", (28, -38)[seed]) @ rot("x", (38, -32)[seed]) @ rot("y", (22, -34)[seed])
    def sdf(p):
        q = (p - CENTRE) @ M; x, y, z = q[..., 0], q[..., 1], q[..., 2]; z = z + 0.22 * y * y - 0.30 * np.abs(x) * 0.6
        d = extrude(leaf2(x, y, 0.80, 0.33), z, 0.045, 0.04) * 0.8
        d = smax(d, -np.maximum(np.abs(x) - 0.012, 0.02 - z), 0.02)
        return smin(d, capsule(q, (0, -0.76, -0.13), (0.03, -1.02, -0.2), 0.03), 0.04)
    return sdf

# ---------------------------------------------------------------- colour of a point
LOGO = Image.open(ROOT / "assets" / "brand" / "logo.png").convert("RGBA"); LOGO = LOGO.crop(LOGO.getchannel("A").getbbox())
LOGO_A = np.asarray(LOGO, float) / 255
def printed_logo(p, n, base):
    """The real logo, printed on the front of the parcel."""
    w = 1.36; h = w * LOGO.height / LOGO.width; u = (p[:, 0] + w / 2) / w; v = (0.02 + h / 2 - p[:, 1]) / h
    on = (n[:, 2] > 0.85) & (p[:, 2] > B[2] - 0.05) & (u > 0) & (u < 1) & (v > 0) & (v < 1); out = base.copy(); H, W = LOGO_A.shape[:2]
    k = max(1, int(W / (w / SPAN * SIZE * SS) + 0.5)); px = np.zeros((on.sum(), 4))
    for i in range(k):
        for j in range(k):
            px += LOGO_A[np.clip((v[on] * H + i - k // 2).astype(int), 0, H - 1), np.clip((u[on] * W + j - k // 2).astype(int), 0, W - 1)] / (k * k)
    out[on] = out[on] * (1 - px[:, 3:]) + (np.clip(px[:, :3], 0, 1) ** 2.2) * 0.92 * px[:, 3:]; return out

def shade(p, n, v, sdf, base, gloss, sheen, glow):
    def shadow():
        t = np.full(len(p), 0.03); res = np.ones(len(p)); o = p + n * 0.012
        for _ in range(34):
            d = sdf(o + KEY * t[:, None]); res = np.minimum(res, 7 * d / t); t += np.clip(d, 0.02, 0.2)
        r = np.clip(res, 0, 1); return r * r * (3 - 2 * r)
    ao = np.zeros(len(p)); w = 1.0
    for i in range(1, 6): h = 0.055 * i; ao += (h - sdf(p + n * h)) * w; w *= 0.72
    ao = np.clip(1 - 1.55 * ao, 0.12, 1)
    nl = n @ KEY; wrap = np.clip((nl + 0.28) / 1.28, 0, 1) ** 1.15; sh = shadow()
    up = 0.5 + 0.5 * (n @ np.array([0, 1.0, 0])); sky = np.array([0.99, 1.0, 0.97]) * up[:, None] + np.array([0.80, 0.80, 0.62]) * (1 - up)[:, None]
    lit = base * (np.array([1.0, 0.945, 0.86]) * 1.02 * (wrap * (0.18 + 0.82 * sh))[:, None] + sky * 0.42 * ao[:, None])
    lit += base * base * 0.22 * (np.clip(1 - np.abs(nl), 0, 1) ** 2 * ao)[:, None]                      # light carried under the surface
    half = norm(KEY + v); nh = np.clip((n * half).sum(-1), 0, 1); fres = (1 - np.clip((n * v).sum(-1), 0, 1)) ** 4
    spec = gloss * (nh ** 70 * 0.9 + nh ** 14 * 0.16) * (0.3 + 0.7 * sh) + sheen * fres * ao * 0.42
    return lit + spec[:, None] * np.array([1, 0.99, 0.95]) + base * glow

def render(sdf, colour, keep=None):
    N = SIZE * SS; g = (np.arange(N) + 0.5) / N - 0.5; X, Y = np.meshgrid(g * SPAN, -g * SPAN); eye = CENTRE + BACK * 13
    target = CENTRE + X.reshape(-1, 1) * RIGHT + Y.reshape(-1, 1) * UP; rays = norm(target - eye); img = np.zeros((N * N, 4))
    for part in np.array_split(np.arange(N * N), max(1, N * N // 400000)):
        d, t, alive, hit = rays[part], np.full(len(part), 9.5), np.arange(len(part)), np.zeros(len(part), bool)
        for _ in range(110):
            s = sdf(eye + d[alive] * t[alive, None]); done = s < 0.0008; hit[alive[done]] = True; t[alive] += s * 0.92
            alive = alive[~done & (t[alive] < 17)]
            if not len(alive): break
        i = np.flatnonzero(hit)
        if not len(i): continue
        p = eye + d[i] * t[i, None]; e = 0.0016
        n = norm(np.stack([sdf(p + e * a) - sdf(p - e * a) for a in np.eye(3)], -1) + 1e-9); base, gloss, sheen, glow = colour(p, n)
        rgb = np.clip(shade(p, n, -d[i], sdf, base, gloss, sheen, glow), 0, None); rgb = rgb * 0.86; rgb = rgb * (2.51 * rgb + 0.03) / (rgb * (2.43 * rgb + 0.59) + 0.14)
        a = np.ones(len(i)) if keep is None else keep(p, n).astype(float)
        img[part[i]] = np.concatenate([np.clip(rgb, 0, 1) ** (1 / 2.2) * a[:, None], a[:, None]], 1)
    img = img.reshape(N, N, 4).reshape(SIZE, SS, SIZE, SS, 4).mean((1, 3)); a = img[..., 3:]
    return Image.fromarray((np.concatenate([np.where(a > 0, img[..., :3] / np.maximum(a, 1e-6), 0), a], -1).clip(0, 1) * 255 + 0.5).astype("uint8"), "RGBA")

flat = lambda c, gloss, sheen, glow=0.0: lambda p, n: (np.tile(c, (len(p), 1)), gloss, sheen, glow)
def box_colour(p, n):
    base = np.tile(IVORY, (len(p), 1)); inside = (np.abs(p[:, 0]) < B[0] - WALL * 0.8) & (np.abs(p[:, 2]) < B[2] - WALL * 0.8)
    base[inside] = np.array([0.34, 0.52, 0.24]); return printed_logo(p, n, base), 0.12, 0.5, np.where(inside, 0.0, 0.30)[:, None]
def lid_colour(p, n):
    base = np.tile(GREEN, (len(p), 1)); q = p - np.array([0, LID_Y, 0]); band = (np.abs(q[:, 0]) < 0.2) & (q[:, 1] > 0.0); base[band] = IVORY * 0.98; return base, 0.22, 0.6, np.where(band, 0.22, 0.0)[:, None]
def buddy_colour(p, n):
    body, dark, glint, f = buddy_parts(p); up = np.clip((f[:, 1] + 0.8) / 1.6, 0, 1)[:, None]; base = LEAF * 0.85 * (1 - up) + FRESH * up
    for s in (-1, 1): c = np.exp(-(((f[:, 0] - s * 0.225) / 0.062) ** 2 + ((f[:, 1] + 0.075) / 0.042) ** 2))[:, None] * (n @ BUDDY[:, 2] > 0.3)[:, None] * 0.62; base = base * (1 - c) + np.array([0.80, 0.34, 0.20]) * c
    m = (dark < body) & (dark < glint); base[m] = np.array([0.012, 0.035, 0.018]); base[(glint < body) & (glint < dark)] = np.array([1.0, 1.0, 1.0]); return base, np.where(m, 0.8, 0.24), 0.55, 0.0
def leaf_colour(c):
    return lambda p, n: (np.tile(c, (len(p), 1)), 0.25, 0.5, 0.05)

front = lambda p, n: (p[:, 2] > B[2] - WALL * 1.02) | (p[:, 0] < -B[0] + WALL * 1.02)
LEAN = CAM @ rot("z", 17) @ rot("y", 24) @ rot("x", 74); LEAN_AT = np.array([0.0, 0.36, 0.0]) - RIGHT * 0.80 - BACK * 2.2            # the lid once it is off: leaning behind the parcel
leaning = lambda f: lambda p, *n: f((p - LEAN_AT) @ LEAN + np.array([0, LID_Y, 0]), *n)
buddy = lambda p: np.minimum(np.minimum(*buddy_parts(p)[:2]), buddy_parts(p)[2])
LAYERS = {
    "box": (open_box, box_colour, None), "box-front": (open_box, box_colour, front), "lid": (lid, lid_colour, None), "lid-off": (leaning(lid), leaning(lid_colour), None),
    "tick": (tick, flat(np.array([0.022, 0.30, 0.055]), 0.85, 0.9, 0.12), None), "buddy": (buddy, buddy_colour, None),
    "leaf-a": (loose(0), leaf_colour(LEAF), None), "leaf-b": (loose(1), leaf_colour(FRESH), None),
}
if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True); where = {}
    for name, (sdf, colour, keep) in LAYERS.items():
        im = render(sdf, colour, keep); x0, y0, x1, y1 = im.getbbox(); x0, y0, x1, y1 = max(0, x0 - 1), max(0, y0 - 1), min(SIZE, x1 + 1), min(SIZE, y1 + 1); im = im.crop((x0, y0, x1, y1))
        where[name] = {k: round(100 * v / SIZE, 2) for k, v in (("left", x0), ("top", y0), ("width", x1 - x0), ("height", y1 - y0))}
        if name.startswith("leaf"): im.thumbnail((150, 150), Image.LANCZOS)
        f = OUT / f"{name}.webp"; im.save(f, quality=86, alpha_quality=92, method=6); print(name, im.size, f"{f.stat().st_size / 1024:.1f} KB", json.dumps(where[name]), flush=True)
