'use strict';
/* The handover guides: all there, links work, commands and settings they mention exist, and nothing personal or secret is in them. */
const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
const root = path.join(__dirname, '..'); const dir = path.join(root, 'docs', 'handover'); const read = (f) => fs.readFileSync(f, 'utf8');
const files = ['PROJECT_ARCHITECTURE', 'CLIENT_OWNERSHIP_TRANSFER', 'DEPLOYMENT_GUIDE', 'DATABASE_SETUP', 'DATABASE_BACKUP_RESTORE', 'ENVIRONMENT_VARIABLES', 'SMTP_CONFIGURATION', 'PAYMENT_CONFIGURATION', 'WHATSAPP_CONFIGURATION', 'ADMIN_USER_GUIDE', 'SECURITY_GUIDE', 'TROUBLESHOOTING', 'MAINTENANCE_GUIDE', 'NEW_CLIENT_SETUP', 'PRODUCTION_RELEASE_CHECKLIST', 'STORAGE_MIGRATION'].map((f) => path.join(dir, `${f}.md`));
test('links, commands and settings in the guides exist', () => {
  const scripts = JSON.parse(read(path.join(root, 'package.json'))).scripts; const env = read(path.join(root, '.env.example'));
  for (const f of [...files, path.join(root, 'README.md')]) { const s = read(f); const n = path.basename(f);
    for (const m of s.matchAll(/\]\((?!https?:)([^)#]+)[^)]*\)/g)) assert.ok(fs.existsSync(path.resolve(path.dirname(f), m[1])), `${n}: ${m[1]}`);
    for (const m of s.matchAll(/npm run (?:-s )?([a-z][a-z:-]*)/g)) assert.ok(scripts[m[1]], `${n}: npm run ${m[1]}`);
    for (const m of s.matchAll(/`((?:SMTP|STORAGE|BACKUP|SOURCE|TARGET|RESTORE)_[A-Z0-9_]*[A-Z0-9])`/g)) assert.match(env, new RegExp(`^${m[1]}=`, 'm'), `${n}: ${m[1]}`); }
});
test('no personal account, account id or secret is in the guides or the example settings', () => { for (const f of [...files, path.join(root, '.env.example'), path.join(root, 'README.md')]) assert.doesNotMatch(read(f), /@gmail\.com|sharukh|shahrukh|pixelcrown|zarhaan|polished-surf|org-[a-z]+-[a-z]+-\d|prj_|team_[A-Za-z0-9]{8}|npg_|@ep-[a-z]/i, path.basename(f)); });
test('the handover list in the portal points at real guides, and the example settings file is valid', () => {
  for (const i of require('../server/ops').ITEMS) assert.ok(fs.existsSync(path.join(dir, `${i.guide}.md`)), i.guide);
  const S = require('../server/settings'); const j = JSON.parse(read(path.join(dir, 'client-settings.example.json'))); const out = {}; for (const [k, v] of Object.entries(j.settings)) { assert.ok(S.BY_KEY[k], k); const p = S.parse(S.BY_KEY[k], v); assert.ok(!p.error, `${k}: ${p.error}`); out[k] = p.value; } assert.deepEqual(S.checkTogether({ ...S.DEFAULTS, ...out }), {});
});
