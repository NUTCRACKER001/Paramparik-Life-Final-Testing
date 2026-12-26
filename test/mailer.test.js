'use strict';
/* The SMTP password must never leave this server unencrypted: if a mail server doesn't offer STARTTLS, nothing is sent. */
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

test('no STARTTLS on the mail server: the password and the message are never sent', async () => {
  const seen = [];
  const srv = net.createServer((c) => {
    c.setEncoding('utf8'); c.on('error', () => {}); c.write('220 test ESMTP\r\n');
    c.on('data', (d) => { for (const l of d.split('\r\n').filter(Boolean)) {
      seen.push(l);
      if (/^EHLO/i.test(l)) c.write('250-test\r\n250 AUTH PLAIN LOGIN\r\n'); // offers sign-in, but no STARTTLS
      else if (/^STARTTLS/i.test(l)) c.write('502 not supported\r\n');
      else if (/^QUIT/i.test(l)) c.end('221 bye\r\n');
      else c.write('250 ok\r\n');
    } });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const keep = { ...process.env }; const err = console.error; const logged = [];
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(srv.address().port), SMTP_USER: 'sender@example.test', SMTP_PASS: 'made-up-test-password' }); delete process.env.SMTP_SECURE;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    delete require.cache[require.resolve('../server/mailer')];
    const out = await require('../server/mailer').send({ to: 'someone@example.test', subject: 'Hello', text: 'https://portal.example.test/reset?token=abc' });
    assert.equal(out.sent, false);
    assert.ok(!seen.some((l) => /^(AUTH|MAIL|RCPT|DATA)/i.test(l)), 'nothing is sent after the greeting');
    assert.equal(logged.length, 1); assert.doesNotMatch(logged[0], /made-up-test-password|token=/);
  } finally {
    console.error = err; for (const k of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_SECURE']) { if (k in keep) process.env[k] = keep[k]; else delete process.env[k]; }
    delete require.cache[require.resolve('../server/mailer')]; srv.close();
  }
});
