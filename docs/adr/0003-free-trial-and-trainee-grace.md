# ADR 0003: Free trial for self-signups, grace for trainees

- Status: Accepted
- Date: 2026-12-11
- Deciders: Aditya
- Amended by: [ADR 0004](0004-admin-changes-trainer-role.md) (clients of a trainer who becomes a personal user get a 7-day trial)
- Supersedes: in [ADR 0001](0001-firebase-multi-tenant-subscriptions.md), "Access rules (summary)": the trainee row (no grace), and the pending state for self-signups

## Context and Problem Statement

Under ADR 0001 a person who signs up on their own lands as `pending` and sees nothing but a waiting screen until the admin approves them. They cannot try the app first, and the admin has to act before anyone can use it. Payments are manual (ADR 0001, decision 8), so access is granted by the admin setting an end date.

ADR 0001 also gave only personal users a 7-day grace after their access ends; a trainee went read-only the moment their own access or their trainer's subscription ended.

The spec's open item on trainer transfers asked whether a new trainer sees the client's whole history or only data from the link date.

## Considered Options

- **A. Keep approval first** (ADR 0001): self-signups wait as `pending`.
- **B. Free trial**: a self-signup starts a 14-day trial at once (active personal user, both modules on). When it ends the account is read-only, and the app says to email the owner to keep using it.
- **C. Free trial plus the usual 7-day grace**: as B, but writes stay open for 7 more days.

## Decision Outcome

Chosen: **B**. `requestAccess` creates the profile with `status: 'active'`, `expiresAt` 14 days ahead, both modules on, and `trial: true`. The trial is given once per account: later calls return the existing profile. A trial has no grace (option C would make it 21 days in practice). The admin grants paid access by setting an end date (`adminUpdate`), which clears `trial`; accepting an invite and `adminApprove` clear it too.

Legacy claims still wait as `pending`: their one-time data migration comes with Phase 8. A trainee who leaves or is removed still becomes a pending personal user, as in ADR 0001.

Trainees now get the same 7-day grace as personal users. Their access ends at the earlier of their own end date and their trainer's, and the grace runs from there. A disabled trainer still ends it at once. Trainers keep no grace.

Trainer transfers: the new trainer sees the client's whole history (the rules already allow it, since `canRead` checks only the current trainer link). Revisit if clients ask for a cut-off.

The contact address is a build-time variable, `VITE_CONTACT_EMAIL` (a repo variable in CI), shown as a mailto link. Without it the app says "contact us".

## Access rules (replaces the table in ADR 0001)

| Role | Can write while | After that |
| --- | --- | --- |
| Admin | Always | N/A |
| Personal, on the free trial | `now < expiresAt` | Read-only; told to email the owner |
| Personal | `now < expiresAt + 7 days` | Read-only, history visible |
| Trainer | `now < expiresAt` | Read-only; dashboard view only |
| Trainee | `now < min(own expiresAt, trainer expiresAt) + 7 days` and trainer is active | Read-only |

## Consequences

- Good: people can use the app straight away, and the admin acts only when someone wants to keep using it.
- Good: trainees are not cut off mid-week when a renewal is late.
- Bad: anyone with a Google account gets 14 days of Firestore use and AI estimates. One trial per account; a second Google account gets another. Acceptable at current scale; revisit (e.g. disable on abuse) if it is misused.
- Bad: a trainee keeps writing for up to 7 days after their trainer's subscription ends, while the trainer cannot plan for them.
