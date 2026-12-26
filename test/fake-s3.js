'use strict';
/* A tiny in-memory stand-in for an S3-compatible service: put, get and list, enough to test the real client against. */
const http = require('http');
module.exports = async function fakeS3() {
  const files = new Map(); const calls = []; const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); const [, bucket, ...k] = decodeURIComponent(u.pathname).split('/'); const key = k.join('/'); calls.push(q.method); const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => {
    if (!/^AWS4-HMAC-SHA256/.test(q.headers.authorization || '')) { r.writeHead(403); return r.end(); } if (bucket !== 'photos') { r.writeHead(404, { 'content-type': 'application/xml' }); return r.end('<Error><Code>NoSuchBucket</Code></Error>'); }
    if (q.method === 'PUT') { files.set(key, { type: q.headers['content-type'], data: Buffer.concat(b) }); r.writeHead(200, { etag: '"1"' }); return r.end(); }
    if (q.method === 'GET' && !key) { const p = u.searchParams.get('prefix') || ''; const all = [...files.keys()].filter((n) => n.startsWith(p)).sort(); const at = Number(u.searchParams.get('continuation-token') || 0); const page = all.slice(at, at + 2); const more = at + 2 < all.length; r.writeHead(200, { 'content-type': 'application/xml' }); return r.end(`<?xml version="1.0"?><ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${at + 2}</NextContinuationToken>` : ''}${page.map((n) => `<Contents><Key>${x(n)}</Key><Size>${files.get(n).data.length}</Size></Contents>`).join('')}</ListBucketResult>`); }
    if (q.method === 'GET') { const f = files.get(key); if (!f) { r.writeHead(404, { 'content-type': 'application/xml' }); return r.end('<Error><Code>NoSuchKey</Code></Error>'); } r.writeHead(200, { 'content-type': f.type, 'content-length': f.data.length }); return r.end(f.data); }
    r.writeHead(405); r.end(); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { files, calls, env: { STORAGE_PROVIDER: 's3', STORAGE_BUCKET: 'photos', STORAGE_ENDPOINT: `http://127.0.0.1:${srv.address().port}`, STORAGE_REGION: 'test', STORAGE_ACCESS_KEY_ID: 'id', STORAGE_SECRET_ACCESS_KEY: 'made-up-secret' }, close: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }) };
};
