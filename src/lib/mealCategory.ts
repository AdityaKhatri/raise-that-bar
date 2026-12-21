import type { MealCategory } from '../types';

/** Meal categories in the order a day is listed, with what the user reads. */
export const MEAL_CATEGORIES: MealCategory[] = ['breakfast', 'lunch', 'dinner', 'snack', 'misc'];

export const MEAL_CATEGORY_LABEL: Record<MealCategory, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
  misc: 'Other',
};

/** The add-meal sheet's chips; with none picked a meal is "misc" (Other). */
export const PICKABLE_MEAL_CATEGORIES: MealCategory[] = ['breakfast', 'lunch', 'dinner', 'snack'];

/** A stored category's label; an unknown one reads "Other". */
export function mealLabel(category: string): string {
  return MEAL_CATEGORY_LABEL[category as MealCategory] ?? MEAL_CATEGORY_LABEL.misc;
}
