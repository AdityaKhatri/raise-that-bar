import { describe, expect, it } from 'vitest';
import { maintenanceFor, suggestMacros } from './calories';

describe('suggestMacros', () => {
  it('fills protein from weight, fat at 25%, fiber per 1,000 kcal and carbs from the rest', () => {
    // protein 80 × 1.8 = 144 → 145; fat 2000 × .25 / 9 = 55.6 → 55; fiber 28 → 30;
    // carbs (2000 − 580 − 495) / 4 = 231 → 230
    expect(suggestMacros(2000, 80)).toEqual({ proteinG: 145, fatG: 55, fiberG: 30, carbsG: 230 });
  });

  it('gives no protein target without a weight, and never negative carbs', () => {
    expect(suggestMacros(1800, null).proteinG).toBeNull();
    expect(suggestMacros(900, 200).carbsG).toBe(0);
  });
});

describe('maintenanceFor', () => {
  it('needs every detail', () => {
    const p = { heightCm: 180, dateOfBirth: '1990-01-01', sex: 'male' as const, activityLevel: 1.55 };
    const r = maintenanceFor(p, 80);
    expect(r?.bmr).toBeGreaterThan(1600);
    expect(r?.maintenance).toBe(Math.round(r!.bmr * 1.55));
    expect(maintenanceFor({ ...p, heightCm: null }, 80)).toBeNull();
    expect(maintenanceFor(p, null)).toBeNull();
  });
});
