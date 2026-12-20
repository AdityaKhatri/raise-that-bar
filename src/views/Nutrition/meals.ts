import type { Nutrient } from '../../lib/nutrients';
import type { EstimateState, MealCategory, NutritionLog } from '../../types';

// What the add-meal sheet hands back, and its grams to and from a food log.

export interface MealEntry {
  name: string;
  category: MealCategory;
  kcal: number;
  /** Grams of every nutrient, the hidden ones included (docs/spec/nutrition.md §1). */
  macros: Macros;
  time: string;
  notes: string;
  aiDescription: string;
  estimateState: EstimateState;
  estimateError: undefined;
}

export type Macros = Record<Nutrient, number | null>;
export const NO_MACROS: Macros = { protein: null, carbs: null, fiber: null, fat: null };

export function macrosOf(log: Partial<Record<Nutrient, number | null | undefined>> | undefined): Macros {
  return { protein: log?.protein ?? null, carbs: log?.carbs ?? null, fiber: log?.fiber ?? null, fat: log?.fat ?? null };
}

/** Food-log fields from the sheet's grams: a cleared one is removed (undefined). */
export function macroFields(m: Macros): Pick<NutritionLog, Nutrient> {
  return { protein: m.protein ?? undefined, carbs: m.carbs ?? undefined, fiber: m.fiber ?? undefined, fat: m.fat ?? undefined };
}
