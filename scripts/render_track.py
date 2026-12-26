#!/usr/bin/env python3
"""Renders the things the leaf character uses on the order tracking page (assets/track/*.webp). The leaf itself is assets/motion/leaf-*.

    arm-thumb   his arm with the thumb up       parcel   the closed parcel, with the printed logo
    bottle      an oil bottle for packing       scooter  the delivery scooter without wheels; wheel (used twice)
    home        the customer's door                     rider    the whole scooter, small, for the map

Same clay-like style, light and helpers as scripts/render_motion.py. Only needed to change the artwork itself.

    pip install numpy pillow && python3 scripts/render_track.py [quick] [name-prefix …]
"""
import json
import sys

import numpy as np

import render_motion as M
import render_parcel as R
from render_motion import BRASS, DARK, EVEN, FACE, L_SPAN, OIL, SOFT, STEEL, WOOD2, around, grain, spot, tilt, v
from render_parcel import GREEN, IVORY, LEAF, ROOT, capsule, ellipsoid, length, rbox, smax, smin

OUT = ROOT / "assets" / "track"
RUBBER = v(0.030, 0.034, 0.036); G2 = GREEN * 1.55

def thumb(p): return smin(smin(capsule(p, (0, 0, 0), (0, -0.25, 0), 0.052), ellipsoid(p - v(0.004, -0.31, 0), (0.078, 0.082, 0.074)), 0.03), capsule(p, (0.045, -0.315, 0.01), (0.150, -0.335, 0.01), 0.034), 0.022)

# ---------------------------------------------------------------- the parcel, closed
def parcel(p): return np.minimum(R.open_box(p), R.lid(p))
def parcel_colour(p, n):
    on = R.lid(p) < R.open_box(p); a, b = R.box_colour(p, n), R.lid_colour(p, n)
    mix = lambda i: np.where(on if np.ndim(a[i]) < 2 else on[:, None], b[i], a[i]); return np.where(on[:, None], b[0], a[0]), np.where(on, b[1], a[1]), np.where(on, b[2], a[2]), mix(3)

# ---------------------------------------------------------------- an oil bottle
def lathe(p, pts, r):
    """A smooth body of revolution through (radius, height) discs."""
    q = np.hypot(p[..., 0], p[..., 2]); d = 9 * np.ones(q.shape)
    for (r0, y0), (r1, y1) in zip(pts, pts[1:]):
        h = np.clip((p[..., 1] - y0) / (y1 - y0), 0, 1); rad = r0 + (r1 - r0) * h; d = smin(d, np.maximum(np.maximum(q - rad, y0 - p[..., 1]), p[..., 1] - y1), r)
    return d * 0.8
bottle_parts = lambda p: np.stack([smax(np.hypot(p[..., 0], p[..., 2]) - (0.30 - 0.19 * np.clip((p[..., 1] - 0.22) / 0.30, 0, 1) ** 2 * (3 - 2 * np.clip((p[..., 1] - 0.22) / 0.30, 0, 1))), np.abs(p[..., 1] - 0.02) - 0.62, 0.07) * 0.75,
                                   np.maximum(np.hypot(p[..., 0], p[..., 2]) - 0.306, np.abs(p[..., 1] + 0.18) - 0.23) * 0.9, smax(np.hypot(p[..., 0], p[..., 2]) - 0.135, np.abs(p[..., 1] - 0.68) - 0.10, 0.03)])
def bottle_colour(p, n):
    k = bottle_parts(p).argmin(0); base = np.tile(OIL * v(1.02, 0.98, 1), (len(p), 1)); base[k == 1] = IVORY; base[k == 2] = G2; q = p[k == 1]; a = np.arctan2(q[:, 0], q[:, 2])
    leaf = R.leaf2((a * 0.306) * 0.82 - (q[:, 1] + 0.12) * 0.57, (a * 0.306) * 0.57 + (q[:, 1] + 0.12) * 0.82, 0.115, 0.055) < 0; band = np.abs(q[:, 1] + 0.32) < 0.018; c = np.tile(IVORY, (len(q), 1)); c[leaf | (band & (np.abs(a) < 0.5))] = G2; base[k == 1] = c
    return base, np.where(k == 0, 1.0, 0.35), 0.7, np.where(k == 0, 0.34, 0.12)[:, None]

# ---------------------------------------------------------------- the scooter, seen from the side, driving to the right
S_CAM, S_C, S_W = tilt(-14, -8), v(0.0, 0.02, 0), 3.3; WHEELS = (v(-0.86, -0.78, 0), v(0.92, -0.78, 0))
def scooter_parts(p):
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    tail = smax(ellipsoid(p - v(-0.72, -0.42, 0), (0.60, 0.36, 0.27)), -(length((p - WHEELS[0]) * v(1, 1, 0.0)) - 0.375), 0.05); floor = rbox(p - v(0.06, -0.70, 0), (0.50, 0.060, 0.22), 0.05)
    neck = capsule(p, (0.60, -0.58, 0), (0.44, 0.36, 0), 0.085); q = (p - v(0.60, -0.22, 0)) @ R.rot("z", 10); shield = smax(ellipsoid(q, (0.13, 0.50, 0.30)), -(q[..., 0] + 0.02), 0.03)
    guard = smax(np.abs(length((p - WHEELS[1]) * v(1, 1, 0)) - 0.385) - 0.022, np.maximum(np.abs(z) - 0.12, -(y - WHEELS[1][1]) + 0.10 - 0.35 * (x - WHEELS[1][0])), 0.03)
    body = smin(smin(smin(tail, floor, 0.10), neck, 0.05), shield, 0.05); body = np.minimum(body, guard)
    trim = np.minimum(capsule(p, (0.44, 0.36, -0.30), (0.44, 0.36, 0.30), 0.036), capsule(p, (0.64, -0.55, 0.13), (0.92, -0.78, 0.13), 0.036)); grips = np.minimum(*[capsule(p, (0.43, 0.36, s * 0.22), (0.41, 0.36, s * 0.36), 0.052) for s in (-1, 1)])
    seat = smin(rbox(p - v(-0.42, -0.075, 0), (0.33, 0.060, 0.19), 0.055), ellipsoid(p - v(-0.60, -0.05, 0), (0.20, 0.08, 0.19)), 0.04); lamp = ellipsoid(p - v(0.61, 0.20, 0), (0.075, 0.095, 0.095)); plate = rbox(p - v(-1.02, 0.0, 0), (0.33, 0.028, 0.24), 0.02)
    box = rbox(p - v(-1.02, 0.34, 0), (0.36, 0.30, 0.30), 0.055); lid = rbox(p - v(-1.02, 0.63, 0), (0.385, 0.065, 0.325), 0.05); return np.stack([body, trim, grips, seat, lamp, plate, box, lid])
def scooter_colour(p, n):
    k = scooter_parts(p).argmin(0); base = np.tile(G2, (len(p), 1)); gloss = np.full(len(p), 0.75); glow = np.full(len(p), 0.05)
    stripe = (k == 0) & (p[:, 0] < -0.2) & (np.abs(p[:, 1] + 0.42 + 0.06 * np.sin(p[:, 0] * 3)) < 0.022) & (p[:, 2] > 0); base[stripe] = IVORY
    for i, c, g in ((1, STEEL, 0.9), (2, RUBBER, 0.3), (3, WOOD2 * 0.75, 0.45), (4, v(1.0, 0.80, 0.42), 1.0), (5, STEEL * 0.8, 0.6), (6, IVORY, 0.25), (7, G2, 0.4)): base[k == i] = c; gloss[k == i] = g
    glow[k == 4] = 0.55; glow[k == 6] = 0.26; m = (k == 6) & (p[:, 2] > 0.24); q = p[m] - v(-1.02, 0.33, 0); w = 1.36                    # the logo on the side of the box, at half size
    s = 0.44; probe = np.stack([q[:, 0] / s, q[:, 1] / s + 0.0, np.full(len(q), R.B[2])], -1); base[m] = R.printed_logo(probe, np.tile(v(0, 0, 1), (len(q), 1)), base[m]); return base, gloss, 0.6, glow[:, None]
def wheel_parts(p):
    r = np.hypot(p[..., 0], p[..., 1]); z = p[..., 2]; tyre = np.hypot(r - 0.235, z * 0.92) - 0.085; rim = np.maximum(np.abs(r - 0.145) - 0.022, np.abs(z) - 0.06); a = np.arctan2(p[..., 1], p[..., 0]); f = np.abs((a / (2 * np.pi / 5) + 0.5) % 1 - 0.5) * r * 2 * np.pi / 5
    return np.stack([tyre, rim, np.maximum(np.maximum(f - 0.022, r - 0.15), np.abs(z) - 0.045) * 0.7, ellipsoid(p - v(0, 0, 0.03), (0.05, 0.05, 0.06))])
def wheel_colour(p, n): k = wheel_parts(p).argmin(0); base = np.tile(RUBBER, (len(p), 1)); base[k > 0] = IVORY * 0.8; base[k == 3] = BRASS; return base, np.where(k > 0, 0.8, 0.15), 0.4, 0.04

# ---------------------------------------------------------------- the customer's door
def home_parts(p):
    x, y, z = p[..., 0], p[..., 1], p[..., 2]; wall = rbox(p - v(0, -0.12, 0), (0.62, 0.56, 0.42), 0.04); gable = np.maximum(np.maximum(np.abs(x) * 0.66 + y - 0.86, 0.35 - y), np.abs(z) - 0.40) * 0.8
    roof = np.minimum(*[rbox((p - v(s * 0.40, 0.66, 0)) @ R.rot("z", -s * 34), (0.54, 0.055, 0.54), 0.045) for s in (-1, 1)]); door = rbox(p - v(-0.20, -0.30, 0.42), (0.17, 0.36, 0.03), 0.03); frame = rbox(p - v(-0.20, -0.285, 0.41), (0.215, 0.405, 0.025), 0.025)
    win = rbox(p - v(0.30, -0.10, 0.42), (0.15, 0.15, 0.02), 0.02); wf = rbox(p - v(0.30, -0.10, 0.41), (0.19, 0.19, 0.022), 0.025); knob = length(p - v(-0.08, -0.32, 0.46)) - 0.026; step = rbox(p - v(-0.20, -0.70, 0.56), (0.32, 0.045, 0.20), 0.03)
    chim = rbox(p - v(0.36, 0.86, -0.10), (0.085, 0.20, 0.085), 0.02); lawn = ellipsoid(p - v(0, -0.80, 0.05), (1.08, 0.12, 0.80)); bush = smin(length(p - v(0.52, -0.60, 0.50)) - 0.17, length(p - v(0.74, -0.65, 0.42)) - 0.13, 0.05); return np.stack([np.minimum(wall, gable), roof, door, frame, win, wf, knob, step, chim, lawn, bush])
def home_colour(p, n):
    k = home_parts(p).argmin(0); base = np.tile(IVORY, (len(p), 1)); glow = np.full(len(p), 0.2); gloss = np.full(len(p), 0.15)
    for i, c, g in ((1, G2, 0.08), (3, IVORY * 0.96, 0.3), (4, v(0.99, 0.70, 0.26), 0.75), (5, IVORY * 0.96, 0.3), (6, BRASS, 0.2), (7, v(0.62, 0.56, 0.44), 0.1), (8, v(0.55, 0.27, 0.14), 0.05), (9, v(0.34, 0.58, 0.18), 0.12), (10, LEAF * 0.95, 0.08)): base[k == i] = c; glow[k == i] = g
    m = k == 2; base[m] = grain(p[m], 1) * 1.1; glow[m] = 0.08; cross = (k == 4) & ((np.abs(p[:, 0] - 0.30) < 0.014) | (np.abs(p[:, 1] + 0.10) < 0.014)); base[cross] = IVORY; return base, gloss, 0.45, glow[:, None]

low = lambda f: lambda p: f(p).min(0)
LAYERS = {
    "arm-thumb": (thumb, M.limb, around(v(0, -0.16, 0), L_SPAN, 440)), "parcel": (parcel, parcel_colour, around(v(0, 0.12, 0), 3.4, 300, SOFT, tilt(-22, -17))), "bottle": (low(bottle_parts), bottle_colour, around(v(0, 0.08, 0), 1.65, 240, SOFT, tilt(0, -10))),
    "scooter": (low(scooter_parts), scooter_colour, (S_CAM, S_C, S_W, SOFT, 760)), "wheel": (low(wheel_parts), wheel_colour, around(v(0, 0, 0), 0.75, 170, EVEN)), "home": (low(home_parts), home_colour, around(v(0, 0.08, 0), 2.45, 460, SOFT, tilt(18, -10))),
}
if __name__ == "__main__":
    only = [a for a in sys.argv[1:] if a != "quick"]; OUT.mkdir(parents=True, exist_ok=True)
    for name, (sdf, colour, cam) in LAYERS.items():
        if only and not any(name.startswith(o) for o in only): continue
        M.camera(*cam); size = R.SIZE
        if R.QUICK: R.SIZE = size = size // 2
        im = R.render(sdf, colour); x0, y0, x1, y1 = im.getbbox(); x0, y0, x1, y1 = max(0, x0 - 1), max(0, y0 - 1), min(size, x1 + 1), min(size, y1 + 1); im = im.crop((x0, y0, x1, y1)); at = {k: round(100 * a / size, 2) for k, a in (("left", x0), ("top", y0), ("width", x1 - x0), ("height", y1 - y0))}
        f = OUT / f"{name}.webp"; im.save(f, quality=86, alpha_quality=92, method=6); print(name, im.size, f"{f.stat().st_size / 1024:.1f} KB", json.dumps(at), flush=True)
    if not only or "rider" in only:                                                                                          # put together from the parts, as on the page
        from PIL import Image
        S = Image.new("RGBA", (760, 760)); wh = Image.open(OUT / "wheel.webp").convert("RGBA").resize((152, 152), Image.LANCZOS); sc = Image.open(OUT / "scooter.webp").convert("RGBA").resize((631, 349), Image.LANCZOS)
        for x, y in ((24.64, 75.19), (76.56, 74.21)): S.alpha_composite(wh, (round(7.6 * x) - 76, round(7.6 * y) - 76))
        S.alpha_composite(sc, (45, 221)); S = S.crop(S.getbbox()); S.thumbnail((132, 132), Image.LANCZOS); S.save(OUT / "rider.webp", quality=88, alpha_quality=92, method=6); print("rider", S.size)
    for name, w in zip(("wheel-back", "wheel-front"), WHEELS): print("joint", name, spot(w + v(0, 0, 0.02), S_CAM, S_C, S_W))
