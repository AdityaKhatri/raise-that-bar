import { describe, expect, it } from 'vitest';
import {
  NO_TARGETS, ZERO_TOTALS, arcPath, daysInARow, gapsOf, ideaFor, isCleanPlate, leavesOf, nudgeOf, plateOf,
  sectorPath, targetsOf, totalsOf, weekSummary,
} from './plate';
import { weekOf } from './date';
import type { Targets, Totals, WeekDay } from './plate';
import type { NutrientSet } from './nutrients';

const ALL: NutrientSet = { protein: true, carbs: true, fiber: true, fat: true };
const NO_FAT: NutrientSet = { protein: true, carbs: true, fiber: true, fat: false };
const T: Targets = { kcal: 2200, protein: 140, carbs: 250, fat: 70, fiber: 30 };
const tot = (over: Partial<Totals>): Totals => ({ ...ZERO_TOTALS, ...over });

describe('totals and targets', () => {
  it('adds up logs, missing nutrients as 0', () => {
    expect(totalsOf([{ kcal: 480, protein: 16, carbs: 70 }, { kcal: 650, protein: 42, fat: null }]))
      .toEqual({ kcal: 1130, protein: 58, carbs: 70, fiber: 0, fat: 0 });
  });

  it('reads a calorie goal', () => {
    expect(targetsOf({ targetCalories: 2200, proteinG: 140 })).toEqual({ ...NO_TARGETS, kcal: 2200, protein: 140 });
    expect(targetsOf(null)).toEqual(NO_TARGETS);
  });
});

describe('the plate', () => {
  it('sizes wedges by target calories and fills them by the share eaten', () => {
    const p = plateOf(tot({ protein: 70, carbs: 250, fat: 0 }), T, ALL);
    expect(p.mode).toBe('target');
    expect(p.wedges.map(w => w.n)).toEqual(['protein', 'carbs', 'fat']);
    // 560 + 1000 + 630 kcal of targets.
    expect(p.wedges[1].end - p.wedges[1].start).toBeCloseTo((360 * 1000) / 2190, 5);
    expect(p.wedges.map(w => w.fill)).toEqual([0.5, 1, 0]);
    expect(p.wedges[2].end).toBeCloseTo(360, 5);
  });

  it('leaves out hidden nutrients and those without a target', () => {
    expect(plateOf(tot({}), T, NO_FAT).wedges.map(w => w.n)).toEqual(['protein', 'carbs']);
    expect(plateOf(tot({}), { ...T, carbs: null }, ALL).wedges.map(w => w.n)).toEqual(['protein', 'fat']);
  });

  it('shows the share of calories eaten without targets', () => {
    const p = plateOf(tot({ protein: 25, carbs: 50, fat: 0 }), NO_TARGETS, ALL);
    expect(p.mode).toBe('share');
    expect(p.wedges.map(w => [w.n, Math.round(w.end - w.start), w.fill])).toEqual([['protein', 120, 1], ['carbs', 240, 1]]);
    expect(plateOf(tot({}), NO_TARGETS, ALL).mode).toBe('empty');
  });

  it('fills a leaf per sixth of the fiber target, or per 5 g', () => {
    expect(leavesOf(16, 30)).toBe(3);
    expect(leavesOf(30, 30)).toBe(6);
    expect(leavesOf(60, 30)).toBe(6);
    expect(leavesOf(12, null)).toBe(2);
    expect(leavesOf(0, 30)).toBe(0);
  });

  it('draws closed sectors and arcs', () => {
    expect(sectorPath(140, 60, 112, 0, 90)).toMatch(/^M140\.00 28\.00 A112 112 0 0 1 252\.00 140\.00 L200\.00 140\.00 A60 60 0 0 0 140\.00 80\.00 Z$/);
    expect(sectorPath(140, 0, 100, 0, 360)).toMatch(/^M140 140 L/);
    expect(arcPath(140, 126, 0, 200)).toContain(' 0 1 1 ');
  });
});

describe('a clean plate and what is left', () => {
  it('needs calories and every visible target within 15 %, fiber at its target', () => {
    const day = tot({ kcal: 2150, protein: 130, carbs: 260, fat: 72, fiber: 30 });
    expect(isCleanPlate(day, T, ALL)).toBe(true);
    expect(isCleanPlate({ ...day, fiber: 25 }, T, ALL)).toBe(false);
    expect(isCleanPlate({ ...day, carbs: 300 }, T, ALL)).toBe(false);
    // Hidden fat does not count.
    expect(isCleanPlate({ ...day, fat: 150 }, T, NO_FAT)).toBe(true);
    expect(isCleanPlate(day, NO_TARGETS, ALL)).toBe(false);
    // Calories alone are the calorie streak, not a clean plate.
    expect(isCleanPlate(day, { ...NO_TARGETS, kcal: T.kcal }, ALL)).toBe(false);
  });

  it('puts the furthest nutrient first and suggests a food', () => {
    const day = tot({ kcal: 1340, protein: 76, carbs: 174, fat: 35, fiber: 16 });
    expect(gapsOf(day, T, NO_FAT).map(g => [g.n, g.left])).toEqual([['fiber', 14], ['protein', 64], ['carbs', 76]]);
    expect(ideaFor('protein', 64).name).toBe('Chicken breast, 100 g');
    expect(ideaFor('protein', 5).name).toBe('2 eggs');
    expect(nudgeOf(day, T, NO_FAT)).toEqual({ head: '14 g fiber to go.', body: 'Pear has about 6 g.' });
    expect(nudgeOf(tot({}), T, ALL)).toBeNull();
    expect(nudgeOf(day, NO_TARGETS, ALL)).toBeNull();
    expect(nudgeOf(tot({ kcal: 2150, protein: 130, carbs: 260, fat: 72, fiber: 30 }), T, ALL)?.head).toBe('Clean plate.');
  });
});

describe('streaks and weeks', () => {
  it('counts days in a row, today only once it hits', () => {
    const hits = new Set(['2026-12-17', '2026-12-18', '2026-12-19']);
    expect(daysInARow(d => hits.has(d), '2026-12-20')).toBe(3);
    hits.add('2026-12-20');
    expect(daysInARow(d => hits.has(d), '2026-12-20')).toBe(4);
    expect(daysInARow(() => false, '2026-12-20')).toBe(0);
  });

  it('runs a week from Saturday', () => {
    expect(weekOf('2026-12-20')).toEqual(['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
    expect(weekOf('2026-12-19')[0]).toBe('2026-12-19');
    expect(weekOf('2026-12-18')[0]).toBe('2026-12-12');
  });

  it('sums up a week', () => {
    const clean = tot({ kcal: 2200, protein: 140, carbs: 250, fat: 70, fiber: 30 });
    const short = tot({ kcal: 1500, protein: 80, carbs: 200, fat: 50, fiber: 15 });
    const spill = tot({ kcal: 2600, protein: 90, carbs: 360, fat: 80, fiber: 20 });
    const day = (date: string, totals: Totals | null, waterMl = 0): WeekDay => ({ date, totals, targets: T, waterMl, waterGoalMl: 2500 });
    const s = weekSummary([
      day('2026-12-12', clean, 2600), day('2026-12-13', short, 2500), day('2026-12-14', spill),
      day('2026-12-15', clean), day('2026-12-16', null), day('2026-12-17', short), day('2026-12-18', null),
    ], ALL);
    expect(s.logged).toBe(5);
    expect(s.clean).toBe(2);
    expect(s.waterMet).toBe(2);
    expect(s.average?.kcal).toBe(2000);
    expect(s.notes).toEqual(['Protein was short on 3 of 5 days.', 'Monday: carbs 110 g over.']);
  });
});
