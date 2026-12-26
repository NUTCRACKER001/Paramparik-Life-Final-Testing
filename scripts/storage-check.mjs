// Checks the Neon Object Storage bucket end to end: uploads a small text file, lists the bucket, reads the file back.
// Run: npm run storage:check   (reads the AWS_* storage settings from .env.local; prints no credentials)
import { Files } from 'files-sdk';
import { neon } from 'files-sdk/neon';

const need = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_ENDPOINT_URL_S3', 'AWS_REGION'];
const missing = need.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing ${missing.join(', ')}. Run "neon deploy" (or "neon env pull") to write them into .env.local.`);
  process.exit(1);
}

const bucket = process.env.STORAGE_BUCKET || 'uploads';
const files = new Files({ adapter: neon({ bucket }) }); // endpoint, region and credentials come from the AWS_* settings
const now = new Date().toISOString();
const key = `checks/hello-${now.replace(/[:.]/g, '-')}.txt`;
const text = `Hello from the Paramparik Life admin portal.\nUploaded ${now} to the "${bucket}" bucket on Neon Object Storage.\n`;

const up = await files.upload(key, text, { contentType: 'text/plain; charset=utf-8' });
console.log(`1. Uploaded   ${bucket}/${up.key}  (${up.size ?? Buffer.byteLength(text)} bytes, ${up.contentType})`);

const page = await files.list({ prefix: 'checks/' });
console.log(`2. Listed     ${bucket}/checks/  → ${page.items.length} file(s)`);
for (const f of page.items) console.log(`              - ${f.key}  ${f.size} bytes${f.lastModified ? `  ${new Date(f.lastModified).toISOString()}` : ''}`);
if (!page.items.some((f) => f.key === key)) throw new Error('The uploaded file is not in the listing.');

const back = await files.download(key);
const got = await back.text();
console.log(`3. Read back  ${bucket}/${key}  (${back.size} bytes, ${back.contentType})`);
console.log('   ----- contents -----');
console.log(got.replace(/^/gm, '   ').trimEnd());
console.log('   --------------------');
if (got !== text) throw new Error('What came back differs from what was uploaded.');
console.log('OK: the file uploaded, appears in the listing, and reads back byte for byte.');
