'use strict';
/* Optional email, through any SMTP provider (Gmail, Google Workspace, Zoho, Amazon SES, Brevo …). Set SMTP_HOST / SMTP_PORT /
   SMTP_USER / SMTP_PASS / SMTP_FROM to turn it on; changing provider is only a change of those settings.
   Without SMTP the message is printed in the server console instead (local only), and the owner can also
   generate a reset link from Admin users, or run `npm run reset-password`. */
const config = require('./config');
let nodemailer = null; try { nodemailer = require('nodemailer'); } catch (e) { /* optional */ }
const configured = () => !!(config.mail().host && nodemailer);
let transport = null;
function getTransport() {
  if (transport) return transport;
  const m = config.mail();
  transport = nodemailer.createTransport({
    host: m.host, port: m.port, secure: m.secure,
    // never send the password (or a reset link) over a connection that isn't encrypted; only a mail server on this same computer is exempt
    requireTLS: !m.secure && (!!m.user || !config.isLocalHost(m.host.toLowerCase())),
    auth: m.user ? { user: m.user, pass: m.pass } : undefined,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 // a wrong address fails in seconds, not minutes
  });
  return transport;
}
async function send({ to, subject, text }) {
  if (!configured()) {
    // On a hosted server the logs aren't private enough for reset links or temporary passwords: print only that mail is off.
    if (config.app().onVercel || config.app().env === 'production') console.log(`[mail not configured] message to ${config.maskEmail(to)} not sent: ${subject}`);
    else console.log(`\n[mail not configured] To: ${to}\nSubject: ${subject}\n${text}\n`);
    return { sent: false };
  }
  try { await getTransport().sendMail({ from: config.mail().from, to, subject, text }); return { sent: true }; }
  catch (e) { const why = config.redact(e.message).split(String(to)).join(config.maskEmail(to)); console.error('[mail error]', why); return { sent: false, error: why }; }
}
// Connects and signs in without sending anything (npm run mail:check).
const verify = () => getTransport().verify();
const close = () => { if (transport) transport.close(); transport = null; };
module.exports = { send, verify, close, configured };
