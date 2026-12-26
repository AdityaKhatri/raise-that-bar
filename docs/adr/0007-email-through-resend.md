# ADR 0007: Email through Resend, from raisethatbar.com

Status: accepted (2026-12-22)

## Context

Invites are links the inviter shares by hand (`docs/spec/subscriptions.md` §3). The user asked for invites by email (`docs/spec/invite-email.md`), and more emails may follow (access ending, weekly summaries). Firebase sends only its own Auth emails; the app signs in with Google only, so those are rarely sent. Sending our own emails needs a provider. The domain's DNS is on Cloudflare, with no mail records yet.

## Decision

- **Provider: Resend**, called from Cloud Functions with one HTTPS request (`fetch`, no SDK, no new dependency), in `functions/src/mail/send.ts`. Its key is the Firebase secret `RESEND_API_KEY`, with sending access only.
- **Domain: raisethatbar.com**, verified in Resend's EU region (the Firestore data is in eur3). SPF, DKIM and the return path are DNS records in Cloudflare; DMARC starts at `p=none`.
- **Sender `noreply@raisethatbar.com`** (no mailbox). **Replies go to `hello@raisethatbar.com`** through Reply-To (or an org's contact email for its invites), received with Cloudflare Email Routing and forwarded to the team's inbox.
- Emails are sent only by functions, never from the browser, and only to an address a signed-in inviter typed, with a daily limit per inviter.

## Alternatives

- **The "Trigger Email from Firestore" extension**: a `mail` collection that functions write to, sent over SMTP. Another moving part (an extension to install and update) and still needs an SMTP provider.
- **Amazon SES**: cheapest at volume, but an AWS account, sandbox approval and more setup for a handful of emails.
- **Postmark, SendGrid**: equivalent for this; Resend's API and Cloudflare DNS setup are the simplest.

## Consequences

- Switching provider means rewriting one file (`send.ts`) and the DNS records.
- The three invite callables bind the secret, so it must exist before functions deploy (`off` until Resend is set up).
- Invites and their emails come from our domain: deliverability depends on SPF, DKIM and DMARC staying correct.
