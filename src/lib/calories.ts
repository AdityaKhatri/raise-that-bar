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
