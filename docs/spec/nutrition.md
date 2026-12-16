# Nutrition: macros, fiber and targets

Status: built (2026-12-16), sections 1 to 5. Hydration (§6) comes next, in its own PR.

Asked for by the user: "include fiber too, not too much detail, but have the admin set what they can see", "the trainers need to set protein and other macro goals", and "while managing the user, show the client's weight, height and the wizard details to get a calorie estimate, also for the protein". Decided with the user: the admin sets which nutrients a user sees; a coach can change it per client.

## 1. Nutrients

Calories are always tracked. Four nutrients go with them, in grams:

| Key | Shown as | Default |
|---|---|---|
| `protein` | Protein | shown |
| `carbs` | Carbs | shown |
| `fiber` | Fiber | shown |
| `fat` | Fat | hidden |

`NutrientSet = { protein: boolean; carbs: boolean; fat: boolean; fiber: boolean }`; `DEFAULT_NUTRIENTS` is the table's default column (`src/lib/nutrients.ts`, mirrored in `functions/src/validate.ts`).

**Every nutrient is always estimated and stored.** Visibility only decides what a user sees: hiding one never loses data, and showing it later shows its history.

### Who sees what

`nutrients?: NutrientSet` is stored on:
- `users/{uid}`: for a personal user, set by the admin (`adminUpdate`); for a client, set by any coach of their org (`trainerUpdateTrainee`), and removed (`nutrients: null`) to go back to the org's default.
- `orgs/{orgId}`: the default for the org's clients and coaches, set by the admin (`adminCreateOrg`, `adminUpdateOrg`).

What a user sees: `visibleNutrients(profile, org)` = the profile's `nutrients`, else the org's, else `DEFAULT_NUTRIENTS`. Coaches looking at a client (Nutrition tab, dashboard) always see all four.

Legacy mode has no admin: the user picks the nutrients themselves in Profile ("Nutrients to track"), stored in `meta.preferences.nutrients`.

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

**Today.** Under the kcal bar, one pill per visible nutrient: "58 / 120 g protein" with a target, "58 g protein" without. Over a protein or fiber target is good; over a fat or carbs target turns the pill to the "over" style. Each meal row lists its visible nutrients.

**Add-meal sheet.** An input per visible nutrient; the AI fills all four (hidden ones are saved too).

**Progress.** Average per day and a chart per visible nutrient (fat and fiber added).

**Profile → Calorie goal** (users who set their own targets): under the kcal goal, a gram target per visible nutrient with "Suggest" (fills from §3). When a coach sets the targets, the read-only card lists them too. Legacy mode adds "Nutrients to track".

**Coach → client → Manage** (nutrition module on):
- **Body and estimate**: latest weight (with its date), height, age, sex and activity level, from the client's `bodyProfile/profile` and latest `bodyweight` (two single-doc reads, on open). From them, BMR and maintenance; the cut / maintain / bulk presets (`GOAL_PRESETS`) as buttons that fill the kcal target; "Suggest macros" fills the grams from §3. Missing details are named ("No height yet: ask them to add it in Profile").
- **Targets**: kcal plus a gram field per nutrient the client sees, from a date, with a note (`trainerSetTargets`).
- **Nutrients shown**: four checkboxes and "Use the team's default" (`trainerUpdateTrainee`).

**Admin.** User panel of a personal user: "Nutrients shown". Organization panel: "Nutrients shown to clients" (the org default).

## 5. Callables and rules

- `trainerSetTargets({ uid, date, targetCalories, note?, proteinG?, carbsG?, fatG?, fiberG? })`.
- `trainerUpdateTrainee({ uid, modules?, expiresAt?, nutrients? })`: `nutrients` is a full `NutrientSet`, or `null` to use the org's default.
- `adminUpdate({ uid, …, nutrients? })`: personal users only (a client's is their coaches').
- `adminCreateOrg` / `adminUpdateOrg`: optional `nutrients`.
- Rules: food logs accept `fat` and `fiber`; own targets accept the four gram targets. Profiles and orgs stay written by functions only.

Deploy order: rules and functions, then the app (the new app writes fields the old rules refuse).

## 6. Hydration

Next PR; specified here before it is built.
