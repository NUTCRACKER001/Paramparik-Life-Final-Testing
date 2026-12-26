'use strict';
/* For the customer shop. /check and /areas may be asked by a customer's browser, from the shop's own address only, and give nothing away but what a
   customer may know. /reserve and /attach are for the shop's SERVER: they need SHOP_API_KEY, which must never be in a web page. */
const express = require('express'); const crypto = require('crypto'); const { rateLimit } = require('express-rate-limit'); const Z = require('../delivery'); const L = require('../lib'); const config = require('../config'); const G = require('../geo');
const r = express.Router(); r.use(express.json({ limit: '60kb' })); const lim = (n) => rateLimit({ windowMs: 60000, max: n, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Wait a moment.' } });
r.use((req, res, next) => { res.set('Cache-Control', 'no-store'); const o = req.get('origin'); const shop = L.shopUrl(); if (o && shop && o === new URL(shop).origin) { res.set({ 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST' }); } if (req.method === 'OPTIONS') return res.status(204).end(); next(); });
const w = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch((e) => (e instanceof Z.DeliveryError ? res.status(e.extra.status || 400).json({ error: e.message }) : next(e)));
const fromShop = (req, res, next) => { const want = config.maps().shopKey; const got = String(req.get('authorization') || '').replace(/^Bearer /, ''); if (want.length < 24 || got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return res.status(404).json({ error: 'Not found.' }); next(); };
r.get('/areas', lim(120), w(async (req, res) => res.json({ areas: await Z.suggest(String(req.query.q || '')) })));
r.post('/check', lim(60), w(async (req, res) => { const b = req.body || {}; const at = { lat: b.lat == null ? null : Number(b.lat), lng: b.lng == null ? null : Number(b.lng), area: b.area, pin: b.pin }; if ((at.lat != null || at.lng != null) && !G.validPoint(at)) return res.status(400).json({ error: 'That isn’t a real position.' }); res.json(await Z.ask(at, b.subtotal)); }));
r.post('/reserve', fromShop, lim(600), w(async (req, res) => res.json(await Z.reserve(req.body || {}))));
r.post('/attach', fromShop, lim(600), w(async (req, res) => res.json(await Z.attach(req.body || {}))));
module.exports = r;
