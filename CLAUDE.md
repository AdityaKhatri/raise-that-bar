# Raise That Bar

A PWA for planning strength workouts, logging sessions and food, and tracking progress. Hosted on GitHub Pages at app.raisethatbar.com. Local-first: every view reads and writes IndexedDB. In account mode (Firebase) the data also syncs to Firestore, and coaches in an organization see and plan for their clients.

This document is the source of truth for the rules: data model, UX and conventions. Specs in `docs/spec/` and decisions in `docs/adr/` hold the detail; `src/types/index.ts` holds the exact record shapes. Update the docs before the code, never after.

---

## Project goals

- **Plan workouts day by day.** No fixed week structure. Each planned date is its own record.
- **Workouts are grouped.** A typical day: Warm-up → Mobility → Build-ups → Main → Cool-down. Groups are part of the workout template, not a UI convention.
- **Library is CSV-mergeable.** The exercise library is `public/library.csv`, merged by id.
- **Sessions reflect reality.** Planned (from a template), freestyle, or diverged: all the same `session` shape. Mid-session, blocks, groups and exercises can be added on the fly.
- **Nutrition and water.** Meals estimated by AI (or typed), macro targets, the plate, hydration (`docs/spec/nutrition.md`).
- **Track progress meaningfully.** Charts per exercise, PRs, streaks, weekly consistency, bodyweight, calories and water.
- **Offline-first.** The service worker caches the shell; IndexedDB persists everything; sync catches up when online.
- **Coaching.** Organizations of coaches plan workouts, set targets and comment for their clients (`docs/spec/subscriptions.md`).

---

## Tech stack & constraints

- **React 19 + TypeScript + Vite.** One entry point: `index.html` → `src/main.tsx`. `npm run build` runs `tsc -b` and `vite build`.
- **No state library, no UI kit, no router.** Component state and small hooks; `App.tsx` switches views by `ViewId`. Plain CSS per view with CSS variables for themes (`src/styles/global.css`, wide screens in `src/styles/desktop.css`).
- **IndexedDB** through `src/db/` (one module per store, `connection.ts` for the database). Every write goes through `idbPut` / `idbPutMany` / `idbDelete` so account mode can sync it.
- **Firebase** (Auth, Firestore, Cloud Functions in `functions/`) only in account mode, loaded lazily so legacy mode never downloads it.
- **Charts** are hand-drawn SVG (`src/views/Progress/`). **three.js** draws the body model in Analyze only, which is lazy-loaded; the muscle regions and heat-map colour other views use are in `src/views/Analyze/muscles.ts` (no three.js).
- **Service worker** `public/sw.js`, hand-written: caches the shell and built assets.
- **Deploy:** pushing to `main` runs `.github/workflows/deploy.yml` (build → GitHub Pages). Firestore rules and functions deploy by hand with the Firebase CLI, before the app when both change.
- **Tests:** Vitest. Pure logic lives in `src/lib/`, `src/stats/`, `src/sync/` and `*/model.ts` files with `*.test.ts` next to them.
- **Mobile-first.** Used on a phone in the gym; desktop works through `desktop.css`.
- **New dependencies** need a reason that beats writing the code: bundle size and offline use matter.

### AI integration

AI features (e.g. calorie estimation from food description) call a **Cloudflare Worker proxy** that forwards requests to the Gemini Flash API. The proxy URL is configured via `VITE_GEMINI_PROXY_URL` in the `.env` file (dev default: `http://localhost:8787/ai`).

**Canonical pattern for all AI calls — use `callGemini()` in `src/lib/mealEstimator.ts`** (it throws with a user-facing message instead of returning `null`; the sketch below shows the contract):

```ts
const GEMINI_PROXY_URL = import.meta.env.VITE_GEMINI_PROXY_URL as string;

async function callGemini(prompt: string): Promise<string | null> {
  try {
    const res = await fetch(GEMINI_PROXY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return text.replace(/```json|```/g, '').trim();
  } catch {
    return null;
  }
}
```

Meal estimation is **always batched**: `estimateMeals([{ id, description }])` sends the meals as one JSON array in a **single request** (one call against the proxy's 3/min rate limit) and expects a JSON array back keyed by `id`, one result per meal (`status: "success" | "failure"`). The single-meal "Calculate from AI" button uses the same function with one item.

**Offline / AI-down meal logging.** A meal can be saved with only a description (≥ 2 words, ≥ 6 chars — `isDescriptionDetailed`). Each `nutritionLog` carries `estimateState`:
- `pending` — description only, `kcal: 0`, awaiting AI (failure reason kept in `estimateError`)
- `ai-triggered` — numbers from AI, untouched
- `user-updated` — numbers typed or edited by the user

Today shows a pending banner (count across all dates). Each tap sends up to `MAX_MEALS_PER_REQUEST` (50) pending meals in one request — never-tried meals first, then oldest — and the button reads "Estimate 50 of 153" when there are more; the user taps again for the next batch (no automatic looping). Progress excludes days with pending meals from averages and energy balance. `nutritionLog` records carry `updatedAt` so sync merges correctly.

**Daily limit.** At most `DAILY_AI_ESTIMATES` (30) meals a day get an AI estimate (`src/lib/aiQuota.ts`: counted per meal sent, per local day, per device in IndexedDB `meta.aiEstimateUsage`; a failed request is not counted). `estimateMeals` applies it: it sends only what is left and returns the rest as `{ ok: false, limited: true, error: AI_LIMIT_MESSAGE }` without a request. Limited meals stay pending with no `estimateError`. Once the limit is reached, the add-meal sheet turns "Calculate from AI" off, and both it and the pending banner (button "Tomorrow") show "That's too many estimates in a day. Don't worry, you'll be able to do this in bulk tomorrow." with a link to the meal help.

Proxy contract: `POST <PROXY_URL>` with `{ "prompt": string }` → raw Gemini API JSON. The client builds the prompt and parses the response. On failure, `estimateMeals` returns per-meal `{ ok: false, error }` (never throws) — show the error / "AI unavailable — try again or enter manually", never an auth prompt.

### Accounts & subscriptions (Firebase)

Decided in `docs/adr/0001-firebase-multi-tenant-subscriptions.md`; implementation reference is `docs/spec/subscriptions.md` (build order in its §7). **Phases 1 (foundation), 5 (admin view), 3 and 3b (Firestore sync, change-only sync and stats), 4 (invites), 6, 7a and 7b (trainer Clients tab), 10 (desktop layout) and organizations (ADR 0005) are built**; the rest are not.

- `meta.mode` (`'legacy' | 'account'`) is set once per install by `src/access/mode.ts`. Existing data → `legacy` (the app exactly as before, no Firebase loaded). Empty install → `account` (sign-in gate). With no `VITE_FIREBASE_*` config the app stays legacy and saves no mode.
- `src/access/ModeGate.tsx` wraps the app in `main.tsx`; the account gate (`AuthGate.tsx`, Firebase SDK) is lazy-loaded.
- `src/access/computeAccess.ts` is the pure client mirror of the rules; `useAccess()` subscribes to `users/{uid}`.
- Account-mode sync: `src/access/AccountSync.tsx` runs `src/sync/firestoreSync.ts` for the signed-in user. `src/sync/stores.ts` maps stores to `users/{uid}/…` collections and mirrors the rules' field lists: add a field there and in `firestore.rules` together. Every write must go through `idbPut` / `idbPutMany` / `idbDelete` in `src/db/connection.ts` so it syncs and passes the write guard (`src/db/changes.ts`); the `*Quiet` variants are for the sync engine only.
- Change-only sync (spec §5, "Change-only sync"): every doc under `users/{uid}` carries `syncedAt` = `serverTimestamp()`, required by the rules' `stamped()`. Any new write path (app, trainer, callable, trigger, script) must set it, or devices never see the doc. Listeners read only `syncedAt` past a per-collection watermark; a new device pulls the last 35 days of dated stores, and views fetch older docs through `ensureHistory` / `useHistory` (`src/sync/history.ts`).
- Per-user stats (spec §5, "Per-user stats"): Firestore triggers in `functions/src/stats.ts` keep session summaries, day totals and bodyweights in `users/{uid}/stats` (pull-only store `stats`). Views read history-wide numbers (streak, totals, charts, records, "Prev:") through `src/hooks/useStats.ts`, which merges them with local records (`src/stats/derive.ts`) — not by loading every session or food log.
- Access (ADR 0001, ADR 0003): a self-signup starts a 14-day free trial (`requestAccess` writes an active personal profile with `trial: true`, no grace after it); legacy claims wait as pending. Personal users and trainees get a 7-day grace after access ends; trainers none. `computeAccess` mirrors `canWrite` in `firestore.rules`: change both together. What the user is told (trial days left, grace, read-only, who to contact) is `src/access/accessNotice.ts`; the contact address is `VITE_CONTACT_EMAIL` (`src/lib/contact.ts`).
- Views read `useModules()` / `useCanWrite()` from `src/access/accountContext.ts` (all on in legacy mode) to hide modules that are off and write actions when read-only. Data hooks reload on remote changes via `useDataChanged`.
- Profiles are written only by Cloud Functions (`functions/`); clients never write `users/{uid}` (`firestore.rules`).
- Organizations (ADR 0005, spec §2b): clients, the subscription (`expiresAt`, `planModules`, `seatLimit`, `coachLimit`) and shared workout templates belong to `orgs/{orgId}`, not to one trainer. Coaches are `role: 'trainer'` with `orgId` and `orgRole` (`manager` | `coach`); clients are `role: 'trainee'` with `orgId` and an optional lead coach (`leadCoachId` / `leadCoachName`, a label that grants nothing). Every coach of the org sees and coaches every client. The org doc is written only by callables (`functions/src/orgs.ts`, helpers in `org.ts`); clients and coaches read it directly (`useAccess` subscribes to it, `useOrg()` in `accountContext.ts`), and `computeAccess(profile, org, now)` layers the org over the profile. Team workouts live in `orgs/{orgId}/workouts` (`src/trainer/TeamWorkouts.tsx`, `teamWorkouts.ts`): read live, never synced to IndexedDB, real deletes. Coaches see the org in the Clients tab's Team screen (`TeamView.tsx`); the admin view has an Organizations tab (`src/admin/Orgs.tsx`). The old trainer fields (`trainerId`, `trainerName`, …, a trainer's `planModules` / `seatLimit`) are legacy, removed by `adminMigrateOrgs`. Deploy order: functions → run the migration from the admin banner → rules and app. Users see "team"; code and the admin view say "org" / "organization".
- Role changes (ADR 0004, amended by ADR 0005): `adminChangeRole` in `functions/src/roles.ts`, from "Change role" in the admin user panel. Personal user or client → coach of an existing org or manager of a new one; coach → personal user with the org's end date. When they were the org's last coach the org closes (`closeOrg`): its clients go on a 7-day personal trial (`CLIENT_TRIAL_DAYS`, `trial: true`) and its open invites are revoked; otherwise the clients stay with the org.
- Invites: `functions/src/invites.ts` (callables; only the token's sha256 is stored). The link `<origin>/#invite=<id>.<token>` is captured by `src/lib/invite.ts` in `main.tsx`; `AuthGate` shows `InviteScreen` after sign-in instead of requesting a pending profile. Admins create personal and coach invites in the admin view (Invites tab, or an organization's panel); coaches invite clients in the Clients tab (`src/trainer/TrainerInvites.tsx`) and managers invite coaches from the Team screen. Invites into an org carry `orgId` (and `orgRole` for coaches); the org's invites are listed with the `orgId` + `createdAt` index. Functions must `import './setup.js'` first so the region applies.
- Invite emails (`docs/spec/invite-email.md`, ADR 0007): with an address entered, the invite forms pass `sendEmail: true` (`emailFields`) and the callable emails the link after the invite commits (`withEmail`, `functions/src/mail/inviteMail.ts`); `InviteLink` shows "Emailed to …" or why not. A failed email never fails the invite. Sent through Resend by `functions/src/mail/send.ts` (one `fetch`, no SDK; the emulators only log). The email's text and HTML are `functions/src/shared/inviteEmail.ts` (pure, tested from `src/lib/inviteEmail.test.ts`). From `noreply@raisethatbar.com`, replies to the org's contact email or `hello@raisethatbar.com`. Links use the `APP_URL` parameter (`functions/.env`), never a caller's value. At most `DAILY_INVITE_EMAILS` (30) a day per inviter in `mailQuota/{uid}` (functions only); admins have no limit. The callables bind the secret `RESEND_API_KEY` (`off` until the provider is set up), so it must exist before functions deploy.
- Trainer Clients tab: `src/trainer/` (lazy route `clients`, in the bottom nav only for `role: 'trainer'`; Firebase code stays out of the main bundle). Lists every client of the coach's org (`useOrgMembers`), with "All clients" / "My clients" (lead coach) and the Team screen. Reads clients' data straight from Firestore; plans workouts by writing `users/{client}/assignedWorkouts/{id}` (removal = tombstone); manages modules, expiry and removal via the callables in `functions/src/trainer.ts`. Clients pull `assignedWorkouts` into a read-only IndexedDB store (`readOnly: true` in `src/sync/stores.ts`: never pushed, local writes blocked, server wins) and start them from Today/Plan; the session keeps `assignedId`. Phase 7b adds: `sessionComments` (trainer comments, the second pull-only store), calorie targets through `trainerSetTargets` (the write guard then blocks the client's own `calorieGoalLog` writes while `targetsSetBy` is `trainer`), copying a planned week (`CopyWeekSheet`), the all-clients dashboard (`ClientsOverview`: per-client workout strip and calorie bars for a chosen week, pure helpers `workoutDays` / `nutritionDays` in `src/trainer/model.ts`), the client's Nutrition tab (`ClientNutrition`: every meal as logged, a week at a time), `leaveTrainer` in Profile and `listMyInvites` on the pending screen (invites opened by id, the verified email standing in for the token). Reads (spec §5, "Trainer reads"): each client tab reads only what it shows, on open; the client list and dashboard read stats docs (`useLastWorkout`, `useClientStats`), not sessions or food logs; the Workouts tab and the sent-invites lists page through `usePagedQuery` (`src/lib/pagedQuery.ts`; invites need the `invitedBy` + `createdAt` index in `firestore.indexes.json`). Since then: on the Plan tab a planned workout or a logged session opens a detail view (`PlanDetails.tsx`: targets via `formatTarget`, Edit / Move / Remove, the session with its comments); "Edit for this day" rewrites that one `assignedWorkouts` doc through `AssignedEditor` (`editedAssigned` in `data.ts`, never the template); day-of-eating comments are `nutritionComments` (the third pull-only store, module `nutrition`, shown on the client's Nutrition tab under that day's food as "From your coach"); session and day comments share `CommentThread.tsx`. A trainer can also start "Plan for clients" from the Workouts tab (`PlanRequest.workoutId` preselects it).
- Nutrients (`docs/spec/nutrition.md`): protein, carbs, fiber and fat, in grams, next to calories. Every one is always estimated (one batched AI request, as before) and stored on food logs; `NutrientSet` only decides what a user sees (`src/lib/nutrients.ts`, mirrored in `functions/src/validate.ts`). `useNutrients()` (`src/hooks/useNutrients.ts`) = the profile's `nutrients`, else the org's, else `DEFAULT_NUTRIENTS` (fat hidden); legacy mode keeps the user's own choice in `meta.preferences.nutrients`. The admin sets a personal user's (`adminUpdate`) and an org's default (`adminCreateOrg` / `adminUpdateOrg`); a coach sets a client's or puts them back on the default (`trainerUpdateTrainee`, `nutrients: null`). Coaches always see all four. Targets (`calorieGoalLog` / `targets`) carry optional `proteinG`, `carbsG`, `fatG`, `fiberG` (whole grams, 0..2000) versioned with the kcal; `suggestMacros` in `src/lib/calories.ts` gives starting points. The coach's Manage tab shows the client's body details, BMR and maintenance (`ClientTargets.tsx`); form pieces shared by Profile, Manage and admin are in `src/components/NutrientFields/`. Day summaries in stats docs have `fat` and `fiber` (older days lack them: read through `daySummary`).
- Hydration (`docs/spec/nutrition.md` §6, nutrition module): bottles (`bottles` store / collection; the three defaults in `src/lib/hydration.ts` are stored only once changed) and one `waterLog` / `waterLogs` doc per tap. The water card (Nutrition tab; Today keeps its bottle shelf), the bottle sheet and the goal form are `src/components/Water/`. The day's goal is `waterGoalFor(target, profile)`: a coach's `waterMl` on their target (`trainerSetTargets`) wins over the user's own `waterGoalMl` on the body profile. Coaches see each day's water on the client's Nutrition tab. Sync never lets a pulled doc undo a local delete that is still unconfirmed (`decide`'s `pendingDeleteAt`).
- Nutrition tab (`docs/spec/nutrition.md` §7, nutrition module): view `nutrition` in `src/views/Nutrition/` (Day: the plate, nutrient cards, meals, the full water card; Week: seven plates and averages). The plate's maths is `src/lib/plate.ts` (pure, unit-tested), drawn by `PlateSvg`. The meal list, add-meal sheet and estimate-all live there, not in `TodayView`. Today keeps a nutrition card that opens the tab, the bottle shelf (`WaterCard` `variant="shelf"`) and the week strip with workout, calorie and water streaks.
- Push notifications (`docs/spec/notifications.md`, account mode only): FCM tokens per device in `pushTargets/{uid}` (top level, written only by the callables in `functions/src/push/`, read by its owner, never synced). Messages are data-only and drawn by `public/sw.js` (no Firebase in the service worker); a tap opens `#open=today|nutrition/<date>|session/<id>` (`src/lib/push.ts`). Profile → Notifications (`NotificationsCard.tsx`): "All notifications" and Water / Food / Comments switches, "Send a test". The Firebase side is `src/access/push.ts` (lazy). Reminder times are `REMINDER_SLOTS` in `functions/src/shared/push.ts`. Coach comments push through `functions/src/push/comments.ts` (bursts counted); water and food reminders through `pushReminders` (`functions/src/push/reminders.ts`, every 15 minutes, `dueSlot` / `nextDueAt`); all copy and the protein foods are in `functions/src/shared/pushCopy.ts`. Protein ideas respect `diet` on the body profile and prefer the user's usual meals (each day's `top` meal in the nutrition stats doc). Needs `VITE_FIREBASE_VAPID_KEY`; without it the card is hidden.
- Admin view (ADR 0006, spec §6a): lazy view `admin` (`src/admin/`), in More / the side nav only for a profile with `role: 'admin'` and `status: 'active'` (ADR 0002; the `admin` custom claim is kept but unused). Its Firestore reads go through `adminFirestore()` (`src/lib/firebase.ts`): a second, named Firebase app with a memory-only cache and in-memory auth that follows the app's sign-in, so no other user's data is stored on the device. Online only, with clear errors; no polling. Callables use the app's `firebase().functions`. `/admin/` (`public/admin/index.html`) only redirects to the app.
- Firebase project `raise-that-bar` (`.firebaserc`): Firestore `(default)` Standard in `eur3`, Cloud Functions in `europe-west1`. Local web config lives in the gitignored `.env.local`; CI reads it from GitHub repo variables.
- Tests: `npm test` (unit), `npm run test:emulators` (rules + functions; needs JDK 21+). Local dev against emulators: `npm run emulators` + `npm run seed:emulator` (test accounts: "Subina's team" with manager Subina, coach Ravi and clients Asha and Bikash (lead coach Subina), plus two team workouts; an admin, a pending user, a user on the free trial; pick them in the emulator sign-in popup) + `npm run dev:emulator`.

---

## Data model

IndexedDB database `iron-log` (the old name, kept so existing data survives), version in `DB_VERSION` (`src/db/connection.ts`). All records carry `updatedAt` (ms since epoch). Ids are strings: built-in exercises use stable ids like `ex_pullup`; everything else `<prefix>_<random>` (`uid()` in `src/lib/ids.ts`). Exact shapes: `src/types/index.ts`; a field-by-field reference with the Firestore side: `docs/data-model.html`.

| Store | Key | What | Firestore (`users/{uid}/…`) |
|---|---|---|---|
| `exercises` | `id` | Library and custom exercises | `exercises` |
| `workouts` | `id` | Templates | `workouts` |
| `plan` | `date` | Planned workouts per day | `plan` |
| `sessions` | `id` | Logged workouts | `sessions` |
| `bodyweight` | `date` | Daily weight | `bodyweight` |
| `profile` | `id` (`'profile'`) | Body details, units, water goal | `bodyProfile` |
| `nutritionLog` | `id` | Meals (food logs) | `foodLogs` |
| `calorieGoalLog` | `id` | Calorie and gram targets, versioned by date | `targets` |
| `bottles` | `id` | The user's water bottles | `bottles` |
| `waterLog` | `id` | One per water tap | `waterLogs` |
| `assignedWorkouts` | `id` | Workouts a coach planned (pull-only) | `assignedWorkouts` |
| `sessionComments` | `id` | Coach comments on sessions (pull-only) | `sessionComments` |
| `nutritionComments` | `id` | Coach comments on days of eating (pull-only) | `nutritionComments` |
| `stats` | `id` | Server-kept summaries (pull-only) | `stats` |
| `meta` | `key` | Settings and app state, below | not synced |

The local and Firestore names differ for four stores; `src/sync/stores.ts` maps them. Renaming a store needs an IndexedDB migration, so leave the names. New stores and indexes come with a `DB_VERSION` bump and a `contains` check in `createStores`. There is no migration from the pre-React prototype's flat schema (decided 2026-12-20: never written, no longer needed).

The core shapes:

### `exercises` — library, keyed by `id`

```ts
{
  id: string,                  // "ex_pullup", "ex_custom_abc123"
  name: string,                // "Pull-Up"
  muscleGroup: string,         // primary: "back", "chest", "legs", "core", "full-body", ...
  secondaryMuscles: string[],  // ["biceps", "shoulders"]
  equipment: string,           // "bodyweight", "barbell", "dumbbell", "cable", "machine", "kettlebell", "band", "other"
  category: string,            // "warmup", "stretching", "muscle", "cardio", "cooldown"
  videoUrl: string | null,     // any YouTube URL format; we extract the id at render time
  defaultUnit: string | null,  // "kg" | "lb" | "sec" | "min" | null
  source: "library" | "custom",
  archived: boolean,
  updatedAt: number
}
```

### `workouts` — reusable templates, keyed by `id`

```ts
{
  id: string,                  // "w_upper_a", "w_custom_xyz"
  name: string,                // "Upper Body A"
  notes: string,
  groups: [
    {
      id: string,              // local id within this workout, e.g. "g1"
      name: string,            // free-form display: "Hypertrophy"
      groupType: string,       // fixed: "warmup" | "mobility" | "activation" | "main" | "accessory" | "cardio" | "cooldown"
      blocks: [
        {
          id: string,
          exerciseId: string,
          targetSets: number | null,
          targetReps: string | null,    // string to allow ranges: "6-8", "AMRAP", "10"
          targetWeight: number | null,
          targetTime: number | null,    // seconds
          targetDistance: number | null,// meters
          restSec: number | null,
          notes: string
        }
      ]
    }
  ],
  archived: boolean,
  tags?: string[],             // ≤ 10, lower case, each 1..40 chars
  updatedAt: number
}
```

### `plan` — daily schedule, keyed by `date`

```ts
{
  date: string,                // "2026-04-30" ISO
  workouts: [
    { workoutId: string, note: string }
  ],
  notes: string,               // day-level notes
  updatedAt: number
}
```

Empty/rest days are simply absent from the store. Multiple workouts in one day = multiple entries in the array.

### `sessions` — logged workouts, keyed by `id`

```ts
{
  id: string,
  date: string,                // "2026-04-30" ISO
  startedAt: number,
  finishedAt: number | null,
  durationMs: number | null,
  workoutId: string | null,    // null = freestyle
  workoutName: string,         // denormalized — preserved against template renames
  unplanned: boolean,          // true = added on the fly, not in plan for this date
  groups: [
    {
      id: string,
      name: string,
      groupType: string,
      blocks: [
        {
          id: string,
          exerciseId: string,
          exerciseName: string,    // denormalized
          skipped: boolean,
          skipReason: string,
          sets: [
            {
              completed: boolean,
              weight: number | null,
              reps: number | null,
              time: number | null,
              distance: number | null,
              rpe: number | null,
              notes: string
            }
          ]
        }
      ]
    }
  ],
  notes: string,
  estimatedKcal?: number | null, // calories burned, estimated on finish
  assignedId?: string | null,    // the coach-planned workout it started from
  updatedAt: number
}
```

When a session is started from a template, copy the template's groups/blocks structure into the session and convert `targetSets: 4` into 4 empty `set` entries with `completed: false`. From that moment, the session is the truth — edits don't go back to the template.

### `bodyweight` — daily weight log, keyed by `date`

```ts
{
  date: string,                // "2026-04-30"
  weight: number,
  unit: "kg" | "lb",
  notes: string,
  updatedAt: number
}
```

### `meta` — settings & app state, keyed by `key`

```ts
{ key: "mode", value: "legacy" | "account" }          // src/access/mode.ts, set once per install
{ key: "onboarding_done", value: true }
{ key: "activeSession", value: <session being logged> }
{ key: "preferences", value: { unit, restTimerSound, theme, nutrients? } }
{ key: "library_imported_at", value: <ms> }
{ key: "aiEstimateUsage", value: { date, count } }     // src/lib/aiQuota.ts
{ key: "sync", value: { ... } }                        // legacy Drive backup state
```

Other stores the other features use (Today's water, the coach's tabs, …) are described with their feature below.

---

## Sets are uniform

Every set has the same shape (weight, reps, time, distance, rpe, notes, completed). Most fields are `null` most of the time. The **UI** decides which inputs to render based on the exercise's `category` and `defaultUnit`:

| Exercise category / kind | Inputs shown |
|---|---|
| Strength (defaultUnit: kg/lb) | weight + reps |
| Bodyweight strength | reps (+ optional weight for weighted variants) |
| Stretching, hold | time |
| Cardio | time + optional distance |
| Warm-up rotations / dynamic | reps OR time, depending on exercise's defaultUnit |

`rpe` is always available as an optional secondary input — small "+RPE" toggle.

This decision keeps storage, sync, export, and history queries simple. The branching lives in the rendering layer, where it's cheap.

---

## CSV library format

`public/library.csv`, served as is and fetched by the app. Format:

```csv
id,name,muscleGroup,secondaryMuscles,equipment,category,videoUrl,defaultUnit
ex_pullup,Pull-Up,back,"biceps,shoulders",bodyweight,muscle,https://youtu.be/eGo4IYlbE5g,
ex_bench_press,Bench Press,chest,"triceps,shoulders",barbell,muscle,https://youtu.be/rT7DgCr-3pg,kg
ex_world_greatest,World's Greatest Stretch,full-body,,bodyweight,stretching,https://youtu.be/cM_5N5fY1k4,sec
ex_joint_rotations,Joint Rotations,full-body,,bodyweight,warmup,,sec
```

### Merge rules on import

- `id` is the merge key. Edit a row, reimport → updates that exercise.
- New `id` → inserted with `source: "library"`.
- `id` exists in DB but missing from CSV → **left alone**, not deleted.
- User-added exercises (`source: "custom"`) → never touched by import.
- `secondaryMuscles` is a comma-separated string within a quoted CSV field → split on import.
- After successful merge, store the import timestamp in `meta` for display.

The app re-merges the deployed `library.csv` on every launch (`syncLibraryFromGitHub` in `src/lib/library.ts`).

---

## YouTube video handling

- CSV stores any YouTube URL: `youtube.com/watch?v=X`, `youtu.be/X`, `youtube.com/shorts/X`, `youtube.com/embed/X`.
- App extracts the video id at render time with a small regex helper.
- "Watch" button on an exercise opens a **modal with embedded `youtube-nocookie.com` iframe**, plus an "Open in YouTube" fallback link.
- Modal keeps the user inside the app — important during a session so state isn't lost.

Reference helper:

```js
function extractYouTubeId(url) {
  if (!url) return null;
  const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/);
  return m ? m[1] : null;
}
```

---

## Views & UX

### Onboarding (first launch)
- Legacy mode: Restore from Drive, or Start Fresh. Account mode: the sign-in gate first (`src/access/`).
- Start Fresh → 3-step setup wizard: (1) name + units, (2) personal details — sex, DOB, height, current weight (logged as today's bodyweight), (3) calorie goal — activity level → BMR/maintenance (Mifflin–St Jeor) → preset (cut/maintain/bulk) or custom kcal, saved via `addCalorieGoal`. Steps 2–3 are skippable; everything stays editable in Profile.

### Today
- Week strip (Saturday to Friday): each day's square shows the workout, a ring in `--kcal` shows calories against that day's goal (±15 % is a hit, `kcalStatus` in `src/lib/calories.ts`; over turns it red), and a drop under it shows water. The header shows three streaks: workouts (from 1 day), calories and water (from 2).
- Date nav, then Workouts: planned and coach-planned workouts with Start, done sessions, "+ Workout" (pick a template) and "+ Freestyle".
- Nutrition card (a small plate, kcal of target, the nutrients, the nudge; opens the Nutrition tab) with "Add meal", and the bottle shelf (`docs/spec/nutrition.md` §7.4).
- With a session going: the active session (timer, groups, blocks, sets); finishing shows the summary.

### Nutrition
- `docs/spec/nutrition.md` §7: Day (the plate, nutrient cards, meals, water) and Week.

### Plan
- **Calendar view with drag-and-drop.** User-confirmed UX choice.
- Month grid; each cell shows planned workouts as small chips and completed sessions as colored dots.
- Drag a workout chip from one date to another → updates the relevant `plan` records.
- Tap a date → editor for that day: pick workouts from the templates list, add notes, save.
- "Today" button to snap back to current date.

### Workouts (templates)
- List of templates, grouped by archived/active.
- Tap to view/edit a template.
- Editor: name, notes, then ordered groups, each with ordered blocks. Drag to reorder both. Each block: pick exercise, set targets.
- "New workout" button. "Build manually" is not saved until the first Save (`blankWorkout`); leaving a new workout with no exercises asks "Discard this workout?" (`isNew` / `onDiscardNew` on `WorkoutEditor`, in Workouts, Plan and Today). A banner points out existing workouts with no exercises and selects them for review.
- Tags: optional `tags: string[]` on a workout (≤ 10, each 1..40 chars, lower case; mirrored in `firestore.rules`). Filter chips by tag; search matches tags. Pure helpers in `src/views/Workouts/workoutTools.ts`.
- Select mode: tag, archive/unarchive or delete many at once; duplicate one into N copies named from a pattern (`{name} · Week {n}`); trainers can plan the selected workout for clients.
- "Save as template" action available from a finished session.

### Progress
- Tabs: Training (per-exercise charts: top set, estimated 1RM by Epley `w * (1 + r/30)`, volume; weekly consistency), Records (PRs), Body (bodyweight), Nutrition (calories, macros, water, energy balance).
- History-wide numbers come from `useStats` (stats docs merged with local records), not from loading every session.

### Analyze
- Muscles worked over a period on a 3D body model (three.js), from the sessions' exercises.

### Help
- `src/help/`: help topics in a sheet from the bottom (centred dialog on wide screens), dismissed by the backdrop, Escape or ×. Open one with `<HelpButton topic label />` (ⓘ icon) or `<HelpLink topic>text</HelpLink>`; the sheet and its content load lazily.
- Topics are Markdown files in `src/help/topics/` registered in `topics/index.ts` with their images and videos imported as assets (bundled, so the service worker caches them). `src/help/markdown.ts` is a small parser (no dependency) rendered as React elements, never HTML: headings, paragraphs, lists, quotes, `**bold**`, `*italic*`, `` `code` ``, links (`help:<topic>` opens another topic), `:::do` / `:::dont` / `:::tip` boxes, and media on a line of its own: `![alt](file "caption")` for an image, a video file (.mp4/.webm/.mov) or a YouTube link (youtube-nocookie embed). Only http(s), same-site, `mailto:` and `help:` URLs are kept.
- Topic `meals` ("How to add a meal": dos and don'ts, example screenshots): ⓘ next to the Nutrition heading on Today and in the add-meal sheet, after a "too vague" error, and in the daily-limit note.

### Exercises
- Searchable, filterable by category/muscle/equipment.
- Tap → detail with video.
- Add custom exercise.
- Menu actions: Import library CSV, Export user-added exercises as CSV, Archive/unarchive.

### Profile & settings
- Profile, body details, calorie and gram targets, water goal, units, theme, the nutrients shown.
- Data: export / import JSON, wipe. Legacy mode: Google Drive backup (`src/context/SyncContext.tsx`, `src/lib/gapi.ts`, `src/lib/sync.ts`). Account mode: access and coach details instead.

---

## File map

```
index.html, src/main.tsx        App entry; ModeGate → App
src/App.tsx                     Shell: nav, view switching
src/views/<View>/               One folder per view, with its CSS
src/components/                 Shared components (Modal, Plate, Water, …)
src/hooks/                      Data hooks (useStats, useHistory, useDataChanged, …)
src/db/                         IndexedDB, one module per store
src/lib/                        Pure helpers and API clients
src/stats/, src/sync/           Derived stats; Firestore sync engine
src/access/                     Account mode: auth, access, invites
src/trainer/                    The coach's Clients tab (lazy)
src/admin/                      The admin view (lazy)
src/help/                       Help topics (Markdown)
src/styles/                     global.css (themes), desktop.css (≥1024px)
src/types/index.ts              Record shapes
functions/                      Cloud Functions (callables, triggers)
firestore.rules, firestore.indexes.json
public/                         sw.js, manifest, library.csv, icons, 3D models
scripts/                        Emulator seed, admin tools
docs/spec/, docs/adr/           Specs and decisions
tests/                          Rules and functions tests (emulators)
```

---

## Coding conventions

- **Ids:** `uid(prefix)` from `src/lib/ids.ts`. Dates are ISO `YYYY-MM-DD` strings; do date maths with `src/lib/date.ts` (`addDays`, `today`, `weekOf`, `dayOfWeek`, the weekday and month names, `formatDateRange`), not `Date#setDate` loops, and never `toISOString()` for a day (that is the UTC day).
- **Persist as the user types** during a session (`onChange` in React fires per keystroke), so a reload never loses data.
- **Local writes don't fire `useDataChanged`** (it is for remote changes): a view that writes bumps its own version to reload derived data.
- **Denormalize names** in sessions and history records. Renames in templates/exercises shouldn't rewrite history.
- **Update `updatedAt`** on every mutation: sync merges by it.
- **Popups use `Modal`** (`src/components/Modal`), never a new sheet or overlay. Yes/no questions use `ConfirmDialog` (same folder); short messages use `useToast` + `ToastContainer` (`src/components/Toast`).
- **Colours** come from CSS variables in `src/styles/global.css` (`--color-danger`, `--color-warn`, `--color-good`, `--kcal`, `--protein` / `--carbs` / `--fiber` / `--fat`, `--water`); no hex literals in components or view CSS. In SVG, set a variable colour through `style`, not the `fill` / `stroke` attribute.
- **No inline `style={{}}`** beyond values computed at runtime (widths, colours from data).
- **React renders text, never HTML.** Help Markdown is parsed into elements.
- **Type:** Poppins (`--display`, `--body`) for titles, text, labels and buttons, written in sentence case: no `text-transform: uppercase`, no wide letter-spacing. DM Mono (`--num`) only where digits need to line up: timers, set inputs, kcal and macro columns, stat values, calendar day numbers, chart axes.
- **Wide screens** (≥1024px) are styled only in `src/styles/desktop.css`, loaded last: side nav instead of the bottom nav, content centred at a per-view `--page-max`. A new view gets its width and centring there; view stylesheets stay mobile-only.

---

## What NOT to do

- Don't add a dependency, a state library or a router without updating this doc and explaining the tradeoff.
- Don't store IDs as numbers or autoincrement. String ids are stable across exports/imports/syncs.
- Don't apply `display: <something>` to elements that also use the `[hidden]` attribute. The global `[hidden] { display: none !important; }` rule in `src/styles/global.css` covers this, but don't fight it.
- Don't delete records on archive. Archive is a flag (`archived: true`); deletion is reserved for explicit user intent.
- Don't treat the CSV as live state. It's a merge source. The DB is truth.
- Don't move app logic to the server. The app is local-first; Cloud Functions only do what clients must not (profiles, invites, org changes, stats).

---

## Open decisions for future sessions

- **Periodization layer.** Currently the plan is just dates. If user wants mesocycles ("weeks 1–4 are accumulation"), how do we express that? Possible answer: a `cycle` store with `{ id, name, startDate, endDate, notes }` and an optional `cycleId` on plan records.
- **Exercise variations.** Should "Wide-grip Pull-Up" and "Close-grip Pull-Up" be siblings of "Pull-Up", or a single Pull-Up with a `variation` field? Currently: separate exercises, each with its own id. Revisit if the library balloons.
- **Per-set rest timer.** UI question, not data — should starting a set start a timer; should completing a set start the rest timer? Possibly auto-fill from `block.restSec`.

Decide these as they come up; don't speculatively code them.
