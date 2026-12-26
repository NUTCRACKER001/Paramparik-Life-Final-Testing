#!/usr/bin/env python3
"""Renders the artwork for the moving scenes (assets/motion/*.webp), in the clay-like style of scripts/render_parcel.py.

    leaf-*     the leaf character in parts: a body with six expressions, an arm and a leg, joined up by js/motion.js (LeafMascot)
    sign-*     the 404 sign: a "4" (used twice), a "0" and the same "0" lit up
    press-*    a wooden oil press: frame, front wall, pestle, wheel, cog, bowl; and a toolbox and a spanner
    net-shop   the little shop on a cloud at the far end of the connection

Only needed to change the artwork itself. The printed percentages are where each part sits on its own square stage.

    pip install numpy pillow && python3 scripts/render_motion.py [quick] [name-prefix …]
"""
import json
import sys

import numpy as np

import render_parcel as R
from render_parcel import FRESH, GREEN, IVORY, LEAF, ROOT, capsule, ellipsoid, extrude, flat, leaf2, length, norm, rbox, rot, smax, smin

OUT = ROOT / "assets" / "motion"
WOOD, WOOD2, DARK, BRASS, OIL, STEEL, CORAL = [np.array(c) for c in ([0.36, 0.165, 0.060], [0.52, 0.27, 0.115], [0.060, 0.026, 0.012], [0.60, 0.33, 0.075], [0.86, 0.42, 0.020], [0.42, 0.46, 0.48], [0.80, 0.135, 0.050])]
v = lambda *a: np.array(a, float)
def tilt(yaw, pitch): return rot("y", yaw) @ rot("x", pitch)
FACE = np.eye(3); PRESS_CAM = tilt(0, -11); SOFT = norm(v(-0.55, 0.85, 1.0)); EVEN = norm(v(0.0, 0.12, 1.0))    # EVEN: parts that turn must not carry a shadow side round with them

def camera(cam, centre, span, key, size):
    R.RIGHT, R.UP, R.BACK = cam[:, 0], cam[:, 1], cam[:, 2]; R.CENTRE, R.SPAN, R.SIZE = centre, span, size
    k = key; R.KEY = norm(R.RIGHT * k[0] + R.UP * k[1] + R.BACK * k[2])
def spot(p, cam, centre, span):
    """Where a point of the model lands on the stage, in % (left, top)."""
    q = (np.asarray(p, float) - centre) @ cam; s = 13 / (13 - q[2]) / span * 100; return [round(50 + q[0] * s, 2), round(50 - q[1] * s, 2)]

# ---------------------------------------------------------------- the leaf character
LM = rot("z", 5) @ rot("y", 13); L_SPAN = 2.0
def leaf_body(p):
    q = p @ LM; x, y, z = q[..., 0], q[..., 1], q[..., 2]; x = x + 0.05 * np.sin(y * 2.1); z = z + 0.10 * y * y
    body = extrude(leaf2(x, y, 0.70, 0.40), z, 0.18, 0.17) * 0.85; vein = np.maximum(np.abs(x) - 0.011, np.maximum(0.20 - y, y - 0.58)); body = smax(body, -np.maximum(vein, 0.145 - z), 0.03)
    stem = np.minimum(capsule(q, (-0.04, 0.65, -0.06), (-0.09, 0.80, -0.09), 0.032), capsule(q, (-0.09, 0.80, -0.09), (-0.19, 0.87, -0.09), 0.032)); return smin(body, stem, 0.05), q
def arc(f, cx, cy, r, z, up, thick, spread=0.62):
    a = np.clip(np.arctan2((f[..., 1] - cy) * up, f[..., 0] - cx), spread, np.pi - spread)
    return length(f - np.stack([cx + r * np.cos(a), cy + up * r * np.sin(a), np.full_like(a, z)], -1)) - thick
def leaf_face(q, mood):
    f = q - v(0.02, 0.0, 0); zf = 0.178; big = 9.0 * np.ones(q.shape[:-1]); pair = lambda fn: np.minimum(fn(-1), fn(1)); eye = lambda s, dx, dy, r: ellipsoid(f - v(s * 0.118 + dx, 0.02 + dy, zf), r)
    dot = lambda dx, dy: pair(lambda s: length(f - v(s * 0.118 + dx, 0.045 + dy, zf + 0.031)) - 0.0145); brow = lambda a, b: pair(lambda s: capsule(f, (s * 0.185, a, zf + 0.002), (s * 0.085, b, zf + 0.012), 0.014))
    smile = arc(f, 0, -0.08, 0.062, zf + 0.012, -1, 0.0125); r = (0.043, 0.058, 0.034); tongue = big
    if mood == "calm": dark, glint = np.minimum(pair(lambda s: eye(s, 0, 0, r)), smile), dot(0.012, 0)
    if mood == "blink": dark, glint = np.minimum(pair(lambda s: arc(f, s * 0.118, 0.035, 0.045, zf + 0.014, -1, 0.0115, 0.45)), smile), big
    if mood == "look": dark, glint = np.minimum(pair(lambda s: eye(s, 0.030, 0.034, r)), arc(f, 0.015, -0.085, 0.045, zf + 0.012, -1, 0.0125)), dot(0.048, 0.040)
    if mood == "oh": dark, glint = np.minimum(np.minimum(pair(lambda s: eye(s, 0, 0.03, (0.050, 0.066, 0.036))), ellipsoid(f - v(0, -0.115, zf), (0.036, 0.046, 0.03))), brow(0.135, 0.176)), dot(0.02, 0.03)
    if mood == "focus": dark, glint = np.minimum(np.minimum(pair(lambda s: eye(s, 0.020, -0.012, (0.043, 0.048, 0.034))), capsule(f, (-0.035, -0.125, zf + 0.012), (0.045, -0.118, zf + 0.012), 0.0125)), brow(0.142, 0.108)), dot(0.034, -0.008)
    if mood == "glad":
        mouth = smax(ellipsoid(f - v(0, -0.085, zf), (0.075, 0.075, 0.03)), f[..., 1] + 0.092, 0.012)
        dark, glint = np.minimum(pair(lambda s: arc(f, s * 0.118, 0.005, 0.050, zf + 0.014, 1, 0.0135, 0.40)), mouth), big; tongue = ellipsoid(f - v(0, -0.142, zf + 0.018), (0.036, 0.022, 0.022))
    return dark, glint, tongue, f
def leaf(mood):
    def sdf(p): b, q = leaf_body(p); d, g, t, _ = leaf_face(q, mood); return np.minimum(np.minimum(b, d), np.minimum(g, t))
    def colour(p, n):
        b, q = leaf_body(p); d, g, t, f = leaf_face(q, mood); up = np.clip((q[:, 1] + 0.7) / 1.4, 0, 1)[:, None]; base = LEAF * 0.85 * (1 - up) + FRESH * up
        for s in (-1, 1): c = np.exp(-(((f[:, 0] - s * 0.20) / 0.056) ** 2 + ((f[:, 1] + 0.07) / 0.038) ** 2))[:, None] * (n @ LM[:, 2] > 0.3)[:, None] * 0.62; base = base * (1 - c) + v(0.80, 0.34, 0.20) * c
        m = np.minimum(np.minimum(b, g), t) > d; base[m] = v(0.012, 0.035, 0.018); base[g < np.minimum(b, d)] = 1.0; base[t < np.minimum(np.minimum(b, d), g)] = v(0.80, 0.20, 0.13); return base, np.where(m, 0.8, 0.24), 0.55, 0.0
    return sdf, colour
SHOULDER, HIP = 0.29, 0.10
arm = lambda p: smin(capsule(p, (0, 0, 0), (0, -0.27, 0), 0.052), length(p - v(0, -0.30, 0)) - 0.066, 0.03)
leg = lambda p: smin(capsule(p, (0, 0, 0), (0, -0.17, 0), 0.050), ellipsoid(p - v(0.02, -0.205, 0.03), (0.082, 0.050, 0.085)), 0.03)
limb = lambda p, n: (np.tile(LEAF * 0.92, (len(p), 1)), 0.24, 0.55, 0.0)

# ---------------------------------------------------------------- the 404 sign
S_CAM = tilt(-9, -7); S_SPAN = 1.9
def four(p): return smin(smin(capsule(p, (0.02, 0.62, 0), (-0.43, -0.13, 0), 0.165), capsule(p, (-0.43, -0.13, 0), (0.34, -0.13, 0), 0.165), 0.06), capsule(p, (0.30, 0.34, 0), (0.30, -0.62, 0), 0.165), 0.06)
def zero(p): x, y = p[..., 0], p[..., 1]; e = np.hypot(x / 0.40, y / 0.60); g = np.hypot(x / 0.16, y / 0.36) / np.maximum(e, 1e-6); d = (e - 1) * e / np.maximum(g, 1e-3) * 2.4 * 0 + ring(x, y); return np.hypot(d, p[..., 2]) - 0.180
def ring(x, y):          # distance to an upright oval, close enough for a soft tube
    a, b = 0.36, 0.56; k0 = np.hypot(x / a, y / b); k1 = np.hypot(x / a ** 2, y / b ** 2); return k0 * (k0 - 1) / np.maximum(k1, 1e-6)
LAMP = v(0, 0.80, 0)
def zero_lamp(p): return np.minimum(zero(p) * 0.9, np.minimum(smax(ellipsoid(p - LAMP, (0.105, 0.135, 0.105)), -(p[..., 1] - 0.78), 0.02), rbox(p - v(0, 0.755, 0), (0.115, 0.038, 0.115), 0.03)))
def zero_colour(lit):
    def colour(p, n):
        lamp = p[:, 1] > 0.79; foot = (p[:, 1] > 0.722) & ~lamp & (np.abs(p[:, 0]) < 0.13); base = np.tile(CORAL, (len(p), 1)); base[foot] = IVORY * 0.9; base[lamp] = v(0.95, 0.30, 0.09)
        glow = np.full(len(p), 0.60 if lit else 0.06); glow[lamp] = 2.4 if lit else 0.15; glow[foot] = 0.2; return base, 0.8, 0.8, glow[:, None]
    return colour

# ---------------------------------------------------------------- the oil press
P_C, P_SPAN = v(0, -0.12, 0), 5.2; MX = -0.75                                                     # middle of the mortar
def grain(p, along, a=WOOD, b=WOOD2, f=1.0):
    """Wood: long fibres and a few darker growth rings."""
    i, j = [k for k in range(3) if k != along]; u, w, t = p[:, i], p[:, j], p[:, along]
    r = np.hypot(u + 0.31 + 0.05 * np.sin(t * 1.7), w * 0.8 + 0.42 + 0.04 * np.sin(t * 2.3 + 1)) * 17 * f + 0.6 * np.sin(t * 2.9 + u * 3); s = 0.5 + 0.5 * np.sin(r)
    fine = 0.5 + 0.5 * np.sin(r * 5.3 + 3 * np.sin(t * 3.1)); m = (0.22 + 0.55 * s + 0.23 * fine)[:, None]; return a * (1 - m) + b * m
def mortar(p):
    x, z = p[..., 0] - MX, p[..., 2]; y = p[..., 1]; r = np.hypot(x, z); wall = 0.70 + 0.11 * np.cos((y + 0.12) * 1.9); d2 = np.maximum(r - wall, np.maximum(y - 0.62, -0.80 - y))
    solid = smax(smax(r - wall, y - 0.62, 0.07), -0.80 - y, 0.05); hole = np.hypot(np.hypot(x, z) * 1.0, np.minimum(y - 0.62, 0) * 1.35) - 0.61; return smax(solid, -hole, 0.05) * 0.9
bands = lambda p: np.minimum(*[np.hypot(np.maximum(np.abs(np.hypot(p[..., 0] - MX, p[..., 2]) - (0.70 + 0.11 * np.cos((y0 + 0.12) * 1.9))) - 0.012, 0), np.maximum(np.abs(p[..., 1] - y0) - 0.042, 0)) - 0.016 for y0 in (0.36, -0.55)])
seeds = lambda p: ellipsoid(p - v(MX, 0.13, 0), (0.60, 0.17, 0.60)) * 0.9 + 0.012 * np.sin(p[..., 0] * 47) * np.sin(p[..., 2] * 43)
SPOUT = (v(MX - 0.62, -0.36, 0.38), v(MX - 1.17, -0.52, 0.52))
def spout(p):
    a, b = SPOUT; tube = capsule(p, a, b, 0.105); bore = capsule(p, a + v(0, 0.05, 0), b + v(-0.12, 0.03, 0.03), 0.072); return smax(smax(tube, -bore, 0.015), p[..., 1] - (-0.40 + (p[..., 0] - a[0]) * 0.29 + 0.07), 0.02)
def frame(p):
    top = rbox(p - v(-0.42, -0.93, 0), (1.28, 0.115, 0.72), 0.05); q = p.copy(); q[..., 2] = np.abs(q[..., 2]) - 0.52; legs = np.minimum(rbox(q - v(-1.46, -1.36, 0), (0.115, 0.36, 0.115), 0.04), rbox(q - v(0.62, -1.36, 0), (0.115, 0.36, 0.115), 0.04))
    post = rbox(p - v(0.42, 0.02, 0.18), (0.10, 0.92, 0.10), 0.04); cap = rbox(p - v(0.42, 0.94, 0.18), (0.15, 0.05, 0.15), 0.035)
    return np.minimum(np.minimum(top, legs), np.minimum(post, cap))
def bracket(p): return np.minimum(capsule(p, (0.70, -0.82, 0.30), (1.07, -0.33, 0.30), 0.062), length(p - v(1.07, -0.33, 0.36)) - 0.075)
parts = lambda p: np.stack([frame(p), bracket(p), mortar(p), bands(p), spout(p), seeds(p)])
body = lambda p: parts(p).min(0)
def body_colour(p, n):
    k = parts(p).argmin(0); base = np.zeros((len(p), 3)); gloss = np.full(len(p), 0.16); glow = np.full(len(p), 0.05)
    post = (k == 0) & (np.abs(p[:, 0] - 0.42) < 0.17) & (p[:, 1] > -0.80); legs = (k == 0) & (p[:, 1] < -1.04); m = (k == 0) & ~post & ~legs
    base[m] = grain(p[m], 0); base[post | legs] = grain(p[post | legs], 1); m = k == 1; base[m] = grain(p[m], 1); m = k == 2; base[m] = grain(p[m], 1, WOOD * 1.05, WOOD2 * 1.1, 0.8)
    inside = m & (np.hypot(p[:, 0] - MX, p[:, 2]) < 0.63) & (p[:, 1] < 0.60); base[inside] *= 0.55
    m = (k == 3) | (k == 4); base[m] = BRASS; gloss[m] = 0.9; m = k == 5; base[m] = v(0.62, 0.44, 0.21) * (0.86 + 0.14 * np.sin(p[m, 0] * 47) * np.sin(p[m, 2] * 43))[:, None]; return base, gloss, 0.45, glow[:, None]
def body_front(p, n): return (parts(p).argmin(0) != 4) & ((np.hypot(p[:, 0] - MX, p[:, 2]) < 0.90) & (p[:, 1] > -0.45) & ((p[:, 2] > 0.02) & (p[:, 1] < 0.66)) & (np.hypot(p[:, 0] - MX, p[:, 2]) > 0.575) | (parts(p).argmin(0) == 3) & (p[:, 2] > 0.02) & (p[:, 1] > 0))

PESTLE = (v(MX + 0.05, 0.02, 0), v(MX - 0.20, 1.62, 0))
def pestle(p):
    a, b = PESTLE; ba = b - a; h = np.clip(((p - a) @ ba) / (ba @ ba), 0, 1); post = (length(p - a - h[..., None] * ba) - (0.185 - 0.055 * h)) * 0.95; at = a + ba * 0.90
    return smin(np.minimum(post, capsule(p, at - v(0.46, -0.03, 0), at + v(0.46, 0.03, 0), 0.070)), length(p - b) - 0.165, 0.03), length(np.stack([np.hypot(*(((p - a - ba * 0.60) @ frame_of(ba))[..., :2]).transpose()).transpose() - 0.158, ((p - a - ba * 0.60) @ frame_of(ba))[..., 2]], -1)) - 0.030
def frame_of(d): d = d / np.linalg.norm(d); s = np.cross(d, v(0, 0, 1)); s /= np.linalg.norm(s); return np.stack([s, np.cross(d, s), d], 1)
def pestle_colour(p, n): w, r = pestle(p); on = r < w; base = grain(p, 1, WOOD * 1.1, WOOD2 * 1.15); base[on] = BRASS; return base, np.where(on, 0.9, 0.18), 0.45, 0.05

def gear2(x, y, r, teeth, depth, power):
    a = np.arctan2(y, x); wave = np.clip(np.cos(a * teeth) * power, -1, 1); return (np.hypot(x, y) - (r + depth * wave)) * 0.55
def wheel(p):
    x, y, z = p[..., 0], p[..., 1], p[..., 2]; r = np.hypot(x, y); rim = np.maximum(gear2(x, y, 0.52, 14, 0.055, 2.2), 0.375 - r); spokes = 9 * np.ones_like(x)
    for i in range(3): a = np.pi * i / 3; spokes = np.minimum(spokes, np.maximum(np.abs(x * np.sin(a) - y * np.cos(a)) - 0.052, r - 0.40))
    d2 = np.minimum(rim, spokes); ex = lambda d, h, c: np.minimum(np.maximum(d + c, np.abs(z) - h + c), 0) + np.hypot(np.maximum(d + c, 0), np.maximum(np.abs(z) - h + c, 0)) - c
    return np.minimum(ex(d2, 0.075, 0.03), ex(r - 0.135, 0.12, 0.03)), ellipsoid(p - v(0, 0, 0.12), (0.075, 0.075, 0.05))
def wheel_colour(p, n):
    w, b = wheel(p); r = np.hypot(p[:, 0], p[:, 1]); a = np.arctan2(p[:, 1], p[:, 0]); s = 0.5 + 0.5 * np.sin(r * 62 + 0.8 * np.sin(a * 5)); rim = (r > 0.375)[:, None]; k = (0.25 + 0.55 * s)[:, None]; base = (WOOD * (1 - k) + WOOD2 * k) * np.where(rim, 0.56, 0.44)
    pegs = (np.abs(r - 0.45) < 0.024) & (np.abs((a / (np.pi / 3) + 0.5) % 1 - 0.5) * r * np.pi / 3 < 0.024); base[pegs] = DARK * 1.6; on = b < w; base[on] = BRASS; return base, np.where(on, 0.9, 0.10), 0.3, 0.0
def cog(p):
    x, y, z = p[..., 0], p[..., 1], p[..., 2]; r = np.hypot(x, y); d2 = gear2(x, y, 0.205, 8, 0.036, 2.2); c = 0.02; h = 0.06
    plate = np.minimum(np.maximum(d2 + c, np.abs(z) - h + c), 0) + np.hypot(np.maximum(d2 + c, 0), np.maximum(np.abs(z) - h + c, 0)) - c; a = np.arctan2(y, x); hx = np.hypot(x, y) * np.cos((a + np.pi / 6) % (np.pi / 3) - np.pi / 6) - 0.088
    nut = np.minimum(np.maximum(hx + 0.015, np.abs(z - 0.08) - 0.05 + 0.015), 0) + np.hypot(np.maximum(hx + 0.015, 0), np.maximum(np.abs(z - 0.08) - 0.035, 0)) - 0.015; return plate, nut
def cog_colour(p, n): a, b = cog(p); on = b < a; base = np.tile(BRASS * 0.52, (len(p), 1)); base[on] = STEEL * 0.42; return base, 0.7, 0.5, 0.0

BOWL = v(MX - 1.21, -1.32, 0.56)
def bowl_parts(p):
    q = p - BOWL; r = np.hypot(q[..., 0], q[..., 2]); y = q[..., 1]; shell = np.abs(np.hypot(r, np.minimum(y, 0) * 1.25) - 0.44) - 0.024; shell = smax(shell, y - 0.0, 0.015) * 0.85; lip = np.hypot(r - 0.45, y) - 0.034
    foot = np.maximum(np.maximum(r - 0.20, -0.385 - y), y + 0.30) ; oil = np.maximum(np.hypot(r, np.minimum(y, 0) * 1.25) - 0.43, y + 0.075); return np.minimum(np.minimum(shell, lip), foot), oil
def bowl_colour(p, n): s, o = bowl_parts(p); on = o < s; base = np.tile(v(0.52, 0.245, 0.10), (len(p), 1)); base[on] = OIL; return base, 1.0, 0.8, np.where(on, 0.42, 0.05)[:, None]

def toolbox(p):
    q = p; case = rbox(q - v(0, -0.02, 0), (0.42, 0.20, 0.20), 0.045); hollow = rbox(q - v(0, 0.10, 0), (0.37, 0.22, 0.15), 0.03); ends = np.minimum(*[rbox(q - v(s * 0.385, 0.13, 0), (0.035, 0.26, 0.12), 0.03) for s in (-1, 1)])
    bar = capsule(q, (-0.40, 0.31, 0), (0.40, 0.31, 0), 0.036); tool = np.minimum(capsule(q, (-0.18, 0.05, 0.03), (-0.12, 0.30, 0.0), 0.034), capsule(q, (0.10, 0.05, 0.02), (0.20, 0.25, 0.02), 0.030)); return np.stack([np.minimum(smax(case, -hollow, 0.02), ends), bar, tool])
def toolbox_colour(p, n): k = toolbox(p).argmin(0); base = np.tile(GREEN * 1.5, (len(p), 1)); m = k == 1; base[m] = grain(p[m], 0); base[k == 2] = np.where((p[k == 2, 0] < 0)[:, None], CORAL, STEEL); return base, np.where(k == 0, 0.3, 0.5), 0.5, 0.06
def spanner(p):
    x, y, z = p[..., 0], p[..., 1], p[..., 2]; shaft = np.maximum(np.abs(x) - 0.038, np.maximum(y - 0.24, -0.30 - y)); jaw = np.maximum(np.hypot(x, y - 0.32) - 0.125, -np.maximum(np.abs(x) - 0.058, 0.30 - y)); ringe = np.maximum(np.hypot(x, y + 0.33) - 0.085, 0.040 - np.hypot(x, y + 0.33))
    return extrude(smin(smin(shaft, jaw, 0.05), ringe, 0.04), z, 0.042, 0.028) * 0.8

# ---------------------------------------------------------------- the shop at the far end of the connection
def shop_parts(p):
    q = p - v(0, -0.36, 0); cl = ellipsoid(q - v(0, -0.06, 0), (0.74, 0.22, 0.38))
    for c, r in (((-0.44, 0.02, 0.06), 0.25), ((0.42, 0.04, 0.04), 0.27), ((0.76, -0.07, 0.03), 0.17), ((-0.76, -0.07, 0.04), 0.16)): cl = smin(cl, length(q - v(*c)) - r, 0.05)
    cl = smax(cl, -(q[..., 1] + 0.23), 0.10); wall = rbox(p - v(0, 0.02, -0.02), (0.36, 0.30, 0.24), 0.04); s = p - v(0, 0.36, 0.10); t = s @ rot("x", 24); stripe = 0.022 * np.cos(p[..., 0] * np.pi / 0.0915)
    awn = rbox(t, (0.46, 0.055 + 0 * 1, 0.25), 0.045) - 0; front = np.maximum(p[..., 2] - 0.30, 0); awn = awn - 0.012 * np.cos(p[..., 0] * np.pi * 2 / 0.183) * (front > 0); door = rbox(p - v(-0.13, -0.07, 0.215), (0.095, 0.19, 0.02), 0.02); win = rbox(p - v(0.15, 0.0, 0.215), (0.115, 0.10, 0.02), 0.02)
    return np.stack([cl, wall, awn * 0.8, door, win])
def shop_colour(p, n):
    k = shop_parts(p).argmin(0); base = np.tile(v(0.66, 0.82, 0.92), (len(p), 1)); glow = np.full(len(p), 0.36); base[k == 1] = IVORY; glow[k == 1] = 0.2; m = k == 2; green = np.floor((p[:, 0] + 0.0915 * 9) / 0.183).astype(int) % 2 == 0; base[m] = np.where(green[m][:, None], GREEN * 2.0, IVORY); glow[m] = 0.12
    base[k == 3] = WOOD2; glow[k == 3] = 0.1; base[k == 4] = v(0.98, 0.66, 0.22); glow[k == 4] = 0.7; return base, np.where(k == 4, 0.6, 0.12), 0.45, glow[:, None]

L, S, F = (FACE, v(0, 0.02, 0), L_SPAN, SOFT, 440), (S_CAM, v(0, 0.06, 0), S_SPAN, SOFT, 420), (PRESS_CAM, P_C, P_SPAN, SOFT, 1000)
around = lambda c, span, size, key=SOFT, cam=FACE: (cam, c, span, key, size)
one = lambda f: lambda p: np.minimum(*f(p))
LAYERS = {
    **{f"leaf-{m}": (*leaf(m), None, L) for m in ("calm", "blink", "look", "oh", "focus", "glad")}, "leaf-arm": (arm, limb, None, around(v(0, -0.16, 0), L_SPAN, 440)), "leaf-leg": (leg, limb, None, around(v(0, -0.12, 0), L_SPAN, 440)),
    "sign-4": (four, lambda p, n: (np.tile(IVORY * 0.9, (len(p), 1)), 0.6, 0.7, 0.05), None, S), "sign-0": (zero_lamp, zero_colour(False), None, S), "sign-0lit": (zero_lamp, zero_colour(True), None, S),
    "press-body": (body, body_colour, None, F), "press-front": (body, body_colour, body_front, F), "press-pestle": (one(pestle), pestle_colour, None, F), "press-bowl": (one(bowl_parts), bowl_colour, None, F),
    "press-wheel": (one(wheel), wheel_colour, None, around(v(0, 0, 0), 1.3, 300, EVEN)), "press-cog": (one(cog), cog_colour, None, around(v(0, 0, 0), 0.62, 170, EVEN)),
    "press-toolbox": (lambda p: toolbox(p).min(0), toolbox_colour, None, around(v(0, 0.08, 0), 1.15, 230, SOFT, tilt(-20, -14))), "press-spanner": (spanner, flat(STEEL * 0.62, 0.9, 0.6, 0.04), None, around(v(0, 0, 0), 1.0, 200)),
    "net-shop": (lambda p: shop_parts(p).min(0), shop_colour, None, around(v(0, -0.02, 0), 2.1, 330, SOFT, tilt(16, -13))),
}
JOINTS = {"shoulder-left": (LM @ v(-SHOULDER, -0.10, 0.0), *L[:3]), "shoulder-right": (LM @ v(SHOULDER, -0.10, 0.03), *L[:3]), "hip-left": (LM @ v(-HIP, -0.56, 0), *L[:3]), "hip-right": (LM @ v(HIP, -0.56, 0), *L[:3]),
          "arm-top": (v(0, 0, 0), FACE, v(0, -0.16, 0), L_SPAN), "leg-top": (v(0, 0, 0), FACE, v(0, -0.12, 0), L_SPAN), "wheel": (v(0.42, 0.15, 0.40), *F[:3]), "cog": (v(1.07, -0.33, 0.42), *F[:3]), "spout": (SPOUT[1] + v(-0.03, -0.03, 0.03), *F[:3]), "bowl": (BOWL + v(0, -0.075, 0), *F[:3]), "ground": (v(0, -1.70, 0.3), *F[:3]), "pestle-foot": (PESTLE[0], *F[:3])}
if __name__ == "__main__":
    only = [a for a in sys.argv[1:] if a != "quick"]; OUT.mkdir(parents=True, exist_ok=True)
    for name, (sdf, colour, keep, cam) in LAYERS.items():
        if only and not any(name.startswith(o) for o in only): continue
        camera(*cam); size = R.SIZE
        if R.QUICK: R.SIZE = size = size // 2
        im = R.render(sdf, colour, keep); x0, y0, x1, y1 = im.getbbox()
        if name.startswith("leaf-") and name not in ("leaf-arm", "leaf-leg"): x0, y0, x1, y1 = [round(size * k) for k in (0.27, 0.03, 0.75, 0.90)]                                          # every expression in the same frame
        if name.startswith("sign-0"): x0, y0, x1, y1 = [round(size * k) for k in (0.16, 0.03, 0.84, 0.95)]
        x0, y0, x1, y1 = max(0, x0 - 1), max(0, y0 - 1), min(size, x1 + 1), min(size, y1 + 1); im = im.crop((x0, y0, x1, y1)); at = {k: round(100 * a / size, 2) for k, a in (("left", x0), ("top", y0), ("width", x1 - x0), ("height", y1 - y0))}
        f = OUT / f"{name}.webp"; im.save(f, quality=86, alpha_quality=92, method=6); print(name, im.size, f"{f.stat().st_size / 1024:.1f} KB", json.dumps(at), flush=True)
    for name, j in JOINTS.items(): print("joint", name, spot(*j))
