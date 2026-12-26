'use strict';
/* Tests the email settings. Run it after changing provider.
     npm run mail:check                         connects, encrypts and signs in; sends nothing
     npm run mail:check -- --to you@example.com also sends one short test message */
const T = require('./lib/tools'); const mailer = require('../server/mailer'); const { config, fail } = T;
T.main(async () => {
  T.loadEnvFile(process.env.MAIL_ENV_FILE || '.env.mail'); const m = config.mail(); if (!mailer.configured()) throw fail('Email is off: SMTP_HOST isn’t set.');
  console.log(`\n  server ${m.host}:${m.port}, ${m.secure ? 'TLS' : 'STARTTLS required'}, signing in: ${m.user ? 'yes' : 'no'}`);
  try { await mailer.verify(); console.log('  ok: connected, encrypted and signed in'); const to = T.args().to;
    if (to && to !== true) { const r = await mailer.send({ to, subject: 'Paramparik Life admin: test email', text: 'This is a test. If you can read it, password-reset and invitation emails will work.' }); if (!r.sent) throw fail(`Not sent: ${r.error}`); console.log(`  ok: the server accepted a test message to ${config.maskEmail(to)}. Check it arrives, and isn’t in Spam.`); }
  } finally { mailer.close(); }
});
