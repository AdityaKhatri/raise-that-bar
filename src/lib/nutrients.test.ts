import { describe, expect, it } from 'vitest';
import { DEFAULT_NUTRIENTS, gramsOf, shownList, suggestedGrams, targetFields, visibleNutrients } from './nutrients';

describe('visibleNutrients', () => {
  it('uses the default without a profile or org setting', () => {
    expect(visibleNutrients(null, null)).toEqual(DEFAULT_NUTRIENTS);
    expect(shownList(DEFAULT_NUTRIENTS)).toEqual(['protein', 'carbs', 'fiber']);
  });

  it('prefers the profile, then the org', () => {
    const org = { nutrients: { protein: true, carbs: false, fiber: false, fat: true } };
    expect(visibleNutrients({}, org)).toEqual(org.nutrients);
    const own = { protein: true, carbs: true, fiber: true, fat: true };
    expect(visibleNutrients({ nutrients: own }, org)).toEqual(own);
  });
});

describe('gram targets', () => {
  it('reads and writes the target fields', () => {
    const g = gramsOf({ proteinG: 140, fiberG: 30 });
    expect(g).toEqual({ protein: 140, carbs: null, fiber: 30, fat: null });
    expect(targetFields(g)).toEqual({ proteinG: 140, fiberG: 30 });
  });

  it('rounds and clamps to 0..2000', () => {
    expect(targetFields({ protein: 120.6, carbs: -5, fiber: 9999, fat: Number.NaN }))
      .toEqual({ proteinG: 121, carbsG: 0, fiberG: 2000 });
  });

  it('suggests only the nutrients shown', () => {
    const current = { protein: null, carbs: null, fiber: null, fat: 70 };
    const s = { proteinG: 145, carbsG: 230, fatG: 55, fiberG: 30 };
    expect(suggestedGrams(current, DEFAULT_NUTRIENTS, s)).toEqual({ protein: 145, carbs: 230, fiber: 30, fat: 70 });
  });
});
