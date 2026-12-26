'use strict';
/* Local server for the admin portal. Needs DATABASE_URL (a local Postgres database; see .env.example). */
const config = require('./config');
const app = require('./app');
const A = require('./auth');
const { ensureSchema } = require('./db');
const PORT = config.app().port;

app.listen(PORT, async () => {
  console.log(`\n  Paramparik Life admin portal (${config.app().env}) → http://localhost:${PORT}/admin/`);
  try {
    await ensureSchema();
    const code = await A.ensureSetupCode();
    if (code && !config.app().setupKey) console.log(`\n  First-time setup: open the admin link, then enter this setup code:  ${code}\n  (It is only needed once, to create the owner account.)\n`);
  } catch (e) { console.error(`\n  Database problem: ${config.redact(e.message)}\n`); }
});
