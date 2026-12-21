# ADR 0001: Firebase backend for trainer subscriptions

- Status: Accepted
- Date: 2026-12-06
- Deciders: Aditya
- Amended by: [ADR 0005](0005-organizations-of-coaches.md) (clients and the subscription belong to an organization of coaches; organizations have their own name and logo)

## Context

Raise That Bar (formerly Iron Log) is a serverless PWA on GitHub Pages. Storage is IndexedDB with an opt-in backup to a single JSON file in the user's Google Drive `appDataFolder` (GIS token model).

The product is moving to a subscription model:

- An admin (Aditya) adds trainers and personal users and sets their expiry.
- Trainers add trainees, toggle the Workout and Nutrition modules per trainee, and set trainee expiry.
- Access expires for personal users, trainers and trainees.

Access control and expiry cannot be enforced on data that lives only on the user's device or in their own Drive. The app needs a server-side source of truth.

Existing users are anonymous Drive-sync users. We do not know who they are, so they cannot be migrated proactively.

## Decision

1. **Firebase** (Auth, Firestore, Cloud Functions) becomes the backend for all new accounts. Google Sign-In only.
2. **IndexedDB stays** as the local store in every mode. Sync goes through an adapter interface with two implementations: `DriveSync` (legacy) and `FirestoreSync` (accounts).
3. **The `users/{uid}` profile doc is server-written only.** Role, status, trainer link, modules and expiry are set by Cloud Functions using the Admin SDK. Clients can read their own profile but never write it.
4. **Expiry and module access are enforced in Firestore security rules**, not only in the UI. The client mirrors the same logic (`computeAccess`) to show read-only state offline.
5. **The admin role is a Firebase Auth custom claim** (`admin: true`), the same pattern as the 4 Percent Training app. All other roles live in the profile doc, so expiry changes apply without a token refresh. *Superseded by [ADR 0002](0002-admin-role-from-profile.md): admin rights now come from the profile role.*
6. **Legacy mode** keeps existing installs working exactly as today (IndexedDB + Drive, no account). It is behind a `LEGACY_MODE_ENABLED` flag so it can be sunset later. The sunset date is not decided yet.
7. **Legacy claim flow:** a legacy user signs in, lands as `pending`, and keeps using legacy mode until the admin approves them. On approval the app migrates local data to Firestore once.
8. **Payments are manual in v1.** The admin sets expiry dates in the admin panel. No payment gateway.
9. **Single branding** (Raise That Bar) in v1. No per-trainer branding. *Amended by [ADR 0005](0005-organizations-of-coaches.md): clients see their organization's name and logo.*
10. **Trainer client view lives in the main PWA** as a lazy-loaded route that works as a full desktop workspace (bulk planning, charts). **The admin view is a separate Vite entry in the same repo and deploy**, excluded from the PWA manifest and service worker. *Superseded by [ADR 0006](0006-admin-view-inside-the-app.md): the admin view is a lazy view inside the app, on a memory-only Firestore instance.*
11. **Invites are shareable links bound to a single-use, expiring token**, not to an email. No email sending in v1.
12. **Body data (weight, measurements, height) is written only by the user.** Calorie and macro targets are versioned by effective date; a trainee sets their own until the trainer sets one, after which the trainer's target is locked for the trainee.

## Access rules (summary)

| Role | Can write while | After expiry |
| --- | --- | --- |
| Admin | Always | N/A |
| Personal | `now < expiresAt + 7 days` (grace chosen by Aditya) | Read-only, history visible |
| Trainer | `now < expiresAt` | Read-only; dashboard view only; trainees also go read-only |
| Trainee | `now < min(own expiresAt, trainer expiresAt)` and trainer is active | Read-only |

*Superseded by [ADR 0003](0003-free-trial-and-trainee-grace.md): trainees get the 7-day grace too, and self-signups start a 14-day free trial (no grace) instead of waiting as pending.*

- Module toggles are layered: admin sets `planModules` per trainer; trainer sets `modules` per trainee within that.
- Trainer seat limit is set per trainer by the admin. Pending invites count toward seats.
- A trainee has exactly one trainer (*amended by [ADR 0005](0005-organizations-of-coaches.md): one organization, whose coaches all coach them*). If they leave or are removed, their data stays with them and they become a `personal` user with status `pending` until the admin approves.
- Trainers can view trainee logs, assign programs, set nutrition targets and comment on sessions.
- A user's data is readable only by the user and their current trainer. A trainer link is only created when the user accepts an invite, and access ends when the link is removed.
- The admin can read profiles through the app but not user data. The Firebase console still gives the project owner technical access; this is mitigated with audit logs and disclosure, not encryption, in v1.

## Considered Options

- **Keep Drive as the only store.** Rejected: `appDataFolder` cannot be shared, so trainers could never read trainee data, and expiry could only be enforced in the client.
- **Drive sync target for personal users, Firestore for trainees.** Rejected for new accounts: two sync paths to maintain, and expiry not enforceable. Kept only for legacy users.
- **Firestore SDK offline cache instead of IndexedDB.** Rejected for now: the app's data layer is already IndexedDB, and legacy mode needs it regardless.
- **Cloudflare Worker for privileged writes instead of Cloud Functions.** Possible (the Worker already exists), but it means hand-verifying Firebase ID tokens and managing a service account key. Cloud Functions are simpler. Note: Cloud Functions require the Firebase Blaze (pay-as-you-go) plan.
- **Roles in custom claims.** Rejected for everything except admin: claims only update on token refresh, which makes expiry changes lag.

## Consequences

- Needs a Firebase project on the Blaze plan.
- The Drive OAuth client (`VITE_GOOGLE_CLIENT_ID`) must stay the same. The `appDataFolder` is tied to the Google Cloud project that created it; a different client would not see existing backups.
- Two sync implementations exist until legacy mode is sunset.
- Rules use `get()` on the owner's profile and, for trainees, the trainer's profile on each write. This adds document reads per write.
- 4 Percent Training is expected to move onto this platform later as one trainer. Its own branding is deferred.
