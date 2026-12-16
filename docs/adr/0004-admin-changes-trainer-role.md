# ADR 0004: The admin changes a user's role between personal and trainer

- Status: Accepted
- Date: 2026-12-15
- Deciders: Aditya
- Amended by: [ADR 0005](0005-organizations-of-coaches.md) (a trainer belongs to an organization; clients move to the trial only when its last coach leaves or the admin closes it)
- Amends: [ADR 0003](0003-free-trial-and-trainee-grace.md), "a trial is given once per account": former clients of a trainer who stops being one get a 7-day trial

## Context and Problem Statement

A user becomes a trainer only by accepting a trainer invite, or when the admin approves a pending profile as a trainer (spec §3). Someone who already uses the app as a personal user has to be sent an invite link and accept it. Nothing turns a trainer back into a personal user, and nothing says what happens to their clients when they stop training people.

Ending a trainer link today (`trainerRemoveTrainee`, `leaveTrainer`) leaves the client as a pending personal user: locked out until the admin acts. If a trainer with many clients stopped at once, every one of them would be locked out together.

## Considered Options

For making a trainer:

- **A. Invites only** (today): the admin sends a trainer invite to existing users too.
- **B. A direct role change in the admin view**, as well as invites.

For a trainer's clients when the trainer becomes a personal user:

- **C. Pending**, as when a trainer removes a client: no access until the admin approves.
- **D. A 7-day free trial**: active personal users, both modules on, `trial: true`, ending 7 days from the change, with no grace (as ADR 0003's trial).
- **E. Keep their current end date** as personal users.

## Decision Outcome

Chosen: **B** and **D**, at the user's request.

A new admin callable, `adminChangeRole({ uid, role })`:

- **To trainer** (from an active or disabled personal user or trainee): `role: 'trainer'`, `status: 'active'`, with the end date, plan modules and seat limit the admin gives; own modules follow the plan. Clears `trial` and the trainee fields, so a trainee leaves their trainer. Pending profiles keep using `adminApprove`.
- **To personal** (from a trainer): `role: 'personal'`; the trainer keeps their end date, modules and status; the trainer fields go. In the same transaction every client of theirs becomes a personal user on a 7-day trial (`expiresAt` = now + 7 days, both modules on, `trial: true`, trainee fields cleared; a disabled client stays disabled), and the trainer's open invites are revoked.

Clients keep all their data. The trainer loses read access at once, since the rules check the client's `trainerId`. Workouts the trainer planned stay on the client's devices. Calorie targets are the client's to set again (`targetsSetBy` goes).

Option C was rejected because a trainer stopping would lock out every client at once. Option E was rejected because a client's end date was set by their trainer, who may have been billing them; the admin decides on longer access, as for any trial.

## Consequences

- Good: the admin can move a user either way from the user panel without links.
- Good: clients of a trainer who stops can keep logging for a week, and the admin's Trials tab lists them.
- Bad: a client can get a second trial (one at signup, one when their trainer stops). Acceptable: the admin started it.
- Bad: removing a client (`trainerRemoveTrainee`) still makes them pending, while this path gives a trial. The two differ on purpose: one client against all of them at once.
