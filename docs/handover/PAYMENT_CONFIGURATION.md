# Payments

Customers pay by UPI straight into the business's own account, or choose "pay later". **No payment company is involved**, so there are no fees and no keys, and nothing confirms a payment by itself: a person checks the bank or UPI statement and records it.

## Setting it up (Settings → Payment settings)

1. **UPI ID** and the name customers see. The portal asks you to confirm, because money sent to a wrong ID is hard to get back.
2. **Send ₹1** from another phone and see it arrive in the right bank account. Do this after every change.
3. Choose which ways to pay are offered. At least one always stays on.
4. Add instructions if customers need them, such as "send a screenshot after paying".

Only the owner, or a super admin with "Change UPI and tax settings", can change these. Every change is kept in the section's history.

## Recording a payment

Open the order → Payment → **Record payment** → enter the amount and the UTR or transaction ID **from the bank or UPI statement**, not from the customer's screenshot. The portal then:

- refuses less than the order total
- refuses a transaction ID that is already on another order
- records who did it and when

A UPI order can't be confirmed until it is paid. The owner, or a super admin they allow, can override that. Undoing a recorded payment needs the same permission and a reason.

Refunds: return the money from the bank or UPI app first, then mark the order Refunded with a note. The portal never moves money.

## Who should record payments

Someone who can see the bank or UPI statement. Admin users → "Allow payment verifying", or a super admin with "Record and verify payments". Keep it to as few people as possible.

## Changing owner

1. Replace the UPI ID and the name in Settings, and send ₹1.
2. Review who can record payments.
3. In Ownership and handover, mark the three Payments items Completed, then Verified.

## Tax

Settings → Tax and billing can print one tax rate and a GSTIN on order sheets. Prices always include it. If products have different rates, leave it off and bill from accounting software. An order sheet is not a tax invoice; ask an accountant what the business must issue.

## Adding a payment company later

This needs a developer. Payments are kept apart from the rest of the order (`recordPayment` in `server/lib.js`), and an order becomes paid in only that one place. A gateway would need:

- its keys as environment variables, never as settings
- its signed notification checked on the server before anything is marked paid
- the same rules: full amount, one transaction per order
- refunds and failed payments tested in the gateway's own test mode first
