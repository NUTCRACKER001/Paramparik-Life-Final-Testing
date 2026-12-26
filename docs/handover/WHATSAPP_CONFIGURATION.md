# WhatsApp

The buttons open WhatsApp with a message already written. **A person always presses Send.** There is no WhatsApp account, key or monthly fee, and the system can't know whether a message was sent, delivered or read. It never claims to.

## Numbers (Settings → WhatsApp)

| Setting | Used for |
|---|---|
| Shop number | customers' orders open a chat with this number |
| Number for order sheets | "Send Order to WhatsApp" in the portal. Empty means the shop number |

Digits only, with the country code: `919876543210`. If `BUSINESS_WHATSAPP_NUMBER` is set on the hosting account, it wins over the second one, and the screen says so.

**After changing a number:** place a test order in the shop, and open one order in the portal and press "Send Order to WhatsApp". Both chats must open with the right number.

The closing line of the message is in Settings → Order management. The business name comes from Business profile.

## The order PDF

A link can't attach a file. Download the PDF from the order, then attach it in WhatsApp yourself.

## Changing owner

Use a number the client controls, on a phone they keep. Replace both numbers, remove `BUSINESS_WHATSAPP_NUMBER` if it was set, test, then mark the item in Ownership and handover.

## Sending automatically, later

That needs Meta's WhatsApp Business Platform: a verified business, an approved number, approved message templates, customers' consent, and a price per message. A developer would add it on the server, with its token as an environment variable, and would mark a message "delivered" only when WhatsApp's own signed notification says so.
