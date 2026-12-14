# ADR 0002: Admin rights come from the profile role

- Status: Accepted
- Date: 2026-12-10
- Deciders: Aditya
- Supersedes: decision 5 of [ADR 0001](0001-firebase-multi-tenant-subscriptions.md) (admin role as a custom claim)

## Context and Problem Statement

ADR 0001 made the admin role a Firebase Auth custom claim (`admin: true`), while every other role lives in the `users/{uid}` profile doc. The admin's profile also carries `role: 'admin'`, which `computeAccess` uses to treat the account as always active with no expiry.

That leaves two markers for one role, with nothing keeping them in step. In practice the first admin set `role: 'admin'` on their profile in the Firestore console and could use the app, but the admin page, rules and functions still refused them, because only the claim was checked. The console cannot set custom claims; that needs the Admin SDK and a service account key, and the claim only reaches the client after a token refresh.

## Considered Options

- **A. Keep the custom claim** as the source of admin rights (ADR 0001 as written).
- **B. Profile role only**: rules, functions and the admin page check `role == 'admin'` and `status == 'active'` on the caller's own profile.
- **C. Profile role, claim synced from it**: a Cloud Function trigger copies the role into the claim whenever the profile changes; rules keep checking the claim.

## Decision Outcome

Chosen: **B**, because it gives one source of truth that the project owner can change in the console, applies immediately, and is as secure as the claim: profiles are written only by Cloud Functions (which cannot grant `admin`) and by the project owner in the console, so a client can never make itself admin.

The custom claim and `scripts/set-admin.ts` stay in place but nothing checks the claim. Syncing the claim from the role (option C) is a follow-up, listed in the spec's open items.

## Consequences

- Good: one place to grant or revoke admin; a console edit takes effect at once, without a key file or a token refresh.
- Good: a disabled admin profile loses admin rights straight away.
- Bad: every admin check costs one Firestore read of the caller's profile (in rules via `get()`, in functions via the Admin SDK). Negligible at current scale.
- Bad: the claim can now disagree with the role. Harmless while nothing reads it, but it must not be trusted anywhere until option C is built.
- Revisit if: admin checks become frequent enough for the extra reads to matter, or something needs the role inside the ID token (then build option C).
