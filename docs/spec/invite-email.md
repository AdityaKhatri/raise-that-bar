# Invites by email

Status: specified and built (2026-12-22), behind the `RESEND_API_KEY` secret: until it is set, invites work as before and no email is sent.

Asked for by the user: "Let's do an invite by email feature next. Start setting up the functions, have redirection from email to app." The provider is decided in `docs/adr/0007-email-through-resend.md`.

## 1. What changes for the inviter

Every invite form already takes an optional email (`emailHint`, spec `subscriptions.md` §3): the coach's client invite, the manager's coach invite (Team screen), and the admin's personal and coach invites. With an email entered, the invite is now also emailed to that address. The label says so: "Their Google email (optional): we email them the invite, and they also find it in the app after signing in with it."

After creating, the link screen (`InviteLink`) shows the link and QR code as before, plus one line:
- "Emailed to asha@example.com." when it went out;
- "Couldn't email it: <reason>. Share the link instead." when it didn't. The invite exists either way: only the email failed.

No email without an address, and no other change to invites: tokens, expiry, single use and seats are as before.

## 2. The email

From `Raise That Bar <noreply@raisethatbar.com>` (`MAIL_FROM`). Reply-To: the org's contact email for invites into a team when it has one, else `hello@raisethatbar.com` (`MAIL_REPLY_TO`). The inviter's own address is never shown.

| Invite | Subject |
|---|---|
| Client into a team | {inviter} invited you to {team} on Raise That Bar |
| Coach into a team | {inviter} invited you to coach with {team} on Raise That Bar |
| Personal (admin) | You're invited to Raise That Bar |

Look: the brand's colours (ink `#0C0B0A`, cream, red `#FF2D55`, from `public/icons/rtb-*.svg`). A dark header with the wordmark, a thin red rule, then on white: a headline ("Join {team}", "Coach with {team}", "Welcome to Raise That Bar"), the body below, and a centred footer under the card. All styles inline (email clients drop stylesheets).

Invites into a team show the team above the headline: its logo (else its initials on ink, like the app's `OrgLogo`), its name and "Invited by {inviter}". The team's logo is a data URL on the org doc, which email clients don't show, so it goes inside the email as an inline attachment (`cid:team-logo`, `inlineImageFromDataUrl`). Uploads are square WebP (or PNG); Outlook on Windows doesn't show WebP and shows the empty box.

The logo is `public/email/wordmark.png` (2×, rendered from `rtb-wordmark-horizontal.svg`: email clients don't show SVG), loaded from `<APP_URL>/email/wordmark.png`, so it ships with the app. With images blocked, its alt text "Raise That Bar" shows in cream on the dark header.

Body (HTML and plain text, the same words; the text starts with the headline):
1. One line on who and what: "{inviter} invited you to join {team} as a client. Your coaches will plan your workouts and follow your progress." (coach: "…to coach with {team}."; personal: "You've been given access to Raise That Bar to plan workouts and track your food and training.")
2. What it includes, for clients and personal users: "Includes: workouts and nutrition" (the invite's modules), and "Access until 31 Mar 2027".
3. A button **Accept invite** with the link, and the link written out at the bottom of the card ("Button not working? Open this link:").
4. "Sign in with Google. Using asha@example.com makes it easiest: the invite also waits in the app for that account." (the address it was sent to).
5. "This link works once, until 29 Dec." (the link's expiry, in the inviter's terms: day and month).
6. Footer: "You got this because {inviter} entered your email address in Raise That Bar. Not expecting it? Ignore this email and nothing happens."

Names come from users (coach names, team names), so every value is HTML-escaped. No images but the logo, no tracking pixels, no link tracking. A `List-Unsubscribe` header is not needed: these are one-off messages a person asked for.

The template is pure (`functions/src/shared/inviteEmail.ts`, unit-tested in `src/lib/inviteEmail.test.ts`).

## 3. From the email to the app

The button links to `<APP_URL>/#invite=<inviteId>.<token>`, the same link as today. `APP_URL` is server config (`https://app.raisethatbar.com`), never taken from the caller: a caller-supplied origin would let anyone send links to another site from our domain.

- The token sits in the fragment, so it is never sent to GitHub Pages or to link scanners that fetch the page.
- `main.tsx` keeps the invite (`captureInviteFromUrl`) before anything reads the URL; after Google sign-in, `AuthGate` shows the accept screen.
- On an iPhone, a link from Mail opens Safari, not the Home Screen app, and the two keep separate storage. Accepting in Safari works (the account is what matters); and because the invite carries the email it was sent to, the Home Screen app also lists it on the pending screen (`listMyInvites`) after signing in with that Google account.

## 4. Server

- `adminInvite`, `trainerInvite` and `orgInviteCoach` take `sendEmail?: boolean`. With `sendEmail: true` and an `emailHint`, after the invite is committed (never inside the transaction, which can retry), they send it and return `{ inviteId, token, linkExpiresAt, emailed: boolean, emailError?: string }`. Without `sendEmail`, nothing changes (older app versions keep working).
- `functions/src/mail/send.ts`: `sendMail({ to, subject, html, text, replyTo, tag })`, one HTTPS call to the Resend API with `fetch` (no new dependency). Returns `{ ok: true }` or `{ ok: false, error }` with a short reason; never throws.
  - The emulators send nothing: they log the email and count it as sent.
  - `RESEND_API_KEY` set to `off` (or missing in the emulators) means "not set up yet": `emailError` "Email isn't set up yet."
- **Daily limit per inviter**: at most 30 invite emails a day per uid (`mailQuota/{uid}`: `{ date, count }`, UTC day, written only by functions; admins have none). Over it: `emailError` "You've sent the most invite emails for today. Share the link instead." The invite is still created. Keeps a compromised or careless account from using the domain to spam.
- Config (`functions/.env`, committed, not secret): `APP_URL`, `MAIL_FROM`, `MAIL_REPLY_TO`. Secret: `RESEND_API_KEY` (`firebase functions:secrets:set RESEND_API_KEY`). The three callables bind the secret, so it must exist before functions deploy (set it to `off` until the provider is ready).
- Rules: `mailQuota` denies every client read and write.

## 5. Setup (by hand, once)

1. Receiving `hello@raisethatbar.com`: Cloudflare Email Routing (the domain's DNS is on Cloudflare) forwarding to the team's inbox.
2. Sending: verify `raisethatbar.com` in Resend (EU region), with its DKIM, SPF and return-path records in Cloudflare DNS.
3. DMARC at `_dmarc.raisethatbar.com`, starting with `p=none`.
4. A Resend API key with sending access only, set as the `RESEND_API_KEY` secret; deploy functions, then the app.

Locally, `functions/.secret.local` (gitignored) with `RESEND_API_KEY=off` stops the emulator asking Secret Manager for it; it works without, with a warning.

## 6. Tests

- Unit: the template (subjects, escaping, link, expiry line, Reply-To choice).
- Emulators: `trainerInvite` with `sendEmail` returns `emailed: true`; without an email, nothing is sent; past the daily limit the invite is created and `emailed: false`; rules deny `mailQuota`.
