'use strict';
/* Business settings as a file: to set up a new client quickly, or to keep a copy.
     npm run settings -- export client.json     write the current settings to a file
     npm run settings -- check client.json      say what is wrong with a file (no database needed)
     npm run settings -- import client.json     show what would change
     npm run settings -- import client.json --apply
   Server secrets are never in this file: they aren't settings. A remote database needs APP_ENV=production. */
const fs = require('fs'); const path = require('path'); const T = require('./lib/tools'); const S = require('../server/settings'); const { config, fail } = T;
const readFile = (f) => { let j; try { j = JSON.parse(fs.readFileSync(path.resolve(f || ''), 'utf8')); } catch (e) { throw fail('That file can’t be read as settings. Start from docs/handover/client-settings.example.json.'); } if (!j || typeof j.settings !== 'object') throw fail('The file needs a "settings" part.'); return j.settings; };
function check(values, base) { const clean = {}; const bad = []; for (const [k, v] of Object.entries(values)) { const f = S.BY_KEY[k]; if (!f) { bad.push(`${k}: there is no such setting`); continue; } const p = S.parse(f, v); if (p.error) bad.push(`${k} (${f.l}): ${p.error}`); else clean[k] = p.value; } for (const [k, m] of Object.entries(S.checkTogether({ ...base, ...clean }))) bad.push(`${k} (${S.BY_KEY[k].l}): ${m}`); return { clean, bad }; }
T.main(async () => {
  const a = T.args(); const [cmd, file] = a._; if (!['export', 'check', 'import'].includes(cmd) || !file) throw fail('Use: export, check or import, and a file name.');
  if (cmd === 'check') { const { bad, clean } = check(readFile(file), S.DEFAULTS); bad.forEach((b) => console.log(`  - ${b}`)); console.log(bad.length ? `  ${bad.length} to fix.` : `  Good: ${Object.keys(clean).length} settings.`); return bad.length ? 1 : 0; }
  const d = config.database(); if (d.code) throw fail(config.DB_MESSAGES[d.code]); const DB = require('../server/db');
  try {
    await DB.ensureSchema(); const now = await DB.getSettings(); console.log(`\n  ${config.envName()} database: ${T.label(d.url)}`);
    if (cmd === 'export') { const p = path.resolve(file); fs.writeFileSync(p, JSON.stringify({ about: 'Business settings. No passwords or keys belong here.', settings: Object.fromEntries(S.FIELDS.map((f) => [f.k, f.t === 'bool' ? now[f.k] === '1' : now[f.k]])) }, null, 2) + '\n', { flag: 'wx' }); console.log(`  Written: ${p}`); return 0; }
    const { clean, bad } = check(readFile(file), now); if (bad.length) { bad.forEach((b) => console.log(`  - ${b}`)); throw fail('Nothing was changed. Fix these first.'); } const diff = Object.keys(clean).filter((k) => clean[k] !== now[k]); diff.forEach((k) => console.log(`  ${S.BY_KEY[k].l}: ${now[k] || '(empty)'} → ${clean[k] || '(empty)'}`));
    if (!diff.length) console.log('  Nothing would change.'); else if (!a.apply) console.log('  Nothing was changed. Add --apply to save these.'); else { await DB.saveSettings(clean, 'Setup file'); console.log(`  Saved ${diff.length}.`); } return 0;
  } finally { await DB.D.end(); }
});
