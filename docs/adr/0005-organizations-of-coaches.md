# ADR 0005: Organizations of coaches own clients and the subscription

- Status: Accepted
- Date: 2026-12-16
- Deciders: Aditya
- Amends: [ADR 0001](0001-firebase-multi-tenant-subscriptions.md), decision 9 (single branding) and "Access rules (summary)" (a trainee has exactly one trainer); [ADR 0004](0004-admin-changes-trainer-role.md), what happens to clients when a trainer becomes a personal user

## Context and Problem Statement

A coaching team of three coaches looks after 40 clients together and wants to start on the app. Today a client belongs to exactly one trainer: the trainee's profile has `trainerId`, and everything hangs off that link. The rules (`isTrainerOf`, `trainerOk`, `moduleOn`), the seat count, the subscription (the trainer's `expiresAt`, `planModules`, `seatLimit`), the copies the functions keep on each trainee (`trainerStatus`, `trainerExpiresAt`, `trainerPlanModules`) and the trainer's client list query all read it. A second coach cannot see or plan for a client at all.

The team also wants its own name, contact person and logo in front of its clients, and one place to keep the workouts they plan from. ADR 0001 kept a single brand in v1.

## Considered Options

Where clients and the subscription live:

- **A. An organization label over the current model.** Each client keeps one `trainerId`; an org only groups trainers for display.
- **B. The organization owns clients and the subscription.** Clients carry `orgId`; end date, client seats, coach seats and plan modules move to an `orgs/{orgId}` doc; a coach's access comes from their org.
- **C. Several trainers per client.** `trainerIds: string[]` on each client, subscription still per trainer.

Which clients a coach sees inside an org:

- **D. Every coach sees every client**, with an optional lead coach per client.
- **E. Only the clients a manager assigns to them**; managers see all.

Workout templates:

- **F. A shared library per org** (`orgs/{orgId}/workouts`) next to each coach's own templates.
- **G. Each coach's own templates only**, shared later.

## Decision Outcome

Chosen: **B**, **D** and **F**, at the user's request (2026-12-16).

- **Org doc** `orgs/{orgId}`, written only by Cloud Functions: name, contact person (name, email, phone), a small logo, status, end date, plan modules, client seat limit and coach seat limit.
- **Members.** A coach keeps `role: 'trainer'` and gains `orgId` and `orgRole: 'manager' | 'coach'`. Managers rename the org, set its contact person and logo, invite and remove coaches and change their org role; an org always keeps at least one manager. Every coach invites clients within the org's seats and coaches every client.
- **Clients.** A trainee carries `orgId` instead of `trainerId`, and an optional `leadCoachId` / `leadCoachName` for a "My clients" filter and for the client to see who looks after them. The lead coach grants nothing: access comes from the org.
- **Access.** A coach may write while their profile is active and the org is active and before its end date. A trainee as before (ADR 0003), with the org in place of the trainer: until the earlier of their own and the org's end date, plus the 7-day grace, while the org is active. Clients and members read the org doc directly, so the copies on trainee profiles and the cascade that kept them go.
- **Shared templates.** `orgs/{orgId}/workouts/{id}`: every coach of the org reads and writes them, with the custom exercises they use copied in (as `assignedWorkouts` already does). They are not synced into IndexedDB; the trainer view reads them from Firestore.
- **Who did what.** Planned workouts, comments and targets record the coach who wrote them. Any coach of the org may edit a planned workout; the last save wins.
- **Branding.** Clients see their org's name and logo, and the access notices point them at the org's contact person instead of the app's contact email.
- **Existing trainers** become an org of one (they are its manager; name and contact from their profile; end date, plan and seats from their trainer fields); their clients move to it with them as lead coach. An admin callable runs the move once, idempotently.
- **ADR 0004, amended.** Making a personal user or trainee a trainer now means adding them to an org (an existing one, or a new org of one). A coach becoming a personal user leaves the org; their clients stay with it. Only when the last coach leaves, or the admin closes the org, do the clients become personal users on the 7-day trial and the org's open invites get revoked. A solo trainer (org of one) therefore behaves as in ADR 0004.

A was rejected because the other coaches still could not read or plan for the clients: every rule checks the one `trainerId`. C was rejected because the subscription would stay per trainer while clients are shared, so seats and end dates would disagree between the coaches of one team. E was rejected for v1: the team shares its clients, and assignment is more to manage; the lead coach covers "my clients". G was rejected because coaches planning for the same clients need the same workouts.

## Consequences

- Good: a team shares its clients, its subscription and its workouts; one renewal covers everyone.
- Good: one model for teams and solo trainers (an org of one), so there are no two code paths.
- Good: the cascade from trainer to trainee copies goes away; changing the org's end date or plan applies at once through the rules and the org doc.
- Bad: every rule check for a client or coach reads the org doc too (one more document read per checked write, three distinct documents at most per check).
- Bad: a migration step for existing trainers and their clients, and a window where the app and rules must change together: deploy the functions, run the migration, then the rules and the app.
- Bad: two coaches editing the same planned workout at once: the later save wins.
- Bad: coaches in an org can read each other's profiles (name and email) and every client's data. Acceptable inside a team that shares its clients.
- Revisit if: a team needs coaches restricted to some clients (option E), or one client needs coaches from two orgs.
