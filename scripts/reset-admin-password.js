'use strict';
/* Last-resort recovery:  APP_ENV=production DATABASE_URL=... PUBLIC_URL=... npm run reset-password -- you@example.com
   Prints a one-time reset link (valid 30 minutes). Needs the database connection string, so only someone with it can run it. */
const config = require('../server/config');
const A = require('../server/auth');
const { D, ensureSchema } = require('../server/db');
(async () => {
  const email = (process.argv[2] || '').trim().toLowerCase();
  if (!email) { console.log('Usage: npm run reset-password -- admin@example.com'); process.exit(1); }
  await ensureSchema();
  const a = await D.one('SELECT * FROM portal.admins WHERE lower(email)=?', [email]);
  if (!a) { console.log('No admin with that email.'); await D.end(); process.exit(1); }
  await D.run('UPDATE portal.admins SET active=1, failed_attempts=0, locked_until=0 WHERE id=?', [a.id]);
  const t = await A.createResetToken(a.id);
  console.log(`\nOpen this link within 30 minutes to choose a new password:\n${config.app().publicUrl || 'http://localhost:' + config.app().port}/admin/#/reset?token=${t}\n`);
  await D.end();
})().catch(async (e) => { console.error(config.redact(e.message)); await D.end(); process.exit(1); });
