# Release checklist

Sections 1 to 6 are for the first launch, with the client. Don't launch with an empty box in sections 1 to 4. Section 7 is for every release after that.

## 1. Accounts and ownership

- [ ] Vercel (paid plan), Neon (paid plan), GitHub, domain and email are in the client's name, on the client's card
- [ ] Two-step sign-in is on for each
- [ ] Both Vercel projects deploy from `main` in the client's GitHub repos, and the live version is the one in GitHub

## 2. Settings

- [ ] `npm run handover:check`, with the live settings and `APP_ENV=production`, shows no STOP lines
- [ ] `DATABASE_URL` is the same in both projects
- [ ] `PUBLIC_URL` and `SHOP_URL` are the new `https://` addresses
- [ ] Preview deployments don't have the live `DATABASE_URL`

## 3. Data

- [ ] A backup from today passes `npm run backup -- test-restore`
- [ ] If the database moved: `npm run db:after` said "Safe to switch over"
- [ ] `npm run photos` says every address opens
- [ ] Neon's daily backup schedule is on, and the encrypted daily copy has run by itself at least once
- [ ] The client has the backup key, stored apart from the backups

## 4. The shop's real details

- [ ] Stock numbers are real counts. The starter catalogue gave every size 25
- [ ] Prices, MRP and product descriptions are checked by the client
- [ ] Name, logo, colours and contact details in Settings are the client's
- [ ] If there is more than one shop: branches have map positions, their own counted stock, and are switched on
- [ ] UPI ID: pay ₹1 to it and confirm it arrives in the client's bank account
- [ ] WhatsApp numbers, delivery charge, free-delivery limit, address, hours and social links are right
- [ ] Privacy, refund and terms pages are filled in and approved by the client
- [ ] Any legal details a food and personal-care seller in India must show (such as FSSAI and GST numbers) have been confirmed by the client with their adviser

## 5. Try it for real, on a phone and a computer

- [ ] Both addresses open with a padlock
- [ ] Order as a customer: product → size → checkout → WhatsApp and UPI open with the right number and amount
- [ ] The order appears in the portal with the right items, sizes and total
- [ ] Record the payment, prepare, pack, dispatch and deliver it. Stock goes down once
- [ ] Cancel a second test order. Its stock comes back
- [ ] Download the order PDF and open the WhatsApp message
- [ ] "Forgot password?" and a staff invitation both arrive by email
- [ ] With branches on: an order goes to the nearest branch that has everything, and one that nobody can fill is held
- [ ] A `staff` account can only see and prepare orders
- [ ] An `admin` account can't open Admin users or change Settings
- [ ] Mark or cancel the test orders so they don't count as sales

## 6. Closing the handover

- [ ] The client is the only owner in the portal
- [ ] Every secret in [SECURITY_GUIDE.md](SECURITY_GUIDE.md) has been replaced, and the extra doors are closed
- [ ] Uptime alerts reach the client and the maintainer. Test one
- [ ] The maintenance agreement is signed, or the client has declined it in writing
- [ ] The client knows where these guides are

## 7. Every later release

- [ ] Tests pass, and the preview was tried
- [ ] The owner has agreed to the release
- [ ] A backup from today exists if the release changes the database
- [ ] Merged into `main`; both sites' `/api/health` are fine; the health page shows the new version
- [ ] One test order placed and cancelled
- [ ] Written in the maintenance history

## If a launch or release goes wrong

Undo only the part that failed: roll back the deployment ([DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)), the database address ([DATABASE_SETUP.md](DATABASE_SETUP.md)) or the DNS record. Keep the old accounts and database running for 30 days after launch.
