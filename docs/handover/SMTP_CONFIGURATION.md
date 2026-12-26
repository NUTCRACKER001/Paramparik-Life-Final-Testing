# Email (SMTP)

The portal sends password-reset links, staff invitations and, if switched on in Settings → Notifications, short notes to the business about new or held orders. Those notes never contain customer details. It works with any SMTP provider. Order messages go through WhatsApp, not email.

## Settings

| Variable | Meaning |
|---|---|
| `SMTP_HOST` | the provider's mail server. Email is off when this is empty |
| `SMTP_PORT` | `587` for STARTTLS (recommended) or `465` for TLS |
| `SMTP_USER` | the sign-in name the provider gives |
| `SMTP_PASS` | the provider's SMTP or app password, never a normal mailbox password |
| `SMTP_FROM` | the sender people see: `Paramparik Life <orders@your-domain>` |

`SMTP_SECURE=true` is only for a provider that needs TLS from the start on an unusual port. The older name `MAIL_FROM` still works if `SMTP_FROM` is empty.

**Encryption can't be switched off.** If the mail server doesn't offer it, or its certificate isn't valid, nothing is sent.

The mail server and password are set on the hosting account and can't be seen or changed in the portal. Settings → Email shows whether email is on and can test the connection; the signature is set there.

## Moving from Gmail to a business address

Gmail is fine for a few resets a week. A business address (`orders@your-domain`) looks right to staff and stays with the business.

1. The client opens an account with an email provider (for example Google Workspace, Zoho Mail, Microsoft 365, Amazon SES or Brevo) and adds the domain.
2. Create the `SPF`, `DKIM` and `DMARC` records the provider shows, at the domain registrar. Without them, messages often land in Spam.
3. Make an SMTP or app password with the provider.
4. Put the five values in a private `.env.mail` file on a computer, and test them there first:

   ```
   npm run mail:check                            # connects and signs in; sends nothing
   npm run mail:check -- --to you@your-domain    # sends one test message
   ```

5. Set the same values in the portal's Vercel project (Production) and redeploy. Delete `.env.mail`.
6. On the sign-in page, use "Forgot password?" for your own account and check that the email arrives.
7. Remove the old Gmail app password in that Google account.

**Going back:** put the old five values back and redeploy.

## If email doesn't arrive

The "Forgot password?" page always gives the same answer, so nobody can find out which addresses have accounts. The real reason is in the project's Logs, as `[mail error] …`. Passwords, links and full addresses never appear there.

| The log says | Usually means |
|---|---|
| `Invalid login` or `535` | wrong `SMTP_USER` or `SMTP_PASS`, or a normal password was used |
| `Error upgrading connection with STARTTLS` | wrong port or server |
| `self-signed certificate` or another certificate message | wrong server name |
| `Connection timeout` | wrong `SMTP_HOST` or port |
| `recipients were rejected` | the address doesn't exist, or the provider hasn't approved the sender yet |
| `[mail not configured]` | `SMTP_HOST` isn't set in **this** deployment. Redeploy after changing settings |
| nothing | the provider accepted it. Check Spam, then the provider's own log |

While email is down, the owner can still make a reset link in Admin users.
