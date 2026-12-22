# Nutrition: macros, fiber and targets

Status: built (2026-12-16). Sections 1 to 5 in one PR, hydration (§6) in the next. The Nutrition tab (§7): building (2026-12-20).

Asked for by the user: "include fiber too, not too much detail, but have the admin set what they can see", "the trainers need to set protein and other macro goals", and "while managing the user, show the client's weight, height and the wizard details to get a calorie estimate, also for the protein". Decided with the user: the admin sets which nutrients a user sees; a coach can change it per client.

## 1. Nutrients

Calories are always tracked. Four nutrients go with them, in grams:

| Key | Shown as | Default |
|---|---|---|
| `protein` | Protein | shown |
| `carbs` | Carbs | shown |
| `fiber` | Fiber | shown |
| `fat` | Fat | shown |

`NutrientSet = { protein: boolean; carbs: boolean; fat: boolean; fiber: boolean }`; `DEFAULT_NUTRIENTS` is the table's default column (`src/lib/nutrients.ts`, mirrored in `functions/src/validate.ts`).

**Every nutrient is always estimated and stored.** Visibility only decides what a user sees: hiding one never loses data, and showing it later shows its history.

All four are shown by default (2026-12-22, asked for by the user: "add all, fiber, fat, carbs and protein by default for everyone. Add ability to hide it in settings or from the trainer if he/she is a trainee").

### Who sees what

`nutrients?: NutrientSet` is stored on:
- `bodyProfile/profile` (local store `profile`): **the user's own choice**, from Profile → "Nutrients to track". Personal users, coaches, admins and legacy installs. Synced like the rest of the body profile; `null` or absent = no choice made.
- `users/{uid}`: for a client, set by any coach of their org (`trainerUpdateTrainee`, the "Nutrients shown" card), and removed (`nutrients: null`) to go back to the org's default. For a personal user, the admin's setting (`adminUpdate`), which their own choice overrides.
- `orgs/{orgId}`: the default for the org's clients and coaches, set by the admin (`adminCreateOrg`, `adminUpdateOrg`).

What a user sees: `visibleNutrients(profile, org, own)`:
- **A client**: their coaches' set, else the org's, else `DEFAULT_NUTRIENTS`. Their own choice is ignored: Profile shows what they see and "Your coach chooses these".
- **Everyone else**: their own choice, else the profile's (admin-set), else the org's, else `DEFAULT_NUTRIENTS`.

Coaches looking at a client (Nutrition tab, dashboard) always see all four.

Legacy mode has no admin or coach: the user's own choice only. Installs that saved one before this in `meta.preferences.nutrients` keep it until they change it.

Where hidden nutrients disappear: Today (day totals, meal rows), the add-meal sheet (inputs), Progress (averages, charts) and Profile (targets).

## 2. Data

- **Food logs** (`nutritionLog` / `foodLogs`): add `fat?` and `fiber?` (grams, 0..5000), like `protein` and `carbs`. Rules (`isValidFoodLog`) and `src/sync/stores.ts` list them.
- **AI estimate**: the batch prompt also asks for `total_fat` and `total_fiber`; results carry `fat` and `fiber` (rounded, or null). Still one request per batch.
- **Stats** (`functions/src/shared/stats.ts`): day summaries add `fat` and `fiber` sums. Days summarised before this have none (read as 0); they had no fat or fiber logged anyway.
- **Targets** (`calorieGoalLog` / `targets`): add optional daily gram targets `proteinG`, `carbsG`, `fatG`, `fiberG` (whole numbers, 0..2000; absent = no target for that nutrient). They are versioned with the calorie target: setting targets writes a new target doc with the kcal and the grams together. Rules (`isValidOwnTarget`), `trainerSetTargets` and the store's field list carry them.
- The implicit protein goal on Today (2 g per kg of the latest bodyweight) goes: Today compares against the targets that are set, and shows plain totals for the rest.

## 3. Suggested targets

`suggestMacros(kcal, weightKg)` in `src/lib/calories.ts`, used by Profile and by the coach's Manage tab. Rounded to 5 g:
- protein: 1.8 g per kg of bodyweight (needs a weight; none without one)
- fat: 25% of kcal, at 9 kcal per g
- fiber: 14 g per 1,000 kcal
- carbs: the kcal left after protein and fat, at 4 kcal per g (never below 0)

These are starting points to edit, not advice. Maintenance stays Mifflin–St Jeor × activity level, as in the onboarding wizard.

## 4. Screens

**Nutrition tab** (§7; this was on Today before it). One card per visible nutrient: "58 / 120 g protein" with a target, "58 g protein" without. Over a protein or fiber target is good; over a fat or carbs target turns the pill to the "over" style. Each meal row lists its visible nutrients.

**Add-meal sheet.** An input per visible nutrient; the AI fills all four (hidden ones are saved too).

**Progress.** Average per day and a chart per visible nutrient (fat and fiber added).

**Profile → Calorie goal** (users who set their own targets): under the kcal goal, a gram target per visible nutrient with "Suggest" (fills from §3). When a coach sets the targets, the read-only card lists them too. Legacy mode adds "Nutrients to track".

**Coach → client → Manage** (nutrition module on):
- **Body and estimate**: latest weight (with its date), height, age, sex and activity level, from the client's `bodyProfile/profile` and latest `bodyweight` (two single-doc reads, on open). From them, BMR and maintenance; the cut / maintain / bulk presets (`GOAL_PRESETS`) as buttons that fill the kcal target; "Suggest macros" fills the grams from §3. Missing details are named ("No height yet: ask them to add it in Profile").
- **Targets**: kcal plus a gram field per nutrient the client sees, from a date, with a note (`trainerSetTargets`).
- **Nutrients shown**: four checkboxes and "Use the team's default" (`trainerUpdateTrainee`).

**Admin.** User panel of a personal user: "Nutrients shown". Organization panel: "Nutrients shown to clients" (the org default).

## 5. Callables and rules

- `trainerSetTargets({ uid, date, targetCalories, note?, proteinG?, carbsG?, fatG?, fiberG?, waterMl? })` (`waterMl`: §6).
- `trainerUpdateTrainee({ uid, modules?, expiresAt?, nutrients? })`: `nutrients` is a full `NutrientSet`, or `null` to use the org's default.
- `adminUpdate({ uid, …, nutrients? })`: personal users only (a client's is their coaches').
- `adminCreateOrg` / `adminUpdateOrg`: optional `nutrients`.
- Rules: food logs accept `fat` and `fiber`; own targets accept the four gram targets. Profiles and orgs stay written by functions only.

Deploy order: rules and functions, then the app (the new app writes fields the old rules refuse).

## 6. Hydration

Status: built (2026-12-16), in its own PR after §1–5. Code: `src/lib/hydration.ts`, `src/components/Water/`, `src/db/bottles.ts`, `src/db/waterLog.ts`.

Asked for by the user: "add a hydration tracker, set goals of water, let the user add their bottles, and they tap their bottle to count the water. By default 300 ml, 500 ml and 1 l bottles. When adding a bottle, they pick its type (tumbler, cup, …) and its colour from a list. Make this part fun."

Hydration belongs to the `nutrition` module (no new module: plans, seats and the admin page stay as they are). Amounts are in millilitres; shown as "750 ml", or "1.5 L" from 1,000 ml up.

### 6.1 Data

- **Bottles** (IndexedDB `bottles`, Firestore `users/{uid}/bottles/{id}`, keyed by `id`, whole collection pulled):
  `{ id, name, ml, kind, color, order, archived, updatedAt }`
  - `name`: optional, ≤ 40 chars ("My blue tumbler"); empty shows "<size> <kind>".
  - `ml`: whole number, 50..3000.
  - `kind`: `bottle` | `tumbler` | `cup` | `mug` | `glass` | `shaker` | `flask` (each has its own drawing).
  - `color`: a key from `BOTTLE_COLORS` (`src/lib/hydration.ts`): `ocean`, `sky`, `mint`, `lime`, `sunny`, `peach`, `coral`, `berry`, `grape`, `slate`. A fixed list, so every colour works on both themes.
  - `order`: position on Today; `archived`: hidden, never deleted (old taps still name it).
  - Defaults: `bt_default_300` (300 ml glass, sky), `bt_default_500` (500 ml bottle, ocean), `bt_default_1000` (1 L bottle, mint). They are not stored until the user changes one: the shelf is the stored bottles plus every default whose id is not stored (so an empty install stays empty for `src/access/mode.ts`, and devices never duplicate them). Editing or archiving a default stores it under its fixed id.
- **Water log** (IndexedDB `waterLog`, Firestore `users/{uid}/waterLogs/{id}`, dated: the 35-day window):
  `{ id, date, ml, bottleId, time, createdAt, updatedAt }`, one doc per tap.
  - `ml`: 1..3000 (a part of a bottle is allowed); `bottleId`: the bottle tapped, or null for a typed amount.
  - Undo deletes the doc (tombstone, as for food logs).
- **Goal** (whole ml, 500..8000), from one of two places:
  - **A coach's**: `waterMl` on the targets doc (`calorieGoalLog` / `targets`), set with the kcal and grams through `trainerSetTargets`, versioned like them.
  - **The user's own**: `waterGoalMl` on the body profile (`bodyProfile/profile`), set in Profile and from the water card.
  - The day's goal (`waterGoalFor(target, profile)`): the active target's `waterMl` when a coach set that target and gave one, else the profile's `waterGoalMl`, else none. While a coach's water goal applies, the user sees it read-only ("Set by your coach"), as with calories.
  - "Suggest" gives 35 ml per kg of the latest bodyweight, rounded to 250 ml (2,500 ml without a weight). A starting point, not advice.
- Sync: an undo comes seconds after its tap, often before the server has confirmed it. A pulled doc never brings back a record this device deleted while that delete is unconfirmed and no older than the doc (`decide(local, remote, pendingDeleteAt)` in `src/sync/stores.ts`); this holds for every store.
- Rules: `bottles` and `waterLogs` are the owner's (nutrition module, `stamped()`, strict field lists, the values above), read by the org's coaches; `bodyProfile` accepts `waterGoalMl`; own targets accept `waterMl` too (same range). `src/sync/stores.ts` lists them. No stats trigger in v1: water history is read from `waterLogs` (`ensureHistory`), it is small.

### 6.2 The water card

On the Nutrition tab (§7.2), when the nutrition module is on; Today keeps only the bottle shelf (§7.4):
- **The day's glass**: a large glass that fills with an animated wave as the day's total rises, with "1.2 L of 2.5 L" and what is left ("1.3 L to go"). Without a goal: the total and a "Set a goal" link.
- **Bottle shelf**: the user's bottles as tappable drawings in their colour, each labelled with its size. A **tap logs the whole bottle**:
  - the bottle tips and pours, a "+500 ml" bubble floats up, the glass's wave rises, a short vibration (`navigator.vibrate`) where the phone has one;
  - an "Added 500 ml · Undo" toast for 5 s (a tap in the gym is easy to make by mistake).
- **Hold** a bottle (450 ms) to log part of it: ¼, ½, ¾, or a typed amount. An "Other amount" tile at the end of the shelf takes a typed amount (and is the way in without a long press).
- **Goal reached**: the tap that crosses the goal splashes droplets out of the glass; "Goal reached 💧" stays and the glass gets a shine. Days in a row at today's goal show as a small streak ("4 days in a row", from 2 days).
- The day's taps are listed small under the shelf ("09:10 500 ml bottle"), each removable.
- On past days (week strip) the card shows that day's water and taps can be added or removed, as meals can.
- `prefers-reduced-motion`: no pouring, waves or splash; the numbers still change.

### 6.3 Your bottles

From "Edit bottles" on the card: a sheet listing the bottles (move up and down, hide, edit; hidden ones can be put back) and "Add a bottle":
- **Type**: the seven kinds as drawings to pick from.
- **Size**: 250 / 300 / 500 / 750 ml / 1 L chips, or typed (50..3000 ml).
- **Colour**: the `BOTTLE_COLORS` swatches.
- **Name**: optional.
- A live preview of the bottle as it will sit on the shelf, wiggling when a choice changes.

### 6.4 Elsewhere

- **Progress → Nutrition**: a bar chart of the last 30 days against the goal, with the average over days with water. Only for the user's own Progress (a coach sees a client's water on the Nutrition tab).
- **Profile**: "Water goal" with Suggest, next to the calorie goal (read-only while a coach's applies).
- **Coach → client → Manage → Targets**: a "Water a day" field with Suggest, saved with the kcal and grams (`trainerSetTargets({ …, waterMl })`); empty leaves the client's own goal in charge.
- **Coach → client → Nutrition tab**: each day's water total next to its food, against the goal that applied.
- **Legacy mode**: all of it works locally (bottles and taps in IndexedDB, the goal in the profile).

### 6.5 Build order

`src/lib/hydration.ts` (colours, kinds, defaults, formatting, suggestion, goal; unit-tested) → stores, IndexedDB v8, sync specs, JSON export, rules and rules tests → `trainerSetTargets` `waterMl` and its tests → the water card and bottle sheet → Profile goal → Progress → coach's Nutrition tab → seed data (Asha has bottles and a few days of water) → docs.

## 7. The Nutrition tab

Asked for by the user: "having a separate tab for nutrition makes sense. Have a plate of meal and balance between carbs, fibre, protein on the plate itself", "water goes to nutrition too", and for Today: "easy access to bottles in the home screen, along with our streaks bar on top, they should have calories, exercise and water … the option to start a random workout similar to what we have right now. Do not make a lot of changes to the home page, but I do like the nutrition card". Mockup: the "Nutrition tab mockup" canvas.

### 7.1 Where it sits

A `nutrition` view, in the bottom nav after Plan (Today, Plan, Nutrition, Workouts, then Clients for coaches, then More) and in the side nav. Shown only with the nutrition module on (`isViewVisible`). Today's nutrition card opens it on the day Today shows.

### 7.2 Day

From the top:
- **Header**: the date ("Today" or "Sun 20 Dec"), "Nutrition", the meal help (ⓘ) and a Day / Week switch.
- **Day strip**: the week of the chosen day (from Saturday, as Today's), each day with its calorie ring; tap to change day. Future days can't be picked.
- **The plate** (`src/lib/plate.ts`, `PlateSvg`):
  - One wedge per **visible** nutrient of protein, carbs and fat that **has a target**. A wedge's size is that nutrient's share of the target calories (protein and carbs 4 kcal/g, fat 9). It fills from the centre outwards with the share eaten; past the target it spills an arc onto the rim.
  - Without targets: the wedges show the share of calories eaten (full, no fill), so the plate still shows the balance.
  - **Fiber** is not a wedge (it has few calories): six leaves on the rim, each one sixth of the fiber target (5 g without a target), filled as eaten. Hidden fiber: no leaves.
  - The centre: kcal eaten, and "of 2,200 kcal" with a target.
  - A **clean plate**: kcal and every wedge within ±15 % of target (`kcalStatus` 'hit'), fiber at or past target. It needs a gram target for at least one visible nutrient: with a calorie goal alone it would only repeat the calorie streak, and the tab suggests adding gram targets instead. Days in a row of clean plates show under the plate ("3 clean plates in a row", from 2).
- **Nutrient cards**: one per visible nutrient: eaten / target g, a bar, "64 g to go" or "20 g over" (over is fine for protein and fiber, `MORE_IS_FINE`). A tap opens a Modal: the meals that supplied it, largest first, and a few typical foods for what is left ("Typical amounts, not estimates of your food"; a fixed list in `plate.ts`, no AI request).
- **The nudge**: one line for the nutrient furthest from its target ("64 g protein to go. About a chicken breast."), or "Clean plate" when every wedge is full.
- **Pending estimates** banner (moved from Today), as before.
- **Meals**: grouped by meal as before; each row gets a small plate of its own (its macros' calorie shares), its grams under the name. Add, edit and remove as before.
- **From your coach**: the day's coach comments (moved from Today).
- **Water**: the full water card (§6.2).

### 7.3 Week

Read-only, for looking back. The week of the chosen day (Saturday to Friday):
- **Seven plates**, one per day (filled from that day's totals against that day's targets); clean plates get a green rim. Tap one to open that day.
- **Daily average** of kcal and each visible nutrient against the target, over the days with food logged, as bars.
- **Clean plates** and **water goal met**, each "n of" the week's days so far; under each plate a dot for each.
- **One line on the week**, from fixed rules: the nutrient most often short ("Protein was short on 4 of 7 days"), and the biggest spill ("Saturday: carbs 110 g over").
- Days come from the stats docs (`useNutritionDays`), so a week this device hasn't pulled still shows.

### 7.4 Today

Today keeps its layout. It changes in three places:
- **This week**: each day keeps its square (workout) and ring (calories), and gets a **water drop** under it that fills toward that day's water goal. The header shows three streaks: workouts (as now), calories (days in a row at 'hit') and water (days in a row at the goal), workouts from 1 day as now, calories and water from 2.
- **Nutrition**: the section becomes a card: a small plate, kcal of target, the visible nutrients in a line and the nudge. A tap opens the Nutrition tab on that day. "Add meal" stays in the section header and opens the add-meal sheet on Today.
- **Water**: the bottle shelf stays (`WaterCard` with `variant="shelf"`): the total against the goal, a bar, the bottles (tap, hold), Other, Undo. The glass, the day's taps and the goal live on the Nutrition tab.
- Workouts, "+ Workout" and "+ Freestyle" are unchanged.

### 7.5 Build order

`src/lib/plate.ts` (wedges, sector paths, clean plate, gaps, food ideas, week summary; unit-tested) → `PlateSvg` → meals code moved out of `TodayView` into `src/views/Nutrition/` (meal list, add-meal sheet, estimate-all) → the Nutrition tab (day, then week) → nav and visibility → Today (streaks, card, shelf) → desktop width → docs.
