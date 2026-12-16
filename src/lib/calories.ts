// Shared calorie / energy helpers (used by onboarding wizard, Profile and Today).

export const ACTIVITY_LEVELS: { value: number; label: string; sublabel: string }[] = [
  { value: 1.2,   label: 'Sedentary',         sublabel: 'desk job, little exercise' },
  { value: 1.375, label: 'Lightly active',    sublabel: '1–3 workouts / week' },
  { value: 1.55,  label: 'Moderately active', sublabel: '3–5 workouts / week' },
  { value: 1.725, label: 'Very active',       sublabel: '6–7 hard sessions / week' },
  { value: 1.9,   label: 'Athlete',           sublabel: '2× daily training' },
];

export const GOAL_PRESETS: { delta: number; label: string; sub: string }[] = [
  { delta: -500, label: '−500',     sub: 'Aggressive cut' },
  { delta: -250, label: '−250',     sub: 'Cut' },
  { delta: 0,    label: 'Maintain', sub: 'Stay put' },
  { delta: 250,  label: '+250',     sub: 'Lean bulk' },
  { delta: 500,  label: '+500',     sub: 'Bulk' },
];

export const LB_PER_KG = 2.20462;

export function toKg(weight: number, unit: 'kg' | 'lb'): number {
  return unit === 'lb' ? weight / LB_PER_KG : weight;
}

export function getAge(dateOfBirth: string | null): number | null {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth);
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
  return age;
}

/** Mifflin–St Jeor BMR. */
export function calculateBMR(weightKg: number, heightCm: number, age: number, sex: 'male' | 'female'): number {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  return sex === 'male' ? base + 5 : base - 161;
}

/** A day "hits" its calorie goal when intake lands within ±15% of the target. */
export const KCAL_HIT_TOLERANCE = 0.15;

export type KcalStatus = 'none' | 'partial' | 'hit' | 'over';

export function kcalStatus(total: number, goal: number | null): KcalStatus {
  if (!goal || total <= 0) return 'none';
  const ratio = total / goal;
  if (ratio > 1 + KCAL_HIT_TOLERANCE) return 'over';
  if (ratio >= 1 - KCAL_HIT_TOLERANCE) return 'hit';
  return 'partial';
}

/** Daily gram targets (docs/spec/nutrition.md §3). */
export interface MacroTargets {
  proteinG: number | null;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

const round5 = (n: number) => Math.max(0, Math.round(n / 5) * 5);

/**
 * Starting points for gram targets from a calorie target: protein 1.8 g per kg
 * (none without a weight), fat 25% of kcal, fiber 14 g per 1,000 kcal, carbs
 * what is left after protein and fat. Rounded to 5 g.
 */
export function suggestMacros(kcal: number, weightKg: number | null): MacroTargets {
  const proteinG = weightKg && weightKg > 0 ? round5(weightKg * 1.8) : null;
  const fatG = round5((kcal * 0.25) / 9);
  const fiberG = round5((kcal / 1000) * 14);
  const carbsG = round5((kcal - (proteinG ?? 0) * 4 - fatG * 9) / 4);
  return { proteinG, carbsG, fatG, fiberG };
}

/** BMR × activity level, rounded; null when a detail is missing. */
export function maintenanceFor(
  p: { heightCm: number | null; dateOfBirth: string | null; sex: 'male' | 'female' | null; activityLevel: number | null } | null,
  weightKg: number | null,
): { bmr: number; maintenance: number; age: number } | null {
  const age = getAge(p?.dateOfBirth ?? null);
  if (!p || !weightKg || !p.heightCm || !p.sex || !p.activityLevel || age === null) return null;
  const bmr = Math.round(calculateBMR(weightKg, p.heightCm, age, p.sex));
  return { bmr, maintenance: Math.round(bmr * p.activityLevel), age };
}
