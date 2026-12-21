# ADR 0006: The admin view lives inside the app

- Status: Accepted
- Date: 2026-12-21
- Deciders: Aditya
- Supersedes: the admin half of decision 10 of [ADR 0001](0001-firebase-multi-tenant-subscriptions.md) ("The admin view is a separate Vite entry … excluded from the PWA manifest and service worker")

## Context and Problem Statement

ADR 0001 put the admin view on its own page, `/admin/`: a second Vite input with its own sign-in, a memory-only Firestore cache and no service worker, so that no other user's profile is ever stored on a device.

The admin also uses the app, so in practice they keep two places open, sign in twice and get two layouts: the page is desktop-only and cannot be used from a phone. Each feature that touches both (invites, organizations, nutrients, role changes) has to be checked in two shells, and the service worker carries special cases to skip `/admin`.

## Considered Options

- **A. Keep the separate page** (ADR 0001 as written).
- **B. An Admin view in the app, on the app's Firestore instance.** Simplest, but the app's Firestore cache is persistent (IndexedDB), so every user's profile, every org and every invite would be stored on the admin's device.
- **C. An Admin view in the app, on a second, named Firebase app** with a memory-only Firestore cache and in-memory auth, signed in by copying the app's user (`updateCurrentUser`). Callables go through the app's own Functions instance (they cache nothing).
- **D. Both: the in-app view, and `/admin/` kept as a second door** for browsers where the app is in legacy mode.

## Decision Outcome

Chosen: **C**, because it gives one admin view, one sign-in and a phone layout while keeping the property that mattered in ADR 0001: no admin data is written to the device. Admin data is fetched live while the view is open and is gone when it closes or the page reloads; without a connection the view says so instead of showing stale data.

D was rejected: two doors to the same view is two things to keep working.

## Consequences

- Good: one place to keep up to date; the admin works from a phone; the service worker and Vite config lose their `/admin` special cases.
- Good: only admins download the admin code (a lazy chunk, opened from More), as with the coach's Clients tab.
- Bad: the admin view needs an account-mode install. A browser where the app runs in legacy mode never signs in, so it cannot show it; the admin uses a browser where they are signed in to the app. `/admin/` now only redirects to the app.
- Bad: the service worker caches the admin chunk on the admin's device like any other built file. It is code, not data, and was already public at `/admin/`.
- Neutral: rules and Cloud Functions do not change. Admin rights still come from the profile (ADR 0002).
- Revisit if: admins need to work on a device that has to stay in legacy mode.
