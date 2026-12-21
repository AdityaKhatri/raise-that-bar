# Spec: Trainer subscriptions

See ADR 0001 for the reasoning (organizations: ADR 0005). This file is the implementation reference.

## 1. Roles and states

- `role`: `admin` | `trainer` | `trainee` | `personal`. A trainer is a coach in one organization (§2b), as `orgRole` `manager` or `coach`; a trainee is a client of one organization.
- `status`: `pending` | `active` | `disabled`
- Client-side access state, derived by `computeAccess()`:
  `signed-out` | `legacy` | `pending` | `active` | `grace` | `read-only` | `disabled`

## 2. Firestore data model

### `users/{uid}` (server-written only)

```ts
type Profile = {
  email: string;
  displayName: string;
  role: 'admin' | 'trainer' | 'trainee' | 'personal';
  status: 'pending' | 'active' | 'disabled';
  expiresAt: Timestamp | null;        // null for admin and trainers (a coach's access comes from the org)
  modules: { workout: boolean; nutrition: boolean };
  // trainer and trainee (ADR 0005, §2b)
  orgId?: string;                     // the organization the coach works in, or the client belongs to
  // trainer only
  orgRole?: 'manager' | 'coach';
  // trainee only
  leadCoachId?: string;               // optional coach who looks after them; grants nothing
  leadCoachName?: string;             // copied by functions, display only
  targetsSetBy?: 'self' | 'trainer';  // 'trainer' once a coach sets a target; locks trainee edits
  // personal only
  trial?: boolean;                    // self-signup on its free trial (ADR 0003): no grace; cleared when access is granted
  // bookkeeping
  source: 'invite' | 'self-signup' | 'legacy-claim';
  createdAt: Timestamp;
  approvedAt?: Timestamp;
  approvedBy?: string;
  migratedAt?: Timestamp;             // legacy data uploaded
};
```

Before ADR 0005, trainees had `trainerId`, `trainerName`, `trainerStatus`, `trainerExpiresAt` and `trainerPlanModules`, and trainers `planModules` and `seatLimit`. `adminMigrateOrgs` (§2b) moves them to organizations and deletes those fields.

### `invites/{inviteId}` (server-written; readable by its inviter and admins)

Invites are **link-based and bound to a token**, not to an email. Any Google account that opens the link and signs in can accept it.

- Link format: `https://app.raisethatbar.com/#invite=<inviteId>.<token>` (the client builds it from its own origin). Shared by the inviter over WhatsApp, Viber or SMS, or shown as a QR code (reuses the planned QR sharing code).
- `token`: 32 random bytes, base64url. Only its SHA-256 hash is stored. The plain token exists only in the link.
- Single use, and the link expires after `linkExpiresAt` (default 7 days, adjustable per invite).
- The URL fragment is never sent to GitHub Pages, so the token stays out of server logs.
- The inviter, and every coach of the invite's organization, sees which email accepted.
- An optional `emailHint` lets the invite also show up in the invitee's in-app list as a fallback (`listMyInvites`, shown on the pending screen). An invite picked from that list is opened by id alone: the caller's verified email matching `emailHint` replaces the token as proof.

```ts
type Invite = {
  tokenHash: string;                  // sha256(token)
  status: 'open' | 'accepted' | 'declined' | 'revoked' | 'expired';
  role: 'trainer' | 'trainee' | 'personal';
  invitedBy: string;                  // admin or coach uid
  invitedByName?: string;             // display only
  orgId?: string;                     // trainer (coach) and trainee (client) invites
  orgRole?: 'manager' | 'coach';      // trainer invites
  modules: { workout: boolean; nutrition: boolean };
  accessExpiresAt: Timestamp;         // subscription expiry granted on accept
  linkExpiresAt: Timestamp;           // when the link stops working
  emailHint?: string;                 // lowercased, optional
  acceptedBy?: string;                // uid
  acceptedEmail?: string;
  createdAt: Timestamp;
};
```

### User data (subcollections of `users/{uid}`)

Mirrors the current IndexedDB stores. Every doc keeps the local `id` as its doc id, plus `updatedAt` for last-write-wins sync.

| Collection | Written by | Module |
|---|---|---|
| `sessions/{id}` | owner | workout |
| `sessionComments/{id}` | a coach of the client's organization (`authorId: coachUid`); the owner reads | workout |
| `workouts/{id}` | owner | workout |
| `assignedWorkouts/{id}` | a coach of the client's organization (`assignedBy`, `updatedBy`); the owner reads | workout |
| `bodyweight/{id}` | owner only | none (always on) |
| `measurements/{id}` | owner only (waist, hips, body fat, and so on) | none (always on) |
| `bodyProfile/current` | owner only (height, sex, birth year, activity level) | none (always on) |
| `foodLogs/{id}` | owner | nutrition |
| `nutritionComments/{id}` | a coach of the client's organization (`authorId: coachUid`); the owner reads | nutrition |
| `targets/{id}` | owner, or trainer through `trainerSetTargets` (see below) | nutrition |
| `exercises/{id}` | owner, `source: "custom"` rows only | workout |
| `stats/{id}` | Cloud Functions only (triggers, see "Per-user stats"); the owner and their coaches read | none |

- **Body data belongs to the user.** Bodyweight, measurements and body profile are written only by the user. Trainers can read them, never write them.
- **Calorie targets are versioned.** Each change is a new doc `targets/cg_<ms>`, the app's existing `calorieGoalLog` record plus sync fields: `{ id, date (effective date, YYYY-MM-DD), targetCalories, calculatedMaintenance, weightAtTime, note, setBy: uid, setByName? (coach targets), setByRole: 'self' | 'trainer', updatedAt }`. The target in force on a day is the latest doc with `date` on or before it. The Progress screen's step-line goal reads this history. Macro targets are not stored: the protein goal is derived from bodyweight (2 g/kg).
- **Session comments** are a flat collection keyed by comment id, `{ id, sessionId, text (≤ 2000), authorId, authorName, createdAt, updatedAt }`, not a subcollection of the session, so account sync can pull them into a read-only IndexedDB store like `assignedWorkouts`. The trainer edits and removes (tombstones) only their own; the owner never writes them.
- **Nutrition comments** are the same for a day of eating: `{ id, date (YYYY-MM-DD), text (≤ 2000), authorId, authorName, createdAt, updatedAt }`, written by the current trainer while the client's nutrition module is on; `date` and `createdAt` never change on an edit. The client sees them on Today under that day's food (pull-only IndexedDB store `nutritionComments`, whole collection, no date window).
- **Workout tags**: `workouts` docs take an optional `tags: string[]` (≤ 10 tags, each 1..40 characters), free-form labels the owner gives their templates ("push", "week 1") to filter and act on them in bulk.
- **Who sets targets:**
  - Personal user: always themselves.
  - Trainee: themselves until the trainer sets one. Once the trainer sets a target, `targetsSetBy` becomes `trainer` and the trainee can no longer edit; the UI shows "Set by <coach>" (`setByName` on the target).
  - If the trainee leaves the trainer, `targetsSetBy` resets to `self`. Past target docs are kept.

- **Trainer-planned workouts** (`assignedWorkouts`). One doc per planned workout on one day, written only by the coaches of the client's organization. The client never edits them (trainer and client never write the same doc): they see them on Today and Plan, start them, and change whatever they like inside the session, which records what they really did.

  ```ts
  type AssignedWorkout = {
    id: string;                       // 'aw_<random>', also the doc id
    date: string;                     // 'YYYY-MM-DD'
    workout: {                        // copy of the trainer's template, so later template edits don't change it
      name: string;
      notes: string;
      groups: WorkoutGroup[];         // blocks also carry exerciseName
    };
    exercises: Exercise[];            // snapshots of the trainer's custom exercises the workout uses
    sourceWorkoutId: string | null;   // the trainer's template, for reference only
    note: string;
    assignedBy: string;               // coach who planned it; equals the writer on create, never changes
    assignedByName: string;           // display only
    updatedBy?: string;               // coach who saved it last; equals the writer on every update
    updatedByName?: string;           // display only
    updatedAt: number;
  };
  ```

  - Moving to another day updates `date`; removing writes a tombstone, like every other synced doc.
  - Any coach of the organization can edit a planned workout that is not done yet (exercises, sets, targets, notes) for that client and day only: the doc is rewritten in place, the template and other clients' copies are untouched. The last save wins.
  - Sessions started from one carry `assignedId` (the doc id), so the trainer sees which planned workouts were done.
  - On the client it is a pull-only IndexedDB store (`assignedWorkouts`): never pushed, and local writes are blocked.
  - Starting one adds the snapshotted custom exercises to the client's own exercises, so the session and Progress can show them.

- The shared exercise library stays as `library.csv` in the repo. Only custom exercises sync.
- Current IndexedDB stores: `exercises`, `workouts`, `plan`, `sessions`, `bodyweight`, `meta`. Confirm where nutrition logs are stored today before building `foodLogs`.
- Ownership is per collection, so a trainee and their trainer never write the same doc. That avoids sync conflicts.

## 2b. Organizations (ADR 0005)

A team of coaches shares its clients, its subscription and its workout templates. A solo trainer is an organization of one.

### `orgs/{orgId}` (server-written; read by the admin, its coaches and its clients)

```ts
type Org = {
  name: string;                       // 1..80 characters
  contactName: string;                // ≤ 80, '' = none
  contactEmail: string;               // ≤ 254, '' = none
  contactPhone: string;               // ≤ 40, '' = none
  logo: string | null;                // data:image/png|jpeg|webp;base64,…, ≤ 150 000 characters (the app resizes to 256 px)
  status: 'active' | 'disabled' | 'closed';
  expiresAt: Timestamp;               // the subscription: coaches write until then, clients until the earlier of theirs and this, plus grace
  planModules: { workout: boolean; nutrition: boolean };
  seatLimit: number;                  // clients, open client invites included
  coachLimit: number;                 // coaches (managers included), open coach invites included; ≥ 1
  createdAt: Timestamp;
  createdBy: string;                  // admin uid
  updatedAt: Timestamp;
};
```

- **Members** are trainer profiles with `orgId` and `orgRole`. Managers change the org's name, contact person and logo, invite coaches (within `coachLimit`), change a coach's org role and remove coaches. An org always has at least one manager. Every coach invites clients (within `seatLimit`, modules within `planModules`, access no later than `expiresAt`) and coaches every client of the org.
- **Clients** are trainee profiles with `orgId`, and optionally a lead coach (`leadCoachId`, `leadCoachName`): shown to the client and used for the "My clients" filter. It grants nothing; any coach of the org may set it. A trainee invite makes the inviting coach the lead coach.
- **Access.** A coach may write while their profile is active and the org is `active` and before its `expiresAt` (no grace). A client: their own `expiresAt` and the org's, the earlier one, plus the 7-day grace, while the org is `active`. A `disabled` org stops everyone at once; `closed` is final (see `adminCloseOrg`). Clients and coaches read the org doc directly; nothing is copied onto their profiles.
- **Modules.** The admin sets `planModules` per org; coaches set `modules` per client within it. Turning a module off for the org turns it off on every client (`adminUpdateOrg`). A coach's own `modules` are their own training's.
- **Shared workout templates**: `orgs/{orgId}/workouts/{id}`, read and written by the org's coaches while they may write. The shape of a `workouts` doc plus a copy of the custom exercises it uses and who saved it last:

  ```ts
  type OrgWorkout = Workout & {       // id, name, notes, groups, tags?, archived, updatedAt
    exercises: Exercise[];            // snapshots of the custom exercises the groups use (≤ 100)
    updatedBy: string;                // coach uid; equals the writer
    updatedByName: string;            // display only
  };
  ```

  Not synced to IndexedDB: the trainer view reads them live from Firestore. A coach can copy one of their own workouts to the team and a team workout to their own. Deleting one is a real delete (nothing syncs it), after a confirmation.
- **Who did what.** Planned workouts carry `assignedBy` and `updatedBy`, comments `authorId`, targets `setBy`, each with the coach's name.
- **Branding.** Clients see the org's name and logo in Profile and on the invite screen, and their access notices name the org's contact person (name, email, phone) instead of the app's contact email (`VITE_CONTACT_EMAIL`, still used for coaches and personal users).

### Moving existing trainers (`adminMigrateOrgs`)

Admin callable, idempotent, run once after the functions are deployed and before the rules and app:
- every trainer without `orgId` gets an org of one: `name` = their display name, `contactName` / `contactEmail` from their profile, `expiresAt` from theirs (or now + 30 days when they had none), `planModules` and `seatLimit` from their trainer fields, `coachLimit: 1`, `status` active (disabled when they were). They become its `manager`; `planModules`, `seatLimit` and `expiresAt` leave their profile.
- every trainee with `trainerId` moves to that org: `orgId`, `leadCoachId` = the old trainer, `leadCoachName`; `trainerId`, `trainerName`, `trainerStatus`, `trainerExpiresAt` and `trainerPlanModules` are deleted.
- open invites with `trainerId` get the trainer's `orgId`; open trainer invites from the admin are revoked (they carry no org).
- Returns `{ orgsCreated, coachesMoved, clientsMoved, invitesUpdated }`. The admin view shows a "Move trainers into organizations" banner while any trainer has no `orgId`.

## 3. Cloud Functions (callables)

All use the Admin SDK and validate the caller.

**Any signed-in user**
- `requestAccess({ legacy: boolean })`: called after first sign-in when there is no invite in the URL. Rejects unless `token.email_verified`.
  - No profile, self-signup: start the free trial (ADR 0003): `role: personal`, `status: active`, `expiresAt` = now + 14 days (`TRIAL_DAYS`), both modules on, `trial: true`, `source: self-signup`.
  - No profile, legacy claim: `role: personal`, `status: pending`, `source: legacy-claim` (approved by the admin; migration in Phase 8).
  - `adminUpdate` setting `expiresAt`, `adminApprove`, `acceptInvite` and `adminChangeRole` to trainer clear `trial`. `adminChangeRole` to personal starts a 7-day trial for the trainer's clients (ADR 0004).
  - Profile already exists: no-op, return it.
- `previewInvite({ inviteId, token })`: returns inviter name, role, modules and access expiry for the accept screen. Fails if the token hash doesn't match, or the invite is not open or past `linkExpiresAt`.
- `acceptInvite({ inviteId, token })`: the only way to become a trainee or an invited personal user (coaches also come from `adminApprove` and `adminChangeRole`). In one transaction: verifies the token, re-checks the org (active, not past its end date) and its seats (`seatLimit` for a client, `coachLimit` for a coach), creates or updates the profile (`status: active`), marks the invite `accepted` with `acceptedBy` and `acceptedEmail`.
  - A client invite gives `role: trainee`, the org's `orgId` and the inviting coach as lead coach (when they are still a coach there).
  - A coach invite gives `role: trainer`, `orgId`, `orgRole`, and the org's `planModules` as the coach's own modules.
  - Rejects a client invite if the caller already belongs to an org (a client must leave first; see open items), and a coach invite if the caller is a client or a coach of another org.
- `declineInvite({ inviteId, token })`.
- `listMyInvites()`: fallback list of open invites whose `emailHint` matches the caller's verified email.

**Admin** (own profile has `role: 'admin'` and `status: 'active'`; see ADR 0002)
- `adminInvite({ role: 'personal', accessExpiresAt, modules, linkDays?, emailHint? })` or `adminInvite({ role: 'trainer', orgId, orgRole, linkDays?, emailHint? })` (a coach of an existing org, within its `coachLimit`; to invite the first manager of a new team, create the org first): returns `{ inviteId, token, linkExpiresAt }`; the client builds the link.
- `adminRevokeInvite({ inviteId })`
- `adminApprove({ uid, role: 'personal', expiresAt, modules })` or `adminApprove({ uid, role: 'trainer', orgId | newOrg, orgRole })`: `newOrg` is `{ name, expiresAt, planModules, seatLimit, coachLimit }` and creates the org in the same transaction (the approved user becomes its manager).
- `adminUpdate({ uid, expiresAt?, modules?, status? })`: a profile's own fields. A coach's end date, plan and seats are the org's (`adminUpdateOrg`).
- `adminCreateOrg({ name, expiresAt, planModules, seatLimit, coachLimit, contactName?, contactEmail?, contactPhone? })` → `{ orgId }`.
- `adminUpdateOrg({ orgId, name?, expiresAt?, planModules?, seatLimit?, coachLimit?, status?: 'active' | 'disabled', contactName?, contactEmail?, contactPhone?, logo? })`: turning a module off in `planModules` also turns it off on every client of the org. Lowering a limit below what is used is allowed; it only stops new invites.
- `adminCloseOrg({ orgId })`: ends a team (ADR 0005, amending ADR 0004). In one transaction: every coach becomes a personal user (end date = the org's, modules kept, status kept); every client becomes a personal user on a 7-day trial (`CLIENT_TRIAL_DAYS`: `expiresAt` = now + 7 days, both modules on, `trial: true`, trainee fields cleared, status `active`; a disabled client stays disabled); the org's open invites are revoked; the org becomes `closed`. Data stays with each user. Returns `{ coachesConverted, clientsConverted, invitesRevoked }`.
- `adminChangeRole({ uid, role: 'trainer', orgId | newOrg, orgRole })` (ADR 0004, amended by ADR 0005): an active or disabled personal user or trainee becomes a coach of that org (within `coachLimit`), or the manager of a new org; own modules follow the org's plan; `trial`, `expiresAt` and the trainee fields are cleared (a trainee leaves their org). Pending profiles use `adminApprove`; admins and trainers are refused.
- `adminChangeRole({ uid, role: 'personal' })`: a coach becomes a personal user with the org's end date, keeping their modules and status; `orgId` and `orgRole` are cleared, and clients they were lead coach of lose it. Refused while they are the org's only manager and other coaches remain (make another coach manager first). When they are its last coach, the org is closed as by `adminCloseOrg`. Returns `{ profile, clientsConverted, invitesRevoked, orgClosed }`.
- `adminMigrateOrgs()`: see §2b.

**Coach** (a trainer whose org is active and not past its end date; "client" = a trainee of the caller's org)
- `trainerInvite({ modules, accessExpiresAt, linkDays?, emailHint? })`: a client invite for the org; returns `{ inviteId, token, linkExpiresAt }`.
  - Rejects if the org's clients + open client invites >= `seatLimit`.
  - Rejects if `modules` is not a subset of the org's `planModules`.
  - Rejects if `accessExpiresAt` > the org's `expiresAt`.
  - Never links directly. The user must accept through `acceptInvite`. This applies to new and existing accounts.
- `trainerRevokeInvite({ inviteId })`: any open invite of the caller's org (managers also revoke coach invites; coaches only client invites).
- `trainerSetTargets({ uid, date, targetCalories, note? })`: `date` is the effective date, `targetCalories` a whole number from 800 to 10000. Needs nutrition on for the client and in the org's plan. Writes `targets/cg_<ms>` with `setBy: coachUid`, `setByName`, `setByRole: 'trainer'` (maintenance and weight carried from the latest target and bodyweight) and sets `targetsSetBy: 'trainer'` on the client profile, in one transaction.
- `trainerUpdateTrainee({ uid, modules?, expiresAt? })`: same validation as `trainerInvite`.
- `trainerSetLeadCoach({ uid, coachUid | null })`: `coachUid` must be a coach of the org.
- `trainerRemoveTrainee({ uid })`: the client becomes `personal`, `status: pending`, trainee fields removed. Data stays. Any coach of the org, even after the org's end date.

**Manager** (a coach with `orgRole: 'manager'`; the admin may call the same with `orgId`)
- `orgUpdate({ name?, contactName?, contactEmail?, contactPhone?, logo? })`: `logo` is a data URL as in §2b, or `null` to remove it.
- `orgInviteCoach({ orgRole, linkDays?, emailHint? })`: rejects if coaches + open coach invites >= `coachLimit`.
- `orgSetCoachRole({ uid, orgRole })`: refuses to leave the org without a manager.
- `orgRemoveCoach({ uid })`: the coach becomes a personal user, `status: pending`, `orgId` and `orgRole` removed; clients they were lead coach of lose it. Not the org's only manager, nor its last coach (the admin closes the org instead).

**Coach, about themselves**
- `leaveOrg()`: as `orgRemoveCoach` on oneself, with the same limits.

**Trainee**
- `leaveTrainer()`: leaves the org; same result as `trainerRemoveTrainee`.

Admin bootstrap: sign in once, then in the Firestore console set `role: 'admin'` and `status: 'active'` on your `users/{uid}` doc. Rules, functions and the admin view read that profile, so the change applies at once (ADR 0002). `scripts/set-admin.ts` still sets the `admin` custom claim, but nothing checks the claim today (see open items).

## 4. Security rules outline

```
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {

    function signedIn() { return request.auth != null; }
    function isAdmin() {
      let me = /databases/$(db)/documents/users/$(request.auth.uid);
      return signedIn() && exists(me)
          && get(me).data.role == 'admin' && get(me).data.status == 'active';
    }
    function profile(uid) { return get(/databases/$(db)/documents/users/$(uid)).data; }

    // 7-day grace for personal users and trainees (ADR 0003); none for a free trial or trainers.
    function inGrace(t) { return t is timestamp && request.time < t + duration.value(7, 'd'); }

    function org(id) { return get(/databases/$(db)/documents/orgs/$(id)).data; }

    // Can the owner of profile p write their own data right now? (ADR 0005: a
    // coach's access is the org's; a client's is theirs and the org's.)
    function canWrite(p) {
      return p.status == 'active' && (
        p.role == 'admin' ||
        (p.role == 'personal' && p.get('trial', false) == true && request.time < p.expiresAt) ||
        (p.role == 'personal' && p.get('trial', false) != true && inGrace(p.expiresAt)) ||
        (p.role == 'trainer'  && org(p.orgId).status == 'active' && request.time < org(p.orgId).expiresAt) ||
        (p.role == 'trainee'  && inGrace(p.expiresAt)
                              && org(p.orgId).status == 'active' && inGrace(org(p.orgId).expiresAt))
      );
    }

    function moduleOn(p, m) {
      return p.modules[m] == true
          && (p.role != 'trainee' || org(p.orgId).planModules[m] == true);
    }

    function isOwner(uid) { return signedIn() && request.auth.uid == uid; }
    // The caller is an active coach of org orgId.
    function isCoachIn(orgId) {
      let me = profile(request.auth.uid);
      return signedIn() && me.role == 'trainer' && me.status == 'active' && me.get('orgId', '') == orgId;
    }
    // The caller is a coach of uid's organization, and uid is its client.
    function isCoachOf(p) { return p.role == 'trainee' && isCoachIn(p.orgId); }
    function coachCanWrite() { return canWrite(profile(request.auth.uid)); }

    // User data: the owner and the coaches of their organization. Admin is deliberately excluded.
    function canRead(uid) {
      return isOwner(uid) || isCoachOf(profile(uid));
    }

    match /users/{uid} {
      // Profile: owner, admin, or a coach of the same org (clients and fellow
      // coaches). Uses resource.data so the coach's list query (where orgId == mine) passes.
      allow read: if isOwner(uid) || isAdmin()
                  || (signedIn() && resource.data.get('orgId', '') != ''
                      && isCoachIn(resource.data.orgId));
      allow write: if false;                       // Cloud Functions only

      match /sessions/{id} {
        allow read: if canRead(uid);
        allow write: if isOwner(uid) && canWrite(profile(uid)) && moduleOn(profile(uid), 'workout');

      }

      // Trainer comments on sessions: flat, so sync can pull them read-only.
      match /sessionComments/{id} {
        allow read: if canRead(uid);
        // trainerCanPlan: a writable coach of the client's org, with the workout module on for the client.
        allow create: if trainerCanPlan(uid)
                      && (isValidSessionComment(request.resource.data, id) || isTombstone(request.resource.data));
        allow update: if trainerCanPlan(uid) && notOlder()
                      && resource.data.get('authorId', request.auth.uid) == request.auth.uid   // own comments only
                      && commentKeepsIdentity()                                               // same sessionId, createdAt
                      && (isValidSessionComment(request.resource.data, id) || isTombstone(request.resource.data));
        allow delete: if false;
      }

      // Coach-planned workouts: any writable coach of the client's org. assignedBy
      // is the creator and never changes; updatedBy is whoever saves. The client reads.
      match /assignedWorkouts/{id} {
        allow read: if canRead(uid);
        allow create: if isCoachOf(profile(uid)) && coachCanWrite() && moduleOn(profile(uid), 'workout')
                      && (request.resource.data.assignedBy == request.auth.uid || isTombstone());
        allow update: if isCoachOf(profile(uid)) && coachCanWrite() && moduleOn(profile(uid), 'workout')
                      && (isTombstone() || (request.resource.data.updatedBy == request.auth.uid
                          && request.resource.data.assignedBy == resource.data.get('assignedBy', request.auth.uid)));
        allow delete: if false;   // removal is a tombstone
      }

      // Trainer target writes go through trainerSetTargets (Admin SDK), never the client.
      match /targets/{id} {
        allow read: if canRead(uid);
        allow write: if isOwner(uid) && canWrite(profile(uid))
                     && moduleOn(profile(uid), 'nutrition')
                     && profile(uid).get('targetsSetBy', 'self') != 'trainer'
                     && request.resource.data.setBy == request.auth.uid
                     && request.resource.data.setByRole == 'self';
      }

      // Body data: owner writes, trainer reads only.
      match /bodyweight/{id} {
        allow read: if canRead(uid);
        allow write: if isOwner(uid) && canWrite(profile(uid));
      }
      // measurements/{id} and bodyProfile/{id}: identical to bodyweight.

      match /foodLogs/{id} {
        allow read: if canRead(uid);
        allow write: if isOwner(uid) && canWrite(profile(uid)) && moduleOn(profile(uid), 'nutrition');
      }

      // workouts, exercises: same pattern as sessions.
    }

    // Organizations: the admin, the org's coaches and its clients read; only functions write.
    match /orgs/{orgId} {
      allow read: if isAdmin() || (signedIn() && profile(request.auth.uid).get('orgId', '') == orgId);
      allow write: if false;

      // Shared workout templates: the org's coaches, while they may write.
      match /workouts/{id} {
        allow read: if isCoachIn(orgId);
        allow create, update: if isCoachIn(orgId) && coachCanWrite() && isValidOrgWorkout(request.resource.data, id);
        allow delete: if isCoachIn(orgId) && coachCanWrite();
      }
    }

    // Admin, the inviter and the coaches of the invite's org read; only functions write.
    match /invites/{inviteId} {
      allow read: if isAdmin() || (signedIn() && resource.data.invitedBy == request.auth.uid)
                  || (signedIn() && resource.data.get('orgId', '') != '' && isCoachIn(resource.data.orgId));
      allow write: if false;
    }

    // No catch-all match. Anything not matched above is denied.
  }
}
```

Notes:
- Delete rules: the real rules deny hard deletes everywhere; deletes are tombstones `{ deleted: true, updatedAt }`. A trainee cannot dismiss a trainer-planned workout.
- Test every branch with `@firebase/rules-unit-testing` against the emulator, including an expired org with an unexpired client.
- Reads per check: a client data check reads at most three distinct docs (the client's profile, the caller's profile, the org); `get()` results are shared within one evaluation.

## 4a. Data isolation

Goal: a user's data is readable only by that user and the coaches of their organization.

- **Default deny.** No catch-all `match /{document=**}` rule and no collection-group rules. A new collection is unreadable until a rule is written for it.
- **The org link is server-owned.** `orgId` and `orgRole` live on the profile, which clients cannot write. Neither a coach nor a user can create or forge a link from the client.
- **Linking needs the user's consent.** Only `acceptInvite`, called by the user, makes them a client; the admin also adds coaches (`adminApprove`, `adminChangeRole`).
- **Access ends with the link.** Removing or leaving clears `orgId`; the next request from the org's coaches is denied. A coach who leaves loses access to every client at once. No copies are kept on the coach side.
- **Coaches of one org see each other.** Their profiles (name, email) and every client of the org; never another org's.
- **Admin cannot read user data through the app.** Rules give admin read access to profiles only, not to logs. (See note on console access below.)
- **Functions never trust client-supplied identity.** Every callable takes the caller from `context.auth`, never from a `uid` argument, except admin calls after the admin check.
- **Invites bind to a single-use, expiring token.** Only the token hash is stored. Accepting an invite exposes only the accepting user's own data to the trainer, so a leaked link cannot expose anyone else. Every callable still requires `email_verified`.
- **Drive backups stay per user** in each user's own `appDataFolder`.
- **Firebase config in the bundle is public by design.** Security comes from rules, not from hiding the config. Optional later: App Check to cut abuse from non-app clients.

### Rules test matrix (must pass before Phase 3 ships)

| Actor | Target | Expected |
|---|---|---|
| Unauthenticated | any doc | deny |
| User A | User B profile or data | deny |
| User A | own data | allow (subject to expiry and modules) |
| Coach X | a client of X's org | allow read |
| Coach X | a client of another org | deny |
| Coach X | a fellow coach's profile | allow read (not their data) |
| Coach X | personal user with an open, unaccepted invite | deny |
| Former coach | the org's clients after leaving | deny |
| Trainee | own org doc | allow read |
| Trainee | coaches' profiles, other clients or another org's doc | deny |
| Coach X | own org's shared workouts | allow read and write (while X may write) |
| Anyone else | an org's shared workouts | deny |
| Trainer X | write own trainee's bodyweight, measurements or body profile | deny |
| Trainer X | write own trainee's targets from the client | deny (only through `trainerSetTargets`) |
| Trainee | write targets after `targetsSetBy == 'trainer'` | deny |
| Any user | accept an invite with a wrong, used or expired token | deny (function test) |
| Admin | any user profile | allow read |
| Admin | any user data subcollection | deny |
| Pending user | own data writes | deny |
| Admin, or the user who sent it | `invites` | allow read |
| Anyone else | `invites` | deny |
| Anyone | write to `invites` | deny (functions only) |
| Anyone | write to `users/{uid}` profile | deny |

### Console access (what the admin can see)

As the Firebase project owner, the Firebase console and the Admin SDK bypass security rules. The admin can technically browse all Firestore data there. Mitigations for v1:

- No other members on the Firebase or Google Cloud project.
- Turn on Data Access audit logs for Firestore, so console and Admin SDK reads are recorded.
- State in the privacy policy that the operator has technical access to stored data and does not use it.

Hiding data from the operator completely needs client-side end-to-end encryption, with keys shared between the user and their trainer and a recovery path for lost devices. Deferred: it is a large piece of work and blocks any server-side features on log contents.

## 5. Client

- `computeAccess(profile, org, now)`: pure function mirroring `canWrite` and `moduleOn`; `org` is `{ status, expiresAt, planModules }` of the profile's org. Unit-tested. Drives read-only UI and hides disabled modules.
- `useAccess()`: subscribes to `users/{uid}` and, when the profile has `orgId`, to `orgs/{orgId}`; returns `{ state, role, modules, expiresAt }` and the org (name, logo, contact, role) through `useOrg()`. Until the org doc has loaded, a coach or client is treated as read-only.
- Offline: access state is computed from the last cached profile. Writes made while the client thinks access is valid but the server rejects them stay local, flagged "not synced", with a banner explaining why.

### Sync adapter

```ts
interface SyncAdapter {
  pull(): Promise<void>;          // remote to IndexedDB
  push(changes: Change[]): Promise<void>;
  status(): SyncStatus;
}
```

- `DriveSync`: wraps the existing Drive JSON backup. No behavior change.
- `FirestoreSync`: per-doc upsert keyed by local `id`, last-write-wins on `updatedAt`.

### FirestoreSync design (Phase 3)

Account-mode installs only. IndexedDB stays the app's data layer; Firestore is the sync transport.

Store to collection mapping (doc id = the local key):

| IndexedDB store | Key | Firestore collection | Module |
|---|---|---|---|
| `sessions` | `id` | `sessions/{id}` | workout |
| `workouts` | `id` | `workouts/{id}` | workout |
| `plan` | `date` | `plan/{date}` | workout |
| `exercises` (`source: "custom"` only) | `id` | `exercises/{id}` | workout |
| `bodyweight` | `date` | `bodyweight/{date}` | none |
| `profile` (single record) | `"profile"` | `bodyProfile/profile` | none |
| `nutritionLog` | `id` | `foodLogs/{id}` | nutrition |
| `calorieGoalLog` | `id` | `targets/{id}` (adds `setBy`, `setByRole`, `updatedAt`; `date` is the effective date) | nutrition |
| `assignedWorkouts` (pull-only) | `id` | `assignedWorkouts/{id}` | workout |
| `sessionComments` (pull-only) | `id` | `sessionComments/{id}` | workout |
| `stats` (pull-only) | `id` | `stats/{id}` | none |

- `plan` is the user's own day schedule; trainer-planned workouts are the pull-only `assignedWorkouts` store (Phase 7a), trainer comments the pull-only `sessionComments` store (Phase 7b). Local writes to pull-only stores are refused by the write guard, and so are `calorieGoalLog` writes once `targetsSetBy` is `trainer`. `meta` (preferences, active session, sync state) is not synced.
- **Push is write-through.** Every local put or delete also writes the matching doc. The Firestore SDK queues writes while offline.
- **Deletes are tombstones**: `{ deleted: true, updatedAt }`, never a hard delete, so devices that were offline still learn about them.
- **Pull** runs after sign-in and on live snapshots: a remote doc wins when its `updatedAt` is newer than the local record. A tombstone deletes the local record. Listeners read only docs changed since the device last synced (see "Change-only sync"). Local changes the server has not confirmed yet are kept in a dirty list and sent on the next start.
- **Rejected writes** (expired, module off, offline past the queue) are kept in an outbox in `meta` and shown as "not synced". They are retried when access allows writes again.
- **Rules** (`firestore.rules`, tests in `tests/rules/data.test.ts`): every doc is validated on create and update (allowed fields, types, sizes; nested lists by length only). An update may not move `updatedAt` backwards (server-side LWW), and `updatedAt` may be at most one day ahead of server time. Hard deletes are denied. Admins write their own data like any active user. `sessionComments` is written only by the trainer (Phase 7b); `measurements` stays denied until a feature writes it.
- **One account per install.** The install remembers which uid its data belongs to (`meta.syncUid`). When a different account signs in, the synced stores (and the custom exercises) are cleared first, so one account's data is never pushed into another.
- **First launch** waits for the first server snapshot (up to 8 s, not at all when offline) before showing the app, and skips onboarding when the account already has data.
- **Live updates** reach views through the data hooks (`useDataChanged`); views that load data directly pick changes up the next time they open.
- **Read-only and module gating**: in read-only state the app blocks new writes at the data layer and explains why. Modules that are off are hidden from navigation and screens.

### Change-only sync

A listener that re-reads a whole collection on every start bills every doc each time, and Firestore bills a listener that was disconnected for more than 30 minutes as a new query. So each device reads only what changed since it last synced, and a new device reads only recent history.

- **`syncedAt` on every doc.** Every write to `users/{uid}/…` sets `syncedAt` to `serverTimestamp()`: the app, the trainer's writes, the callables (`trainerSetTargets`) and the stats triggers. The rules require it on every create and update (`stamped()`: `syncedAt == request.time`) and list it in each validator's fields. `fromDoc` drops it, so it never reaches IndexedDB. A doc without `syncedAt` is invisible to change-only listeners; there is no production account-mode data yet, so no backfill is needed.
- **Watermarks.** Per collection, the device keeps the newest `syncedAt` it has applied (`meta.syncWatermarks`). Listeners query `syncedAt > watermark − 1 s`. A server snapshot is consistent (it holds every change committed up to its newest `syncedAt`), so the margin only covers rounding to milliseconds; re-applying a doc is a no-op.
- **First start of a collection on a device** (no watermark yet):
  1. Read the newest doc by `syncedAt` from the server, and start the listener from there.
  2. Pull the window: dated collections (`sessions`, `plan`, `foodLogs`, `assignedWorkouts`, `nutritionComments`) from `today − WINDOW_DAYS` (35 days); `bodyweight` the newest 60 by date (the latest weight drives the protein goal and kcal estimates however old it is); `foodLogs` also every meal still `pending`, so the pending banner counts all of them. Other collections (`workouts`, `exercises`, `bodyProfile`, `targets`, `sessionComments`, `stats`) are pulled whole.
  3. Record the oldest date the device holds every doc from (`meta.syncHistoryFrom`, per store; `''` = all), then save the watermark.
  Docs pulled this way are applied pull-only: they never cause a push.
- **Older history on demand** (`src/sync/history.ts`, no Firebase imports). `ensureHistory(stores, from)` fetches the docs dated from `from` up to what the device holds and moves `syncHistoryFrom` back. Today and Plan call it (through `useHistory`) when the selected day or month is older; Profile calls `ensureAllHistory()` before exporting or importing a backup. In legacy mode there is no fetcher and the device holds everything.
- **Dirty list.** A local change is added to `meta.syncDirty` before it is sent, and removed once the server confirms it (removal saved after 2 s). On start, entries still there are sent again. This replaces "push local records missing remotely", which needed a full read.
- `syncDirty`, `syncWatermarks` and `syncHistoryFrom` belong to the signed-in user and are cleared with their data when another account signs in.

### Per-user stats

Streaks, totals, charts, records and "Prev:" need every session, not the last 35 days. Rather than pull the whole history, Cloud Functions keep small summaries in `users/{uid}/stats` (`functions/src/stats.ts`, with the pure summary code in `functions/src/shared/stats.ts`, which the app imports too):

| Doc id | Field | Holds |
|---|---|---|
| `training_<yyyy-mm>` | `sessions: { [sessionId]: SessionSummary }` | per finished session (by session date): date, start, workout id and name, unplanned, assigned id, duration, kcal, volume, and per exercise: completed sets, time, distance, top set, best e1RM set, chart volume, the heaviest set ("Prev:") |
| `nutrition_<yyyy>` | `days: { [date]: DaySummary }` | per day: kcal, protein, carbs, meals, pending meals |
| `bodyweight` | `entries: { [date]: { weight, unit } }` | every bodyweight |

- **Triggers** (`statsOnSession`, `statsOnFoodLog`, `statsOnBodyweight`; v2 `onDocumentWritten`, `europe-west1`). Each rebuilds the one entry its doc feeds from the data as it is now, inside a transaction (a food log re-reads its whole day), and removes the entry from the doc it was in when the date moved. Retried or out-of-order events therefore converge. Unfinished sessions and tombstones have no entry. Every write sets `syncedAt` and an `updatedAt` that always grows, so devices pick it up.
- **Rules**: the owner and their current trainer read (`canRead`); nobody writes from a client.
- **Client**: `stats` is a pull-only store. `src/stats/derive.ts` merges the server's summaries with the device's own records: local records for every date from `syncHistoryFrom` (and any record held locally), server summaries for older dates. With all history held (and in legacy mode) the views use local records only, so legacy installs never need stats. Hooks: `useTrainingSummaries`, `useNutritionDays`, `useBodyweightSeries`.
- **Trainer**: see "Trainer reads" below.
- Size: a month of daily sessions with ten exercises each is well under 100 KB, far below the 1 MiB doc limit.

### Trainer reads

A trainer reads clients' data straight from Firestore (no IndexedDB copy), so every screen reads only what it shows. Firestore bills one read per doc returned (one at least per query); identical live queries share one listener.

- **Client list**, per client: the stats docs `training_<this month>` and `training_<last month>` (last workout, workouts this week; `useLastWorkout`). Only when neither month has a session, one more query: the newest 3 sessions by date.
- **Dashboard**, per client for the week shown: the `training_` and `nutrition_` stats docs the week touches (one or two each), `assignedWorkouts` dated in the week, and the targets in force (those dated in the week plus the newest one before it). No sessions or food logs.
- **Client detail** reads per tab, only while the tab is open:
  - Plan: `plan` and `assignedWorkouts` for the month shown, the month's `training_` stats docs for done sessions, the client's own templates the plan names (by id, 30 per query) and the comments on the month's sessions.
  - Workouts: `sessions` newest first, 15 per page, "Show older workouts" for the next page; the comments on the sessions shown.
  - Nutrition: `foodLogs`, `nutritionComments` and the targets in force for the week shown.
  - Progress: every stats doc, `targets`, custom `exercises` and `bodyProfile` (the charts span all history; stats keep it to a few docs a year).
  - Manage: the targets from today on, for the calorie target card.
- **Invites** (Clients tab and the admin view): the sent list newest first, 20 per page, "Show older invites" for more (index `invites`: `invitedBy` asc, `createdAt` desc). The seat count reads only the trainer's open invites.
- **Paged live lists** (`src/lib/pagedQuery.ts`, `usePagedQuery`): each page is its own live query starting after the last doc shown, so "Show more" reads only the next page and each page re-reads only docs that change. A doc pushed off a full page by a newer one is kept in the list until the next page is loaded.
- Not paged: the admin's users list (every profile; fine at today's numbers) and a device's own `sessionComments` (no date to window by).

## 6. Legacy mode

- Mode stored in IndexedDB `meta.mode`: `'legacy' | 'account'`.
- First run of the new version, no `meta.mode` yet:
  - `sessions`, `workouts`, `plan` or `bodyweight` non-empty, or a Drive sync config in `meta`: set `legacy`.
  - Otherwise: set `account` and show sign-in.
  - Do not count `exercises`; it is seeded from `library.csv` for everyone.
- `LEGACY_MODE_ENABLED` (build-time flag, default true). When false, legacy users see the claim flow as a required step.
- Legacy mode: current app unchanged, plus a banner offering to create an account. No trainer features, no expiry.
- Claim flow:
  1. Firebase Google sign-in, then `requestAccess({ legacy: true })`, giving `pending`.
  2. App stays in legacy mode with an "Awaiting approval" note. Drive sync keeps working.
  3. When the profile turns `active`, run a one-time migration: push all IndexedDB data through `FirestoreSync`, set `migratedAt`, switch `meta.mode` to `account`. Idempotent by doc id, safe to retry.
  4. The Drive backup file is left untouched.
- New device or cleared storage: after sign-in and approval, if a Drive backup exists, offer to import it. The Drive token keeps using the existing `VITE_GOOGLE_CLIENT_ID` through GIS, not Firebase.

## 6a. App surfaces

**Main app (PWA)**: personal users, trainees and trainers.
- Mobile-first, as today.
- Clients see their org: its logo and name, their lead coach and the contact person in Profile ("Coached by"), with "Leave <org>"; the invite screen shows the org's name and logo.

**Trainer client view: inside the main app, a proper desktop workspace too**
- Trainers get a **Clients** tab in the bottom bar next to their own Today, Plan and Workouts ("My training"), with one login. Invites live there, not in Profile.
- Client list: every client of the org (ADR 0005), seats used, invite button and the org's open invites (with who sent each), and per client: lead coach, access end date (warning when it ends within 14 days), last workout, workouts this week. Filter "All clients" / "My clients" (lead coach = me).
- **Team** (in the Clients tab, every coach; editable by managers): the org's name, logo (picked from the device, cropped square and resized to 256 px in the browser), contact person (name, email, phone), end date, clients used of `seatLimit`, coaches used of `coachLimit`. Coaches with their org role; managers invite coaches (link, as for clients), change a coach's role and remove coaches. Every coach can leave the org (not the only manager).
- **Team workouts**: the trainer's Workouts tab shows "My workouts" and "Team workouts". Team workouts open in the same editor and save to `orgs/{orgId}/workouts`, showing who saved last. "Copy to team" on one of the coach's own workouts; "Copy to my workouts" on a team workout. Editing or copying a team workout first adds the custom exercises it uses that the coach lacks to their own library (from the snapshots), so the editor can name them; saving snapshots the custom exercises again, keeping another coach's that the saver lacks. Planning (`PlanSheet`) picks from both; a team workout is marked "Team". Deleting asks first and leaves workouts already planned for clients as they are. Code: `src/trainer/TeamWorkouts.tsx` and `teamWorkouts.ts` (lazy, Firebase), pure helpers `toTeamWorkout` / `missingExercises` / `ownCopy` in `src/trainer/model.ts`.
- Client detail tabs:
  - **Plan**: month calendar with the trainer's planned workouts (move, remove), the client's own plan, and done sessions. Tapping a planned workout shows it in full (groups, exercises, sets and targets, notes) with Edit (until it is done), Move and Remove; tapping a done session shows what the client did, set by set, with the trainer's comments, like the Workouts tab. Works the same on phones.
  - **Workouts**: session history and read-only session detail.
  - **Nutrition** (when the nutrition module is on): the client's food log for one week at a time. A bar per day shows intake against the target in force that day (or against the week's largest day when no target is set). Under it, newest day first, every meal as the client entered it: time, meal, name, the description they typed for the AI estimate, kcal, protein, carbs, notes, how the numbers came about (AI estimate, entered by the client, or still waiting for an estimate, with the last error) and when it was logged. Each day shows its totals against the target and whether it is on target (±15%, `kcalStatus`). Reads only the week shown (`foodLogs` by date). Under each day the trainer's comments on it (`nutritionComments`): add, edit and remove their own while they may write and the client's nutrition module is on.
  - **Progress**: the Progress screen's training, records, body and nutrition charts on the client's data.
  - **Manage**: lead coach (`trainerSetLeadCoach`), modules and access end date (`trainerUpdateTrainee`), remove client (`trainerRemoveTrainee`).
- Planning: pick one of the coach's own or the team's workout templates, tap one or more days, pick one or more clients; one `assignedWorkouts` doc is written per client per day in one batch.
- Lazy-loaded route, so trainees never download the trainer code.
- Responsive. On wide screens it uses a multi-pane layout: client list | client detail | editor.
- Bulk planning:
  - plan a workout on several days for several clients in one action (7a, above)
  - copy a week from one client to others (7b): every coach's planned workouts of that week, created as the copying coach's (`assignedBy`), without the original's `updatedBy`
  - adjust dates, sets or targets across selected clients (7b)
- Nutrition per client: intake vs target (step line from versioned targets), macro split, adherence over a date range.
- Training per client: sessions per week, volume by muscle group, tonnage trend, PRs (same charts as the Progress screen spec, reused).
- **Workouts tab (everyone, not just trainers)**:
  - Tags on templates: added in the editor (free text, suggestions from tags already used), shown on each card, and a tag filter row above the list.
  - Select mode: pick several workouts, then add or remove a tag, archive or unarchive, or delete them (with a confirmation).
  - Duplicate with variations: from a workout, make 1–12 copies in one step, named from a pattern (e.g. "Upper A · Week {n}", editable per copy), keeping its groups, blocks and tags.
  - Accidental workouts: "Build manually" no longer saves an empty workout straight away; it is saved on the first Save. Leaving a new workout that has no exercises asks whether to discard it ("Looks like it was created by accident"). Workouts that already exist with no exercises are pointed out above the list, with a way to delete them.
- Overview across clients (the dashboard, shown when no client is picked; "Dashboard" on phones): one row per client for the week shown (Sunday to Saturday, with previous / next week):
  - Workouts: a strip of seven days marking days trained, planned workouts still to come and planned workouts missed, with sessions done and "n of m planned done".
  - Nutrition: seven bars of intake against the target (on target, under, over, waiting for estimates, nothing logged), with days on target out of the finished days logged in full (today and days with meals waiting for an estimate are left out) and the average intake on those days.
  - Last workout and access end (warning tones as in the client list).
  - Tapping the nutrition part opens that client's Nutrition tab at the same week, the workouts part their Workouts tab; tapping the name opens the client.
  - Reads only the week shown per client: its stats docs, `assignedWorkouts` by date and the targets in force (see "Trainer reads").
- Charts use Chart.js, already in the stack.

**Admin view: inside the app (ADR 0006)**
- A lazy view (`admin`, code in `src/admin/`), opened from More (the side nav on wide screens) by an account whose profile has `role: 'admin'` and `status: 'active'`. Only admins download its code.
- Nothing it reads is stored on the device: it uses a second, named Firebase app (`adminFirestore()` in `src/lib/firebase.ts`) with a memory-only Firestore cache and in-memory auth, signed in by copying the app's user and signed out with it. Callables go through the app's Functions instance.
- Online only. Data is read live while the view is open; with no connection it says so ("You're offline…"), and a failed action says why. No polling: it reacts to the browser's online and offline events and to Firestore's own state.
- Phones: one list at a time (users, organizations, invites); picking a user or an organization opens its panel in place of the list, with Back. Wide screens: list and panel side by side.
- `/admin/` redirects to the app. A browser where the app is in legacy mode cannot show the admin view (it never signs in).
- Users table with filters (role, status, expiring soon; the org of each coach and client), pending approvals, invite links, bulk expiry edits.
- **Organizations** tab: every org with its status, end date, coaches and clients used of their limits. "New organization" (`adminCreateOrg`). An org panel: name, contact, logo, end date, plan modules, seat and coach limits, status (`adminUpdateOrg`); its coaches with their roles (change role, remove: `orgSetCoachRole`, `orgRemoveCoach`); "Invite a coach" (`adminInvite` role trainer); "Close organization" (`adminCloseOrg`), which says how many coaches and clients change and asks to confirm.
- A "Move trainers into organizations" banner while any trainer has no `orgId` (`adminMigrateOrgs`, §2b).
- User panel, "Change role" (`adminChangeRole`): "Make trainer" for a personal user or trainee (into an existing org with an org role, or a new org of one: name, end date, plan modules, seats), and "Make personal user" for a coach, which says whether the org closes (last coach) and how many clients then move to a 7-day trial and how many open invites are revoked, and asks to confirm.
- Shows profiles only, never user logs (enforced by rules, not by the UI).

## 7. Build order

Phases keep their original numbers; they are built in the order listed (reordered 2026-12-10).

- **Phase 1.** Foundation: Firebase project, Google sign-in, `requestAccess`, profile doc, `computeAccess`, pending screen, mode detection, rules for `users` and `invites`. **Done.**
- **Phase 5.** Admin view (first a separate entry, moved into the app by ADR 0006): pending list, approve, expiry, plan modules, seat limits. Invite links were added with Phase 4. **Done.**
- **Phase 3.** `FirestoreSync`, data rules, read-only and module gating in the UI. Built as its own path for account mode; the Drive code stays as it is (legacy installs only). **Done.**
- **Phase 4.** Invites: token links, `previewInvite`, `acceptInvite`, accept screen, QR display. Adds invite links to the admin view. **Done.** Trainers create client invites from the Clients tab (moved from Profile in Phase 7a). The in-app invite list by `emailHint` came with Phase 7b. Not built yet: accepting on a legacy install, which only shows a notice until Phase 8.
- **Phase 6.** Trainer client view, read side: Clients tab, client list, per-client plan calendar, session history, training and nutrition charts. **Done.** Code in `src/trainer/` (lazy chunk); the charts reuse `ProgressTabs` from the Progress view.
- **Phase 7a.** Trainer client view, write side, first part: planning workouts for one or several clients (`assignedWorkouts`), module toggles and trainee expiry (`trainerUpdateTrainee`), removing a client (`trainerRemoveTrainee`). Invites move from Profile to the Clients tab. Phases 6 and 7a were moved ahead of Phase 10 on 2026-12-11 at the user's request. **Done.** Clients see trainer-planned workouts on Today and in Plan and start them like templates; they cannot change them (pull-only `assignedWorkouts` store). The trainer callables and the `assignedWorkouts` rules are tested on the emulators but not deployed to production yet.
- **Phase 10.** Desktop layout: the main app uses the width of a laptop or desktop screen (navigation and content laid out for wide screens) instead of a stretched phone layout. Mobile stays as it is. The Clients tab is already responsive (list | detail on wide screens). **Done.** From 1024px a side nav (icon rail, labels from 1280px) replaces the bottom nav and More sheet, and views centre their content at a per-view width, with two columns where they fit (`src/styles/desktop.css`).
- **Phase 7b.** Trainer client view, write side, rest: `trainerSetTargets`, session comments, copying a week between clients, overview across clients, `leaveTrainer` for trainees, `listMyInvites`. **Done.** Trainers set a client's calorie target from Manage (then only the trainer can change it; the client's Profile shows "Set by <trainer>"), comment on sessions (clients see them on Today and the session page), copy a planned week to another week and other clients from the Plan tab, and see every client's week when no client is picked ("This week" on phones). Trainees can leave their trainer from Profile. Invites take an optional email; the pending screen lists invites sent to the user's email and opens them without the link. Tested on the emulators, not deployed to production yet. Still open from §6a: adjusting dates or sets across selected clients in bulk.
- **Trainer workout details, editing planned workouts, nutrition comments, Workouts tab rework**, added 2026-12-14 at the user's request (§6a, §2 "Nutrition comments" and "Workout tags"). Adds the `nutritionComments` collection and `tags` on workouts (rules change: deploy the rules before the app).
- **Trainer dashboard and client nutrition log**, added 2026-12-14 at the user's request (§6a): the overview becomes a dashboard with workout and nutrition bars per client and week navigation, and the client view gets a Nutrition tab with every meal the client logged. Read-only for the trainer; no rules or functions change.
- **Admin role changes** (ADR 0004), added 2026-12-15 at the user's request: personal user or trainee to trainer, and trainer to personal user with their clients moved to a 7-day trial. New callable `adminChangeRole`; no rules change.
- **Organizations** (ADR 0005, §2b), added 2026-12-16 at the user's request: a team of coaches shares its clients, subscription and workout templates. New `orgs` collection with shared `workouts`, org callables, the rules move from `trainerId` to `orgId`, `adminMigrateOrgs` moves existing trainers. Deploy order: functions, run the migration, then rules and app.
- **Phase 3b.** Change-only sync and per-user stats (§5, "Change-only sync" and "Per-user stats"), added 2026-12-11 to keep reads and listener costs down. **Done.** Tested on the emulators, not deployed to production yet.
- **Free trial and trainee grace** (ADR 0003), added 2026-12-11. **Done.** Self-signups start a 14-day trial; the app shows the days left, then read-only with the contact email (`VITE_CONTACT_EMAIL`); the admin view has a Trials tab. Trainees get the 7-day grace. Tested on the emulators, not deployed to production yet.
- **Phase 2.** Sync adapter refactor: move existing Drive code behind `SyncAdapter`. No behavior change. Moved later: account and legacy installs never sync both ways, so Phase 3 does not need it; it is done together with Phase 8, where Drive data flows into Firestore.
- **Phase 8.** Legacy claim migration and Drive restore on a new device.
- **Phase 9.** Later: legacy sunset, 4 Percent Training onto the platform.

## 8. Open items

- Legacy sunset date and policy (deferred).
- One user, two organizations: v1 is strict one-org; module-split model under consideration.
- Restricting coaches to some clients of their org (ADR 0005, option E): not in v1.
- ~~On a trainer transfer, whether the new trainer sees the full history or only data from the link date.~~ Decided (ADR 0003): the full history, for now.
- End-to-end encryption to hide user data from the operator (deferred).
- ~~Grace period for trainees.~~ Decided (ADR 0003): 7 days, like personal users.
- Where nutrition logs live in IndexedDB today.
- Check that the old `/iron-log/` GitHub Pages path still reaches legacy users after the repo rename.
- TODO: sync the `admin` custom claim from the profile role (ADR 0002, option C). A Cloud Function trigger on `users/{uid}` would set or clear the claim when `role`/`status` change. Until then the claim may disagree with the role and must not be checked anywhere.
