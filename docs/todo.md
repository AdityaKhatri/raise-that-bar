# To do

Work agreed on but not started. Move an item into a spec when it starts, and delete it here when it ships.

## Email from raisethatbar.com

Added 2026-12-21. Needed before any email feature (invites by email, "your trial ends in 3 days").

- Sender `noreply@raisethatbar.com`: no mailbox, only DNS. Add SPF, DKIM and DMARC records for the sending provider.
- Firebase Auth emails from the domain: Authentication → Templates → custom domain (DNS verification). Rarely sent today, since sign-in is Google only.
- Pick a sending provider (Resend, Postmark, SendGrid, Amazon SES) or the "Trigger Email from Firestore" extension; send from Cloud Functions.
- Replies: set Reply-To to a read address (`hello@raisethatbar.com`), forwarded to the team's inbox (Cloudflare Email Routing or similar). No paid mailbox needed.
- Then write the spec for which emails the app sends.
