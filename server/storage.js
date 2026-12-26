'use strict';
/* Where uploaded product photos are kept. Two choices, picked with STORAGE_PROVIDER:
 *   database  the portal.uploads table (the default: nothing to set up, and it is inside every database backup)
 *   s3        a bucket on any S3-compatible service: Neon Object Storage, Cloudflare R2, AWS S3, Backblaze B2 …
 *
 * Visitors always load a photo from /api/uploads/<name> on this portal, whichever store holds it, so the addresses saved
 * on products stay the same when the store changes. While photos are being moved, a photo that isn't in the bucket yet is
 * still served from the database.
 */
const config = require('./config');
const D = require('./pg');

const PREFIX = 'product-photos/';
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const NAME = /^[a-z0-9]+-[a-f0-9]{10}\.(jpg|png|webp)$/;

/* ---------- the two stores: put / get / list, nothing else (there is no delete, on purpose) ---------- */
const database = {
  async put(name, mime, data, by) { await D.run('INSERT INTO portal.uploads(name, mime, data, created_at, by) VALUES(?,?,?,?,?) ON CONFLICT (name) DO NOTHING', [name, mime, data, Date.now(), by || null]); },
  async get(name) { return D.one('SELECT mime, data FROM portal.uploads WHERE name=?', [name]); },
  async list() { return (await D.all('SELECT name, length(data) AS size FROM portal.uploads ORDER BY name')).map((r) => ({ name: r.name, size: Number(r.size) })); }
};
function s3Client(s) { // loaded only when a bucket is used
  const { S3Client } = require('@aws-sdk/client-s3');
  return new S3Client({ region: s.region, endpoint: s.endpoint || undefined, forcePathStyle: !!s.endpoint, credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' });
}
function bucket(s, prefix = PREFIX) {
  const cmd = () => require('@aws-sdk/client-s3'); let client = null; const c = () => (client = client || s3Client(s));
  return {
    async put(name, mime, data) { await c().send(new (cmd().PutObjectCommand)({ Bucket: s.bucket, Key: prefix + name, Body: data, ContentType: mime, ContentLength: data.length })); },
    async get(name) {
      try { const r = await c().send(new (cmd().GetObjectCommand)({ Bucket: s.bucket, Key: prefix + name })); return { mime: r.ContentType || MIME[name.split('.').pop()] || 'application/octet-stream', data: Buffer.from(await r.Body.transformToByteArray()) }; }
      catch (e) { if (e.name === 'NoSuchKey' || (e.$metadata && e.$metadata.httpStatusCode === 404)) return null; throw e; }
    },
    async list() {
      const out = []; let token;
      do {
        const r = await c().send(new (cmd().ListObjectsV2Command)({ Bucket: s.bucket, Prefix: prefix, ContinuationToken: token }));
        for (const o of r.Contents || []) out.push({ name: o.Key.slice(prefix.length), size: Number(o.Size) });
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
      return out;
    }
  };
}
let made = null; let madeFor = '';
function store(provider = config.storage().provider) {
  if (provider === 'database') return database;
  if (provider !== 's3') throw new Error('STORAGE_PROVIDER must be “database” or “s3”.');
  const s = config.storage(); const id = JSON.stringify([s.bucket, s.endpoint, s.region, s.accessKeyId, s.secretAccessKey]);
  if (id !== madeFor) { made = bucket(s); madeFor = id; }
  return made;
}

const put = (name, mime, data, by) => store().put(name, mime, data, by);
async function get(name) {
  const f = await store().get(name); if (f || config.storage().provider === 'database') return f;
  return database.get(name); // not moved to the bucket yet
}
module.exports = { put, get, store, bucket, NAME, MIME };
