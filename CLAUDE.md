# Raise That Bar

A serverless PWA for planning strength workouts and tracking progress. Hosted on GitHub Pages at app.raisethatbar.com. Local-first (IndexedDB), with Google Drive sync planned for a later phase.

This document is the single source of truth for the data model, intended UX, and build order. Update it as decisions evolve — never let code drift ahead of this spec without first updating the spec.

---

## Project goals

- **Plan workouts day by day.** No fixed week structure. Plan one day, ten days, or skip ahead — each planned date is its own record.
- **Workouts are grouped.** A typical day looks like: Warm-up → Mobility → Build-ups → Hypertrophy/Main → Cool-down. Groups are part of the workout template, not a UI convention.
- **Library is CSV-mergeable.** The exercise library lives as a CSV in the repo. The user edits it in their editor of choice, commits, and the app re-imports it via merge-by-id.
- **Sessions reflect reality.** A session can be planned (from a template), freestyle (no template), or diverged (started from template, modified during). All three are the same `session` record shape.
- **Add on the fly.** Mid-session, the user can add blocks, groups, or whole extra exercises. The session diverges from the template silently — that's allowed and expected.
- **Track progress meaningfully.** Charts per exercise, PRs, calendar, weekly consistency, bodyweight trend.
- **Offline-first.** Service worker caches the shell. IndexedDB persists everything.
- **Phase 2: Drive sync.** Schema is already sync-ready (every record has `updatedAt`); the wiring comes later.

---

## Tech stack & constraints

- **Vanilla JS, no build step.** Static files served from GitHub Pages. No bundler, no transpiler.
- **IndexedDB** for storage. Thin wrapper in `db.js`.
- **Chart.js via CDN**, cached by service worker for offline use.
- **Plain HTML/CSS** with CSS variables for theming.
- **No frameworks.** If a third-party library is proposed, justify it against the no-build constraint and the offline requirement.
- **Mobile-first.** The app is primarily used on a phone in the gym. Desktop should work but is not the primary target.

If a future need genuinely requires a build step (e.g., we want to use TypeScript or a component library), document the tradeoff in this file before introducing it.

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
- Organizations (ADR 0005, spec §2b): clients, the subscription (`expiresAt`, `planModules`, `seatLimit`, `coachLimit`) and shared workout templates belong to `orgs/{orgId}`, not to one trainer. Coaches are `role: 'trainer'` with `orgId` and `orgRole` (`manager` | `coach`); clients are `role: 'trainee'` with `orgId` and an optional lead coach (`leadCoachId` / `leadCoachName`, a label that grants nothing). Every coach of the org sees and coaches every client. The org doc is written only by callables (`functions/src/orgs.ts`, helpers in `org.ts`); clients and coaches read it directly (`useAccess` subscribes to it, `useOrg()` in `accountContext.ts`), and `computeAccess(profile, org, now)` layers the org over the profile. Team workouts live in `orgs/{orgId}/workouts` (`src/trainer/TeamWorkouts.tsx`, `teamWorkouts.ts`): read live, never synced to IndexedDB, real deletes. Coaches see the org in the Clients tab's Team screen (`TeamView.tsx`); the admin page has an Organizations tab (`src/admin/Orgs.tsx`). The old trainer fields (`trainerId`, `trainerName`, …, a trainer's `planModules` / `seatLimit`) are legacy, removed by `adminMigrateOrgs`. Deploy order: functions → run the migration from the admin banner → rules and app. Users see "team"; code and the admin page say "org" / "organization".
- Role changes (ADR 0004, amended by ADR 0005): `adminChangeRole` in `functions/src/roles.ts`, from "Change role" in the admin user panel. Personal user or client → coach of an existing org or manager of a new one; coach → personal user with the org's end date. When they were the org's last coach the org closes (`closeOrg`): its clients go on a 7-day personal trial (`CLIENT_TRIAL_DAYS`, `trial: true`) and its open invites are revoked; otherwise the clients stay with the org.
- Invites: `functions/src/invites.ts` (callables; only the token's sha256 is stored). The link `<origin>/#invite=<id>.<token>` is captured by `src/lib/invite.ts` in `main.tsx`; `AuthGate` shows `InviteScreen` after sign-in instead of requesting a pending profile. Admins create personal and coach invites in `/admin/` (Invites tab, or an organization's panel); coaches invite clients in the Clients tab (`src/trainer/TrainerInvites.tsx`) and managers invite coaches from the Team screen. Invites into an org carry `orgId` (and `orgRole` for coaches); the org's invites are listed with the `orgId` + `createdAt` index. Functions must `import './setup.js'` first so the region applies.
- Trainer Clients tab: `src/trainer/` (lazy route `clients`, in the bottom nav only for `role: 'trainer'`; Firebase code stays out of the main bundle). Lists every client of the coach's org (`useOrgMembers`), with "All clients" / "My clients" (lead coach) and the Team screen. Reads clients' data straight from Firestore; plans workouts by writing `users/{client}/assignedWorkouts/{id}` (removal = tombstone); manages modules, expiry and removal via the callables in `functions/src/trainer.ts`. Clients pull `assignedWorkouts` into a read-only IndexedDB store (`readOnly: true` in `src/sync/stores.ts`: never pushed, local writes blocked, server wins) and start them from Today/Plan; the session keeps `assignedId`. Phase 7b adds: `sessionComments` (trainer comments, the second pull-only store), calorie targets through `trainerSetTargets` (the write guard then blocks the client's own `calorieGoalLog` writes while `targetsSetBy` is `trainer`), copying a planned week (`CopyWeekSheet`), the all-clients dashboard (`ClientsOverview`: per-client workout strip and calorie bars for a chosen week, pure helpers `workoutDays` / `nutritionDays` in `src/trainer/model.ts`), the client's Nutrition tab (`ClientNutrition`: every meal as logged, a week at a time), `leaveTrainer` in Profile and `listMyInvites` on the pending screen (invites opened by id, the verified email standing in for the token). Reads (spec §5, "Trainer reads"): each client tab reads only what it shows, on open; the client list and dashboard read stats docs (`useLastWorkout`, `useClientStats`), not sessions or food logs; the Workouts tab and the sent-invites lists page through `usePagedQuery` (`src/lib/pagedQuery.ts`; invites need the `invitedBy` + `createdAt` index in `firestore.indexes.json`). Since then: on the Plan tab a planned workout or a logged session opens a detail view (`PlanDetails.tsx`: targets via `formatTarget`, Edit / Move / Remove, the session with its comments); "Edit for this day" rewrites that one `assignedWorkouts` doc through `AssignedEditor` (`editedAssigned` in `data.ts`, never the template); day-of-eating comments are `nutritionComments` (the third pull-only store, module `nutrition`, shown on the client's Nutrition tab under that day's food as "From your coach"); session and day comments share `CommentThread.tsx`. A trainer can also start "Plan for clients" from the Workouts tab (`PlanRequest.workoutId` preselects it).
- Nutrients (`docs/spec/nutrition.md`): protein, carbs, fiber and fat, in grams, next to calories. Every one is always estimated (one batched AI request, as before) and stored on food logs; `NutrientSet` only decides what a user sees (`src/lib/nutrients.ts`, mirrored in `functions/src/validate.ts`). `useNutrients()` (`src/hooks/useNutrients.ts`) = the profile's `nutrients`, else the org's, else `DEFAULT_NUTRIENTS` (fat hidden); legacy mode keeps the user's own choice in `meta.preferences.nutrients`. The admin sets a personal user's (`adminUpdate`) and an org's default (`adminCreateOrg` / `adminUpdateOrg`); a coach sets a client's or puts them back on the default (`trainerUpdateTrainee`, `nutrients: null`). Coaches always see all four. Targets (`calorieGoalLog` / `targets`) carry optional `proteinG`, `carbsG`, `fatG`, `fiberG` (whole grams, 0..2000) versioned with the kcal; `suggestMacros` in `src/lib/calories.ts` gives starting points. The coach's Manage tab shows the client's body details, BMR and maintenance (`ClientTargets.tsx`); form pieces shared by Profile, Manage and admin are in `src/components/NutrientFields/`. Day summaries in stats docs have `fat` and `fiber` (older days lack them: read through `daySummary`).
- Hydration (`docs/spec/nutrition.md` §6, nutrition module): bottles (`bottles` store / collection; the three defaults in `src/lib/hydration.ts` are stored only once changed) and one `waterLog` / `waterLogs` doc per tap. The water card (Nutrition tab; Today keeps its bottle shelf), the bottle sheet and the goal form are `src/components/Water/`. The day's goal is `waterGoalFor(target, profile)`: a coach's `waterMl` on their target (`trainerSetTargets`) wins over the user's own `waterGoalMl` on the body profile. Coaches see each day's water on the client's Nutrition tab. Sync never lets a pulled doc undo a local delete that is still unconfirmed (`decide`'s `pendingDeleteAt`).
- Nutrition tab (`docs/spec/nutrition.md` §7, nutrition module): view `nutrition` in `src/views/Nutrition/` (Day: the plate, nutrient cards, meals, the full water card; Week: seven plates and averages). The plate's maths is `src/lib/plate.ts` (pure, unit-tested), drawn by `PlateSvg`. The meal list, add-meal sheet and estimate-all live there, not in `TodayView`. Today keeps a nutrition card that opens the tab, the bottle shelf (`WaterCard` `variant="shelf"`) and the week strip with workout, calorie and water streaks.
- Admin view: separate page at `/admin/` (`admin/index.html` → `src/admin/`), a second Vite input. Needs `role: 'admin'` and `status: 'active'` on the caller's `users/{uid}` profile (ADR 0002; the `admin` custom claim is kept but unused). Memory-only Firestore cache, no service worker caching (`public/sw.js` skips `/admin`).
- Firebase project `raise-that-bar` (`.firebaserc`): Firestore `(default)` Standard in `eur3`, Cloud Functions in `europe-west1`. Local web config lives in the gitignored `.env.local`; CI reads it from GitHub repo variables.
- Tests: `npm test` (unit), `npm run test:emulators` (rules + functions; needs JDK 21+). Local dev against emulators: `npm run emulators` + `npm run seed:emulator` (test accounts: "Subina's team" with manager Subina, coach Ravi and clients Asha and Bikash (lead coach Subina), plus two team workouts; an admin, a pending user, a user on the free trial; pick them in the emulator sign-in popup) + `npm run dev:emulator`.

---

## Data model

Six IndexedDB object stores. All records carry `updatedAt` (ms since epoch). Built-in exercises use stable string ids like `ex_pullup`; user-added records use `ex_custom_<random>` or `<prefix>_<random>`.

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
{ key: "schema_version", value: 1 }
{ key: "activeSession", value: <session record being edited live> }
{ key: "preferences", value: { unit: "kg", restTimerSound: true, ... } }
{ key: "library_csv_url", value: "https://raw.githubusercontent.com/.../library.csv" }
{ key: "sync", value: { lastPushedAt, lastPulledAt, deviceId } }   // phase 2
```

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

`library.csv` lives at the repo root. Format:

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

The "Import library" action lives in the menu. The CSV URL is configurable via meta but defaults to a path in the same repo.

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
- Choice: Restore from Drive, or Start Fresh.
- Start Fresh → 3-step setup wizard: (1) name + units, (2) personal details — sex, DOB, height, current weight (logged as today's bodyweight), (3) calorie goal — activity level → BMR/maintenance (Mifflin–St Jeor) → preset (cut/maintain/bulk) or custom kcal, saved via `addCalorieGoal`. Steps 2–3 are skippable; everything stays editable in Profile.

### Today
- Week strip: each day tile = workout completion (accent fill + check). An outer rounded ring in `--kcal` colour shows calorie intake vs. that day's goal. A day "hits" calories at ±15% of goal (`kcalStatus` in `src/lib/calories.ts`); over +15% turns the ring red. Calories hit without a workout = tinted tile with a `--kcal` check; both hit = tile split diagonally accent / `--kcal`. `--kcal` is set per theme so it never collides with the accent.
- Date header.
- If active session: session UI (timer, groups, blocks, sets).
- Otherwise:
  - Today's plan (workouts scheduled for today, with "Start" buttons).
  - "Start freestyle" button.
  - "Log bodyweight" small entry.
  - Quick stats: streak, this week, all-time.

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

### History
- Session list, reverse chronological.
- Each row: date, workout name, exercise count, total volume, duration.
- Tap → session detail (read-only or with edit).
- Filter chip: "All" / "Planned" / "Unplanned".

### Progress
- Exercise selector at top.
- Charts per exercise: top-set weight, estimated 1RM (Epley: `w * (1 + r/30)`), volume (kg × reps).
- Weekly consistency bar chart (last 12 weeks).
- Bodyweight trend chart.
- PRs list across all exercises.

### Help
- `src/help/`: help topics in a sheet from the bottom (centred dialog on wide screens), dismissed by the backdrop, Escape or ×. Open one with `<HelpButton topic label />` (ⓘ icon) or `<HelpLink topic>text</HelpLink>`; the sheet and its content load lazily.
- Topics are Markdown files in `src/help/topics/` registered in `topics/index.ts` with their images and videos imported as assets (bundled, so the service worker caches them). `src/help/markdown.ts` is a small parser (no dependency) rendered as React elements, never HTML: headings, paragraphs, lists, quotes, `**bold**`, `*italic*`, `` `code` ``, links (`help:<topic>` opens another topic), `:::do` / `:::dont` / `:::tip` boxes, and media on a line of its own: `![alt](file "caption")` for an image, a video file (.mp4/.webm/.mov) or a YouTube link (youtube-nocookie embed). Only http(s), same-site, `mailto:` and `help:` URLs are kept.
- Topic `meals` ("How to add a meal": dos and don'ts, example screenshots): ⓘ next to the Nutrition heading on Today and in the add-meal sheet, after a "too vague" error, and in the daily-limit note.

### Exercises
- Searchable, filterable by category/muscle/equipment.
- Tap → detail with video.
- Add custom exercise.
- Menu actions: Import library CSV, Export user-added exercises as CSV, Archive/unarchive.

### Settings (in menu)
- Unit preference (kg/lb default for new exercises).
- Library CSV URL.
- Export all data (JSON).
- Import data (JSON).
- Wipe all data.
- (Phase 2) Connect Google Drive, sync now.

---

## File map

```
index.html                      Shell, view containers
styles.css                      Theme + components
app.js                          App logic, view rendering, event wiring
db.js                           IndexedDB wrapper
sw.js                           Service worker (cache shell + chart.js CDN)
manifest.webmanifest            PWA manifest
library.csv                     Built-in exercise library
icons/                          App icons
.nojekyll                       Tells GitHub Pages to serve files as-is
README.md                       User-facing docs
CLAUDE.md                       This file — for future Claude Code sessions
```

If `app.js` exceeds ~1500 lines, split into modules (`session.js`, `progress.js`, `plan.js`, etc.) loaded as separate `<script>` tags. Until then, single file is simpler.

---

## Build order

Each phase should ship in a working state before moving on. Don't half-build phase N to start phase N+1.

### Phase 1 — Foundation (current state, partially built)
- [x] Static shell, manifest, service worker, icons
- [x] IndexedDB wrapper
- [x] Bottom nav, view switching
- [ ] Schema migration to the data model in this doc *(prior code uses a simpler schema — needs updating)*
- [ ] Library CSV import
- [ ] Exercises view with search, filters, video modal

### Phase 2 — Workouts & sessions
- [ ] Workout template editor (groups, blocks, drag-reorder)
- [ ] Today view: start planned or freestyle session
- [ ] Active session UI: groups collapsible, set rows render based on exercise type
- [ ] Add block / add group / skip block / add cardio mid-session
- [ ] Save as template from a session
- [ ] Finish session → save to history

### Phase 3 — Planning
- [ ] Calendar plan view with drag-drop
- [ ] Tap-to-edit day
- [ ] Visual distinction: planned / completed / unplanned dots
- [ ] Today reads from plan and offers planned workouts

### Phase 4 — Progress
- [ ] History list with filter chips
- [ ] Session detail view
- [ ] Progress charts (top set, est 1RM, volume) per exercise
- [ ] Weekly consistency
- [ ] PRs list
- [ ] Bodyweight log + trend chart

### Phase 5 — Drive sync (later)
- [ ] OAuth via Google Identity Services (no server)
- [ ] Snapshot push: serialize all stores, upload as `rtb-backup.json` to app folder
- [ ] Snapshot pull + merge by `updatedAt` per record
- [ ] Conflict resolution: newer `updatedAt` wins per record
- [ ] Sync triggers: on app open, after finishing a session, manual button
- [ ] Settings UI for connect/disconnect

---

## Coding conventions

- **DOM helpers:** `$(sel)` and `$$(sel)` for query, `uid()` for ids. Already in `app.js`.
- **No external state library.** A plain `state` object plus explicit re-render functions per view. Don't over-engineer to React/Redux territory.
- **Re-render after mutation.** When state changes, call the relevant `renderX()`. The DOM is rebuilt from state — don't try to do surgical updates.
- **Persist immediately.** Any input change writes through to IndexedDB on `input` event (not `change`) so reload never loses data. Pattern is in current `app.js`.
- **Denormalize names** in sessions and history records. Renames in templates/exercises shouldn't rewrite history.
- **Update `updatedAt`** on every mutation. This is what Phase 5 sync depends on.
- **Escape user input** rendered as HTML. `escapeHtml()` helper exists.
- **Type:** Poppins (`--display`, `--body`) for titles, text, labels and buttons, written in sentence case: no `text-transform: uppercase`, no wide letter-spacing. DM Mono (`--num`) only where digits need to line up: timers, set inputs, kcal and macro columns, stat values, calendar day numbers, chart axes.
- **Wide screens** (≥1024px) are styled only in `src/styles/desktop.css`, loaded last: side nav instead of the bottom nav, content centred at a per-view `--page-max`. A new view gets its width and centring there; view stylesheets stay mobile-only.

---

## What NOT to do

- Don't introduce a build step or framework without updating this doc and explaining the tradeoff.
- Don't store IDs as numbers or autoincrement. String ids are stable across exports/imports/syncs.
- Don't use `change` events on inputs — use `input` so values save as the user types. (We hit this bug already.)
- Don't apply `display: <something>` to elements that also use the `[hidden]` attribute. The global `[hidden] { display: none !important; }` rule in `styles.css` covers this, but don't fight it.
- Don't delete records on archive. Archive is a flag (`archived: true`); deletion is reserved for explicit user intent.
- Don't treat the CSV as live state. It's a merge source. The DB is truth.
- Don't reflexively suggest server-side anything. The app is local-first by design. Drive sync (phase 5) is OAuth-direct from the browser.

---

## Known issues from prior build

- Earlier code used a flatter schema (`session.exercises[].sets[]` with no group structure). Migration: detect schema_version meta, run a one-time upgrade that wraps existing exercises into a single "Main" group with `groupType: "main"`.
- Earlier templates were `{ name, exerciseIds: [...] }` — flat. Same migration: wrap into one "Main" group.
- Earlier sets only had weight/reps. Migration: pad with `time/distance/rpe: null`.

Write the migration as part of Phase 1 so any user who tries the prior version doesn't get a broken state.

---

## Open decisions for future sessions

- **Periodization layer.** Currently the plan is just dates. If user wants mesocycles ("weeks 1–4 are accumulation"), how do we express that? Possible answer: a `cycle` store with `{ id, name, startDate, endDate, notes }` and an optional `cycleId` on plan records.
- **Exercise variations.** Should "Wide-grip Pull-Up" and "Close-grip Pull-Up" be siblings of "Pull-Up", or a single Pull-Up with a `variation` field? Currently: separate exercises, each with its own id. Revisit if the library balloons.
- **Per-set rest timer.** UI question, not data — should starting a set start a timer; should completing a set start the rest timer? Possibly auto-fill from `block.restSec`.

Decide these as they come up; don't speculatively code them.
