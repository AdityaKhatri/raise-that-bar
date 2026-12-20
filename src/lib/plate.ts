// The plate (docs/spec/nutrition.md §7): wedges for protein, carbs and fat,
// fiber leaves on the rim, the clean-plate rule, what is left to eat and the
// week's summary. Pure: no IndexedDB or React, so it is unit-tested.

import type { CalorieGoalLog } from '../types';
import { addDays } from './date';
import { kcalStatus } from './calories';
import { MORE_IS_FINE, NUTRIENT_LABEL, NUTRIENTS, TARGET_FIELD, shownList } from './nutrients';
import type { Nutrient, NutrientSet } from './nutrients';

/** Calories eaten and grams of each nutrient. */
export type Totals = { kcal: number } & Record<Nutrient, number>;
/** The day's targets: null = none. */
export type Targets = { kcal: number | null } & Record<Nutrient, number | null>;

export const ZERO_TOTALS: Totals = { kcal: 0, protein: 0, carbs: 0, fiber: 0, fat: 0 };
export const NO_TARGETS: Targets = { kcal: null, protein: null, carbs: null, fiber: null, fat: null };

/** The nutrients drawn as wedges; fiber has too few calories and sits on the rim. */
export const WEDGE_NUTRIENTS = ['protein', 'carbs', 'fat'] as const;
export type WedgeNutrient = (typeof WEDGE_NUTRIENTS)[number];
export const KCAL_PER_G: Record<WedgeNutrient, number> = { protein: 4, carbs: 4, fat: 9 };

/** Within this share of a target counts as on it (the same band as kcalStatus). */
export const ON_TARGET = 0.15;
export const LEAVES = 6;
/** Grams per leaf without a fiber target. */
export const LEAF_G = 5;

export function totalsOf(logs: readonly ({ kcal: number } & Partial<Record<Nutrient, number | null>>)[]): Totals {
  const t = { ...ZERO_TOTALS };
  for (const l of logs) {
    t.kcal += l.kcal || 0;
    for (const n of NUTRIENTS) t[n] += l[n] ?? 0;
  }
  return t;
}

export function targetsOf(goal: Pick<CalorieGoalLog, 'targetCalories' | 'proteinG' | 'carbsG' | 'fatG' | 'fiberG'> | null | undefined): Targets {
  if (!goal) return { ...NO_TARGETS };
  const t: Targets = { ...NO_TARGETS, kcal: goal.targetCalories || null };
  for (const n of NUTRIENTS) t[n] = goal[TARGET_FIELD[n]] ?? null;
  return t;
}

export interface Wedge {
  n: WedgeNutrient;
  /** Degrees, clockwise from the top. */
  start: number;
  end: number;
  /** Share eaten of its target, 0..∞; 1 when the plate shows shares (no targets). */
  fill: number;
}

export interface Plate {
  /** 'target': wedges sized by target calories and filled; 'share': sized by calories eaten. */
  mode: 'target' | 'share' | 'empty';
  wedges: Wedge[];
}

function spread(keys: WedgeNutrient[], weights: number[], fills: number[]): Wedge[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  let at = 0;
  return keys.map((n, i) => {
    const span = (360 * weights[i]) / sum;
    const w = { n, start: at, end: at + span, fill: fills[i] };
    at += span;
    return w;
  });
}

/**
 * The plate's wedges: one per visible protein, carbs and fat with a target,
 * sized by its share of the target calories and filled by the share eaten.
 * None with a target: sized by the calories eaten, full.
 */
export function plateOf(totals: Totals, targets: Targets, shown: NutrientSet): Plate {
  const visible = WEDGE_NUTRIENTS.filter(n => shown[n]);
  const withTarget = visible.filter(n => (targets[n] ?? 0) > 0);
  if (withTarget.length > 0) {
    return {
      mode: 'target',
      wedges: spread(
        withTarget,
        withTarget.map(n => targets[n]! * KCAL_PER_G[n]),
        withTarget.map(n => totals[n] / targets[n]!),
      ),
    };
  }
  const eaten = visible.filter(n => totals[n] > 0);
  if (eaten.length === 0) return { mode: 'empty', wedges: [] };
  return { mode: 'share', wedges: spread(eaten, eaten.map(n => totals[n] * KCAL_PER_G[n]), eaten.map(() => 1)) };
}

/** Leaves filled on the rim (0..LEAVES): one per sixth of the fiber target, or per LEAF_G grams. */
export function leavesOf(fiber: number, target: number | null): number {
  const per = target && target > 0 ? target / LEAVES : LEAF_G;
  return Math.max(0, Math.min(LEAVES, Math.floor(fiber / per + 1e-9)));
}

/**
 * Calories and every visible wedge within ±15 % of target; fiber at or past its
 * target. Needs a gram target for a visible nutrient: with calories alone it
 * would only repeat the calorie streak.
 */
export function isCleanPlate(totals: Totals, targets: Targets, shown: NutrientSet): boolean {
  if (kcalStatus(totals.kcal, targets.kcal) !== 'hit') return false;
  if (!shownList(shown).some(n => targets[n])) return false;
  for (const n of shownList(shown)) {
    const t = targets[n];
    if (!t) continue;
    const r = totals[n] / t;
    if (n === 'fiber' ? r < 1 : Math.abs(r - 1) > ON_TARGET) return false;
  }
  return true;
}

export interface Gap {
  n: Nutrient;
  /** Grams left to eat (negative: over). */
  left: number;
  /** Share of the target left (negative: over). */
  share: number;
}

/** Visible nutrients with a target, the furthest from it first. */
export function gapsOf(totals: Totals, targets: Targets, shown: NutrientSet): Gap[] {
  return shownList(shown)
    .filter(n => (targets[n] ?? 0) > 0)
    .map(n => ({ n, left: Math.round(targets[n]! - totals[n]), share: 1 - totals[n] / targets[n]! }))
    .sort((a, b) => b.share - a.share);
}

/** Typical foods for what is left: fixed amounts, never an AI estimate. */
export const FOOD_IDEAS: Record<Nutrient, { name: string; grams: number }[]> = {
  protein: [
    { name: 'Chicken breast, 100 g', grams: 31 },
    { name: 'Whey, 1 scoop', grams: 24 },
    { name: 'Greek yogurt, 200 g', grams: 20 },
    { name: 'Paneer, 100 g', grams: 18 },
    { name: 'Dal, 1 cup cooked', grams: 18 },
    { name: '2 eggs', grams: 12 },
  ],
  carbs: [
    { name: 'Rice, 1 cup cooked', grams: 45 },
    { name: 'Oats, 50 g', grams: 30 },
    { name: 'Banana', grams: 27 },
    { name: 'Bread, 2 slices', grams: 26 },
  ],
  fiber: [
    { name: 'Dal, 1 cup cooked', grams: 15 },
    { name: 'Pear', grams: 6 },
    { name: 'Broccoli, 1 cup', grams: 5 },
    { name: 'Apple', grams: 4 },
  ],
  fat: [
    { name: 'Almonds, 30 g', grams: 15 },
    { name: 'Olive oil, 1 tbsp', grams: 14 },
    { name: 'Peanut butter, 1 tbsp', grams: 8 },
    { name: 'Cheese, 20 g', grams: 7 },
  ],
};

/** The biggest food that fits in what is left, else the smallest. */
export function ideaFor(n: Nutrient, left: number): { name: string; grams: number } {
  const list = FOOD_IDEAS[n];
  return list.find(f => f.grams <= left) ?? list[list.length - 1];
}

/** The one line under the plate. Null with nothing logged or no targets. */
export function nudgeOf(totals: Totals, targets: Targets, shown: NutrientSet): { head: string; body: string } | null {
  if (totals.kcal <= 0) return null;
  const gaps = gapsOf(totals, targets, shown);
  if (gaps.length === 0) return null;
  if (isCleanPlate(totals, targets, shown)) return { head: 'Clean plate.', body: 'Every target is met.' };
  const top = gaps[0];
  if (top.share <= ON_TARGET) return { head: 'Nearly there.', body: 'Every nutrient is close to its target.' };
  const idea = ideaFor(top.n, top.left);
  return {
    head: `${top.left} g ${NUTRIENT_LABEL[top.n].toLowerCase()} to go.`,
    body: `${idea.name} has about ${idea.grams} g.`,
  };
}

/** Days in a row that `hit`, ending today when today hits, else yesterday. */
export function daysInARow(hit: (date: string) => boolean, today: string): number {
  let day = hit(today) ? today : addDays(today, -1);
  let n = 0;
  while (hit(day) && n < 3660) {
    n++;
    day = addDays(day, -1);
  }
  return n;
}

/** The week of `date`, Saturday to Friday (as Today's week strip). */
export function weekOf(date: string): string[] {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 Sunday … 6 Saturday
  const start = addDays(date, -((dow + 1) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export interface WeekDay {
  date: string;
  totals: Totals | null;
  targets: Targets;
  waterMl: number;
  waterGoalMl: number | null;
}

export interface WeekSummary {
  /** Days with food logged. */
  logged: number;
  clean: number;
  waterMet: number;
  /** Average over the days with food logged; null with none. */
  average: Totals | null;
  /** Fixed-rule lines about the week. */
  notes: string[];
}

const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function weekSummary(days: readonly WeekDay[], shown: NutrientSet): WeekSummary {
  const logged = days.filter(d => d.totals && d.totals.kcal > 0);
  const clean = logged.filter(d => isCleanPlate(d.totals!, d.targets, shown)).length;
  const waterMet = days.filter(d => d.waterGoalMl && d.waterMl >= d.waterGoalMl).length;
  let average: Totals | null = null;
  if (logged.length) {
    const sum = totalsOf(logged.map(d => d.totals!));
    average = { ...sum };
    for (const k of Object.keys(sum) as (keyof Totals)[]) average[k] = Math.round(sum[k] / logged.length);
  }

  const notes: string[] = [];
  // The nutrient most often short of its target.
  let worst: { n: Nutrient; days: number } | null = null;
  for (const n of shownList(shown)) {
    const short = logged.filter(d => d.targets[n] && d.totals![n] < d.targets[n]! * (1 - ON_TARGET)).length;
    if (short >= 2 && (!worst || short > worst.days)) worst = { n, days: short };
  }
  if (worst) notes.push(`${NUTRIENT_LABEL[worst.n]} was short on ${worst.days} of ${logged.length} days.`);
  // The biggest spill of a nutrient where more is not fine.
  let spill: { n: Nutrient; date: string; over: number } | null = null;
  for (const d of logged) {
    for (const n of shownList(shown)) {
      const t = d.targets[n];
      if (!t || MORE_IS_FINE[n]) continue;
      const over = Math.round(d.totals![n] - t);
      if (d.totals![n] > t * (1 + ON_TARGET) && (!spill || over > spill.over)) spill = { n, date: d.date, over };
    }
  }
  if (spill) {
    const day = DAY_NAME[new Date(`${spill.date}T12:00:00Z`).getUTCDay()];
    notes.push(`${day}: ${NUTRIENT_LABEL[spill.n].toLowerCase()} ${spill.over} g over.`);
  }
  return { logged: logged.length, clean, waterMet, average, notes };
}

/** "1,340 of 2,200 kcal. Protein 76 of 140 g. …": a plate's accessible label. */
export function plateLabel(totals: Totals, targets: Targets, shown: NutrientSet): string {
  const kcal = targets.kcal ? `${totals.kcal.toLocaleString()} of ${targets.kcal.toLocaleString()} kcal` : `${totals.kcal.toLocaleString()} kcal`;
  const parts = shownList(shown).map(n => `${NUTRIENT_LABEL[n]} ${totals[n]}${targets[n] ? ` of ${targets[n]}` : ''} g`);
  return [kcal, ...parts].join('. ');
}

// ─── Drawing ─────────────────────────────────────────────────────────────────

function point(c: number, r: number, deg: number): string {
  const t = ((deg - 90) * Math.PI) / 180;
  return `${(c + r * Math.cos(t)).toFixed(2)} ${(c + r * Math.sin(t)).toFixed(2)}`;
}

/** An annular sector from r0 to r1 between two angles (degrees from the top), centred on (c, c). */
export function sectorPath(c: number, r0: number, r1: number, a0: number, a1: number): string {
  const end = Math.min(a1, a0 + 359.99);
  const big = end - a0 > 180 ? 1 : 0;
  if (r0 <= 0) {
    return `M${c} ${c} L${point(c, r1, a0)} A${r1} ${r1} 0 ${big} 1 ${point(c, r1, end)} Z`;
  }
  return `M${point(c, r1, a0)} A${r1} ${r1} 0 ${big} 1 ${point(c, r1, end)} L${point(c, r0, end)} A${r0} ${r0} 0 ${big} 0 ${point(c, r0, a0)} Z`;
}

/** An open arc at radius r. */
export function arcPath(c: number, r: number, a0: number, a1: number): string {
  const end = Math.min(a1, a0 + 359.99);
  return `M${point(c, r, a0)} A${r} ${r} 0 ${end - a0 > 180 ? 1 : 0} 1 ${point(c, r, end)}`;
}
