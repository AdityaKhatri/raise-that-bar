// Hydration (docs/spec/nutrition.md §6): bottles, the water goal and the
// day's total. Pure: no IndexedDB or React, so it is unit-tested.

import type { Bottle, BottleColor, BottleKind, CalorieGoalLog, ProfileRecord, WaterLog } from '../types';

export const MIN_BOTTLE_ML = 50;
export const MAX_BOTTLE_ML = 3000;
/** One tap logs at most this much (a part of a bottle, or a typed amount). */
export const MAX_LOG_ML = 3000;
export const MIN_GOAL_ML = 500;
export const MAX_GOAL_ML = 8000;
/** Suggest: this much water per kg of bodyweight, rounded to GOAL_STEP_ML. */
export const ML_PER_KG = 35;
export const GOAL_STEP_ML = 250;
export const DEFAULT_GOAL_ML = 2500;

export const BOTTLE_KINDS: readonly BottleKind[] = ['bottle', 'tumbler', 'cup', 'mug', 'glass', 'shaker', 'flask'];

export const BOTTLE_KIND_LABEL: Record<BottleKind, string> = {
  bottle: 'Bottle', tumbler: 'Tumbler', cup: 'Cup', mug: 'Mug', glass: 'Glass', shaker: 'Shaker', flask: 'Flask',
};

/** The fixed colour list: `fill` is the body, `deep` the shade, cap and outline. */
export const BOTTLE_COLORS: Record<BottleColor, { label: string; fill: string; deep: string }> = {
  ocean: { label: 'Ocean', fill: '#3b82f6', deep: '#1d4ed8' },
  sky: { label: 'Sky', fill: '#38bdf8', deep: '#0284c7' },
  mint: { label: 'Mint', fill: '#34d399', deep: '#059669' },
  lime: { label: 'Lime', fill: '#a3e635', deep: '#65a30d' },
  sunny: { label: 'Sunny', fill: '#facc15', deep: '#ca8a04' },
  peach: { label: 'Peach', fill: '#fdba74', deep: '#ea7c1e' },
  coral: { label: 'Coral', fill: '#fb7185', deep: '#e11d48' },
  berry: { label: 'Berry', fill: '#e879f9', deep: '#c026d3' },
  grape: { label: 'Grape', fill: '#a78bfa', deep: '#7c3aed' },
  slate: { label: 'Slate', fill: '#94a3b8', deep: '#475569' },
};

export const BOTTLE_COLOR_KEYS = Object.keys(BOTTLE_COLORS) as BottleColor[];

/** Size chips in the bottle sheet. */
export const SIZE_PRESETS: readonly number[] = [250, 300, 500, 750, 1000];

/** The bottles every user starts with; stored only once changed (§6.1). */
export const DEFAULT_BOTTLES: readonly Bottle[] = [
  { id: 'bt_default_300', name: '', ml: 300, kind: 'glass', color: 'sky', order: 0, archived: false, updatedAt: 0 },
  { id: 'bt_default_500', name: '', ml: 500, kind: 'bottle', color: 'ocean', order: 1, archived: false, updatedAt: 0 },
  { id: 'bt_default_1000', name: '', ml: 1000, kind: 'bottle', color: 'mint', order: 2, archived: false, updatedAt: 0 },
];

/** Stored bottles plus the defaults not stored yet, in shelf order (archived included). */
export function mergeBottles(stored: readonly Bottle[]): Bottle[] {
  const ids = new Set(stored.map(b => b.id));
  return [...stored, ...DEFAULT_BOTTLES.filter(d => !ids.has(d.id))]
    .sort((a, b) => a.order - b.order || a.ml - b.ml || a.id.localeCompare(b.id));
}

/** What sits on the shelf: not archived, in order. */
export function shelfBottles(stored: readonly Bottle[]): Bottle[] {
  return mergeBottles(stored).filter(b => !b.archived);
}

export function isBottleKind(v: unknown): v is BottleKind {
  return typeof v === 'string' && (BOTTLE_KINDS as readonly string[]).includes(v);
}

export function isBottleColor(v: unknown): v is BottleColor {
  return typeof v === 'string' && v in BOTTLE_COLORS;
}

/** "750 ml", "1 L", "1.25 L". */
export function formatMl(ml: number): string {
  const v = Math.round(ml);
  if (Math.abs(v) < 1000) return `${v} ml`;
  return `${Number((v / 1000).toFixed(2))} L`;
}

/** The bottle's name, or "500 ml bottle". */
export function bottleLabel(b: Pick<Bottle, 'name' | 'ml' | 'kind'>): string {
  return b.name.trim() || `${formatMl(b.ml)} ${BOTTLE_KIND_LABEL[b.kind].toLowerCase()}`;
}

/** A whole number of ml in range, or null (empty, not a number, out of range). */
export function parseMl(text: string | number | null | undefined, lo: number, hi: number): number | null {
  if (text === null || text === undefined || text === '') return null;
  const n = Math.round(Number(text));
  if (!Number.isFinite(n) || n < lo || n > hi) return null;
  return n;
}

/** 35 ml per kg, rounded to 250 ml and kept in range; 2.5 L without a weight. */
export function suggestWaterMl(weightKg: number | null | undefined): number {
  if (!weightKg || weightKg <= 0) return DEFAULT_GOAL_ML;
  const ml = Math.round((weightKg * ML_PER_KG) / GOAL_STEP_ML) * GOAL_STEP_ML;
  return Math.min(MAX_GOAL_ML, Math.max(MIN_GOAL_ML, ml));
}

export interface WaterGoal {
  ml: number;
  by: 'coach' | 'self';
  /** The coach's name when a coach set it. */
  byName?: string;
}

/** The day's goal: a coach's (on their target) wins, else the user's own, else none. */
export function waterGoalFor(
  target: Pick<CalorieGoalLog, 'waterMl' | 'setByRole' | 'setByName'> | null | undefined,
  profile: Pick<ProfileRecord, 'waterGoalMl'> | null | undefined,
): WaterGoal | null {
  if (target?.setByRole === 'trainer' && target.waterMl) {
    return { ml: target.waterMl, by: 'coach', byName: target.setByName };
  }
  if (profile?.waterGoalMl) return { ml: profile.waterGoalMl, by: 'self' };
  return null;
}

export function totalMl(logs: readonly Pick<WaterLog, 'ml'>[]): number {
  return logs.reduce((sum, l) => sum + (l.ml || 0), 0);
}

/** ml per date. */
export function totalsByDate(logs: readonly Pick<WaterLog, 'date' | 'ml'>[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of logs) m.set(l.date, (m.get(l.date) ?? 0) + (l.ml || 0));
  return m;
}

function prevDate(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Days in a row at the goal, ending on `today` when today is reached, else
 * ending yesterday (today still counts as in progress).
 */
export function goalStreak(totals: ReadonlyMap<string, number>, goalMl: number | null, today: string): number {
  if (!goalMl) return 0;
  let day = (totals.get(today) ?? 0) >= goalMl ? today : prevDate(today);
  let n = 0;
  while ((totals.get(day) ?? 0) >= goalMl) {
    n++;
    day = prevDate(day);
  }
  return n;
}

/** ¼, ½ and ¾ of a bottle, rounded to 5 ml. */
export function partsOf(ml: number): { label: string; ml: number }[] {
  return [['¼', 0.25], ['½', 0.5], ['¾', 0.75]].map(([label, f]) => ({
    label: label as string,
    ml: Math.max(5, Math.round((ml * (f as number)) / 5) * 5),
  }));
}

/** Share of the goal, 0..1 (1 without a goal once anything is logged, for the glass). */
export function fillOf(total: number, goalMl: number | null): number {
  if (!goalMl) return total > 0 ? Math.min(1, total / DEFAULT_GOAL_ML) : 0;
  return Math.max(0, Math.min(1, total / goalMl));
}

/** Shelf height of a bottle drawing: bigger bottles stand taller (48..92 px). */
export function shelfHeight(ml: number): number {
  return Math.round(48 + 44 * Math.min(1, Math.sqrt(ml / 1500)));
}
