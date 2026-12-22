import { describe, expect, it } from 'vitest';
import { DEFAULT_NUTRIENTS, choosesOwnNutrients, gramsOf, shownList, suggestedGrams, targetFields, visibleNutrients } from './nutrients';

describe('visibleNutrients', () => {
  it('uses the default without a profile or org setting', () => {
    expect(visibleNutrients(null, null)).toEqual(DEFAULT_NUTRIENTS);
    expect(shownList(DEFAULT_NUTRIENTS)).toEqual(['protein', 'carbs', 'fiber', 'fat']);
  });

  it('prefers the profile, then the org', () => {
    const org = { nutrients: { protein: true, carbs: false, fiber: false, fat: true } };
    expect(visibleNutrients({}, org)).toEqual(org.nutrients);
    const own = { protein: true, carbs: true, fiber: true, fat: true };
    expect(visibleNutrients({ nutrients: own }, org)).toEqual(own);
  });

  const noFat = { protein: true, carbs: true, fiber: true, fat: false };
  const proteinOnly = { protein: true, carbs: false, fiber: false, fat: false };

  it("puts everyone's own choice first, except a client's", () => {
    expect(visibleNutrients(null, null, noFat)).toEqual(noFat); // legacy mode
    expect(visibleNutrients({ role: 'personal', nutrients: proteinOnly }, null, noFat)).toEqual(noFat);
    expect(visibleNutrients({ role: 'trainer' }, { nutrients: proteinOnly }, noFat)).toEqual(noFat);
    expect(visibleNutrients({ role: 'personal', nutrients: proteinOnly }, null, null)).toEqual(proteinOnly);
  });

  it("a client sees their coach's choice, else the org's, never their own", () => {
    expect(visibleNutrients({ role: 'trainee', nutrients: proteinOnly }, null, noFat)).toEqual(proteinOnly);
    expect(visibleNutrients({ role: 'trainee' }, { nutrients: noFat }, proteinOnly)).toEqual(noFat);
    expect(visibleNutrients({ role: 'trainee' }, null, proteinOnly)).toEqual(DEFAULT_NUTRIENTS);
    expect(choosesOwnNutrients({ role: 'trainee' })).toBe(false);
    expect(choosesOwnNutrients({ role: 'personal' })).toBe(true);
    expect(choosesOwnNutrients(null)).toBe(true);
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
    expect(suggestedGrams(current, { ...DEFAULT_NUTRIENTS, fat: false }, s)).toEqual({ protein: 145, carbs: 230, fiber: 30, fat: 70 });
  });
});
