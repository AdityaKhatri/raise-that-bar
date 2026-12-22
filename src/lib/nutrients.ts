// The nutrients tracked with calories (docs/spec/nutrition.md §1). Every one is
// always estimated and stored; a NutrientSet only decides what a user sees.
// Mirrored in functions/src/validate.ts (DEFAULT_NUTRIENTS, parseNutrients).

export type Nutrient = 'protein' | 'carbs' | 'fiber' | 'fat';
export type NutrientSet = Record<Nutrient, boolean>;

/** Display order. */
export const NUTRIENTS: readonly Nutrient[] = ['protein', 'carbs', 'fiber', 'fat'];

export const DEFAULT_NUTRIENTS: NutrientSet = { protein: true, carbs: true, fiber: true, fat: true };

export const NUTRIENT_LABEL: Record<Nutrient, string> = { protein: 'Protein', carbs: 'Carbs', fiber: 'Fiber', fat: 'Fat' };
/** Short form for meal rows: "24g P". */
export const NUTRIENT_SHORT: Record<Nutrient, string> = { protein: 'P', carbs: 'C', fiber: 'Fi', fat: 'F' };

/** Chart and pill colour per nutrient: the CSS variables in styles/global.css. */
export const NUTRIENT_COLOR: Record<Nutrient, string> = {
  protein: 'var(--protein)', carbs: 'var(--carbs)', fiber: 'var(--fiber)', fat: 'var(--fat)',
};

/** The target field of each nutrient on a calorie goal (calorieGoalLog). */
export const TARGET_FIELD = { protein: 'proteinG', carbs: 'carbsG', fiber: 'fiberG', fat: 'fatG' } as const;
export type TargetField = (typeof TARGET_FIELD)[Nutrient];

/** Over a protein or fiber target is fine; over carbs or fat is "over". */
export const MORE_IS_FINE: Record<Nutrient, boolean> = { protein: true, fiber: true, carbs: false, fat: false };

/** A client's nutrients are their coaches' to choose; everyone else picks their own. */
export function choosesOwnNutrients(profile: { role?: string } | null | undefined): boolean {
  return profile?.role !== 'trainee';
}

/**
 * What a user sees (docs/spec/nutrition.md §1). A client: their coaches' set,
 * else their org's, else the app's. Everyone else: their own choice (`own`,
 * from the body profile) first.
 */
export function visibleNutrients(
  profile: { role?: string; nutrients?: NutrientSet | null } | null | undefined,
  org: { nutrients?: NutrientSet | null } | null | undefined,
  own?: NutrientSet | null,
): NutrientSet {
  const set = { ...DEFAULT_NUTRIENTS, ...(org?.nutrients ?? {}), ...(profile?.nutrients ?? {}) };
  return own && choosesOwnNutrients(profile) ? { ...set, ...own } : set;
}

export function shownList(set: NutrientSet): Nutrient[] {
  return NUTRIENTS.filter(n => set[n]);
}

export function sameNutrients(a: NutrientSet, b: NutrientSet): boolean {
  return NUTRIENTS.every(n => a[n] === b[n]);
}

/** Gram targets as edited in a form: null = no target. */
export type Grams = Record<Nutrient, number | null>;

/** Upper bound of a gram target (rules and trainerSetTargets: 0..2000). */
export const MAX_TARGET_G = 2000;

/** The gram targets of a calorie goal. */
export function gramsOf(goal: Partial<Record<TargetField, number | null>> | null | undefined): Grams {
  return {
    protein: goal?.proteinG ?? null, carbs: goal?.carbsG ?? null,
    fiber: goal?.fiberG ?? null, fat: goal?.fatG ?? null,
  };
}

/** The fields to write on a calorie goal: whole grams in range; a cleared target is left out. */
export function targetFields(g: Grams): Partial<Record<TargetField, number>> {
  const out: Partial<Record<TargetField, number>> = {};
  for (const n of NUTRIENTS) {
    const v = g[n];
    if (v != null && Number.isFinite(v)) out[TARGET_FIELD[n]] = Math.min(MAX_TARGET_G, Math.max(0, Math.round(v)));
  }
  return out;
}

/** Suggested grams (suggestMacros) as form values, only for the nutrients shown. */
export function suggestedGrams(
  current: Grams, shown: NutrientSet,
  s: { proteinG: number | null; carbsG: number; fatG: number; fiberG: number },
): Grams {
  const next = { ...current };
  for (const n of NUTRIENTS) {
    if (shown[n]) next[n] = s[TARGET_FIELD[n]];
  }
  return next;
}

/** The gram targets of a goal as text: "Protein 140 g · Fiber 30 g" (shown nutrients only). */
export function gramsText(g: Grams, shown: NutrientSet): string {
  return shownList(shown)
    .filter(n => g[n] != null)
    .map(n => `${NUTRIENT_LABEL[n]} ${g[n]} g`)
    .join(' · ');
}
