# To do

Work agreed on but not started. Move an item into a spec when it starts, and delete it here when it ships.

## Email from raisethatbar.com

Moved into `docs/spec/invite-email.md` §5 (setup) and ADR 0007 on 2026-12-22. Still open after that:

- Firebase Auth emails from the domain: Authentication → Templates → custom domain (DNS verification). Rarely sent today, since sign-in is Google only.
- More emails (for example "your trial ends in 3 days"): a spec each, sent through `functions/src/mail/send.ts`.
