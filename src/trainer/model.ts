// Pure helpers for the Clients tab: no Firebase, no IndexedDB, unit-tested.

import { addDays, getDaysInMonth, getFirstDayOfMonth } from '../lib/date';
import type { AccessProfile, Modules } from '../access/types';
import { GRACE_MS } from '../access/computeAccess';
import { kcalStatus } from '../lib/calories';
import type { AssignedWorkout, CalorieGoalLog, Exercise, NutritionLog, Session, Workout, WorkoutBlock } from '../types';
import type { DaySummary } from '../stats/derive';
import { nutritionDocId, trainingDocId } from '../../functions/src/shared/stats';

const DAY = 24 * 60 * 60 * 1000;
export const EXPIRY_WARNING_DAYS = 14;

export interface AccessSummary {
  tone: 'ok' | 'warn' | 'off';
  /** For the list badge. */
  short: string;
  /** For the detail header. */
  long: string;
}

/** A client's access as a coach should read it; `orgExpiresAt` is the org's end date (ADR 0005). */
export function accessSummary(c: Pick<AccessProfile, 'status' | 'expiresAt'>, orgExpiresAt: number | null, now: number): AccessSummary {
  if (c.status === 'disabled') return { tone: 'off', short: 'Disabled', long: 'Account disabled by the admin' };
  if (c.expiresAt === null) return { tone: 'warn', short: 'No end date', long: 'No access end date set' };
  // Access ends at the earlier of the client's end and the org's.
  const end = orgExpiresAt != null ? Math.min(c.expiresAt, orgExpiresAt) : c.expiresAt;
  const until = formatDay(end - 1);
  if (end <= now && now < end + GRACE_MS) {
    // Trainees keep logging for 7 days after their access ends.
    const graceUntil = formatDay(end + GRACE_MS - 1);
    return { tone: 'warn', short: 'Grace', long: `Access ended ${until}; logging until ${graceUntil}` };
  }
  if (end <= now) return { tone: 'off', short: 'Ended', long: `Access ended ${until} (read-only)` };
  const days = Math.ceil((end - now) / DAY);
  if (days <= EXPIRY_WARNING_DAYS) {
    return { tone: 'warn', short: `${days} day${days === 1 ? '' : 's'} left`, long: `Access until ${until}, ${days} day${days === 1 ? '' : 's'} left` };
  }
  return { tone: 'ok', short: `Until ${until}`, long: `Access until ${until}` };
}

/** Modules the client can use: on for them and in the trainer's plan. */
export function effectiveModules(client: Pick<AccessProfile, 'modules'>, plan: Modules): Modules {
  return {
    workout: !!client.modules?.workout && plan.workout,
    nutrition: !!client.modules?.nutrition && plan.nutrition,
  };
}

/** Month grid, Sunday first: null for the padding cells, else 'YYYY-MM-DD'. */
export function monthCells(year: number, month: number): (string | null)[] {
  const pad = getFirstDayOfMonth(year, month);
  const days = getDaysInMonth(year, month);
  const mm = String(month + 1).padStart(2, '0');
  return [
    ...Array<null>(pad).fill(null),
    ...Array.from({ length: days }, (_, i) => `${year}-${mm}-${String(i + 1).padStart(2, '0')}`),
  ];
}

export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const d = new Date(year, month + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() };
}

export function monthLabel(year: number, month: number): string {
  return new Date(year, month, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/** Total kg × reps over completed sets. */
export function sessionVolume(s: Session): number {
  let v = 0;
  for (const g of s.groups) for (const b of g.blocks) for (const st of b.sets) {
    if (st.completed && st.weight && st.reps) v += st.weight * st.reps;
  }
  return Math.round(v);
}

export function exerciseCount(s: Session): number {
  return s.groups.reduce((n, g) => n + g.blocks.filter(b => !b.skipped).length, 0);
}

/** A set as one short line: "80 kg × 8", "45 s", "2.5 km", plus RPE. */
export function formatSet(st: Session['groups'][number]['blocks'][number]['sets'][number]): string {
  const parts: string[] = [];
  if (st.weight != null && st.reps != null) parts.push(`${st.weight} kg × ${st.reps}`);
  else if (st.reps != null) parts.push(`${st.reps} reps`);
  else if (st.weight != null) parts.push(`${st.weight} kg`);
  if (st.time != null) parts.push(`${st.time} s`);
  if (st.distance != null) parts.push(st.distance >= 1000 ? `${(st.distance / 1000).toFixed(1)} km` : `${st.distance} m`);
  if (st.rpe != null) parts.push(`RPE ${st.rpe}`);
  return parts.join(' · ') || '—';
}

/** A planned block's targets as one short line: "4 × 6-8 · 60 kg · rest 90 s". */
export function formatTarget(b: Pick<WorkoutBlock, 'targetSets' | 'targetReps' | 'targetWeight' | 'targetTime' | 'targetDistance' | 'restSec'>): string {
  const parts: string[] = [];
  const sets = b.targetSets ? `${b.targetSets} ×` : '';
  if (b.targetReps) parts.push(`${sets} ${b.targetReps}${/^\d/.test(b.targetReps) ? ' reps' : ''}`.trim());
  else if (b.targetTime) parts.push(`${sets} ${b.targetTime} s`.trim());
  else if (b.targetSets) parts.push(`${b.targetSets} set${b.targetSets === 1 ? '' : 's'}`);
  if (b.targetReps && b.targetTime) parts.push(`${b.targetTime} s`);
  if (b.targetWeight != null) parts.push(`${b.targetWeight} kg`);
  if (b.targetDistance != null) parts.push(b.targetDistance >= 1000 ? `${(b.targetDistance / 1000).toFixed(1)} km` : `${b.targetDistance} m`);
  if (b.restSec) parts.push(`rest ${b.restSec} s`);
  return parts.join(' · ') || 'No targets';
}

export function formatDay(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// ─── Weeks (Sunday first, like the calendars) ────────────────────────────────

export { addDays };

/** Whole calendar days from `a` to `b`. */
export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((new Date(y2, m2 - 1, d2).getTime() - new Date(y1, m1 - 1, d1).getTime()) / DAY);
}

/** The Sunday that starts the week of `date`. */
export function weekStart(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return addDays(date, -new Date(y, m - 1, d).getDay());
}

/** The seven dates of the week that starts on `start`. */
export function weekDates(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** "7 – 13 Dec 2026" */
export function weekLabel(start: string): string {
  const fmt = (s: string, o: Intl.DateTimeFormatOptions) => new Date(`${s}T00:00`).toLocaleDateString(undefined, o);
  const end = addDays(start, 6);
  return `${fmt(start, { day: 'numeric', month: 'short' })} – ${fmt(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

/**
 * Copies of the planned workouts in the source week, by any coach of the team
 * (ADR 0005), moved by whole weeks: same weekday, new id, stamped as the
 * copying coach's now (no `updatedBy` of the original).
 */
export function copyWeek(
  source: AssignedWorkout[],
  fromStart: string,
  toStart: string,
  trainer: { uid: string; name: string },
  newId: () => string,
  now: number,
): AssignedWorkout[] {
  const days = weekDates(fromStart);
  const shift = daysBetween(fromStart, toStart);
  return source
    .filter(a => days.includes(a.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.workout.name.localeCompare(b.workout.name))
    .map(a => {
      const copy: AssignedWorkout = { ...a, id: newId(), date: addDays(a.date, shift), assignedBy: trainer.uid, assignedByName: trainer.name, updatedAt: now };
      delete copy.updatedBy;
      delete copy.updatedByName;
      return copy;
    });
}

// ─── Nutrition adherence ─────────────────────────────────────────────────────

/** How a day's eating looks next to the target (kcalStatus: ±15%). */
export type DayStatus =
  | 'empty'    // nothing logged (or only 0 kcal)
  | 'pending'  // some meal still waits for an AI estimate: the total is not known yet
  | 'none'     // logged, but no target in force that day
  | 'partial'  // under the target by more than 15%
  | 'hit'
  | 'over';

export interface NutritionDay {
  date: string;
  /** In eating order (sortMeals). Empty when built from the server's day totals. */
  meals: NutritionLog[];
  /** How many meals were logged (also known from the day totals). */
  mealCount: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  /** Meals still waiting for an AI estimate (their kcal is 0). */
  pending: number;
  target: number | null;
  status: DayStatus;
}

const MEAL_ORDER: Record<string, number> = { breakfast: 0, lunch: 1, dinner: 2, snack: 3, misc: 4 };

/** Meals in eating order: by time where given, then by meal, then by when they were logged. */
export function sortMeals(logs: NutritionLog[]): NutritionLog[] {
  return [...logs].sort((a, b) =>
    (a.time && b.time ? a.time.localeCompare(b.time) : 0)
    || (MEAL_ORDER[a.category] ?? 4) - (MEAL_ORDER[b.category] ?? 4)
    || (a.createdAt ?? '').localeCompare(b.createdAt ?? '')
    || a.id.localeCompare(b.id));
}

/** One entry per date: the day's meals, totals and how they compare with the target in force. */
export function nutritionDays(logs: NutritionLog[], targets: CalorieGoalLog[], dates: string[]): NutritionDay[] {
  return dates.map(date => {
    const meals = sortMeals(logs.filter(l => l.date === date));
    const sum = (f: (l: NutritionLog) => number | null | undefined) => meals.reduce((n, l) => n + (f(l) || 0), 0);
    const kcal = sum(l => l.kcal);
    const pending = meals.filter(l => l.estimateState === 'pending').length;
    const target = targetOn(targets, date)?.targetCalories ?? null;
    const status: DayStatus = pending > 0 ? 'pending' : kcal <= 0 ? 'empty' : kcalStatus(kcal, target);
    return {
      date, meals, mealCount: meals.length, kcal,
      protein: sum(l => l.protein), carbs: sum(l => l.carbs), fat: sum(l => l.fat), fiber: sum(l => l.fiber),
      pending, target, status,
    };
  });
}

/**
 * The same days from the server's day totals (stats docs): one doc per year
 * instead of every meal of the week, where the meals themselves aren't shown.
 */
export function nutritionDaysFromTotals(totals: Map<string, DaySummary>, targets: CalorieGoalLog[], dates: string[]): NutritionDay[] {
  return dates.map(date => {
    const t = totals.get(date);
    const kcal = t?.kcal ?? 0;
    const pending = t?.pending ?? 0;
    const target = targetOn(targets, date)?.targetCalories ?? null;
    const status: DayStatus = pending > 0 ? 'pending' : kcal <= 0 ? 'empty' : kcalStatus(kcal, target);
    return {
      date, meals: [], mealCount: t?.meals ?? 0, kcal,
      protein: t?.protein ?? 0, carbs: t?.carbs ?? 0, fat: t?.fat ?? 0, fiber: t?.fiber ?? 0,
      pending, target, status,
    };
  });
}

export interface Adherence {
  /** Days with a complete log (some kcal, no meal waiting for an estimate). */
  logged: number;
  hit: number;
  over: number;
  /** Average kcal over the days logged in full; null when there are none. */
  avgKcal: number | null;
  /** No target set on or before any of the days. */
  noTarget: boolean;
}

/** How a client's logged days compare with their target (kcalStatus: ±15%). */
export function adherence(logs: NutritionLog[], targets: CalorieGoalLog[], dates: string[]): Adherence {
  return adherenceOf(nutritionDays(logs, targets, dates));
}

export function adherenceOf(days: NutritionDay[]): Adherence {
  const full = days.filter(d => d.status !== 'empty' && d.status !== 'pending');
  return {
    logged: full.length,
    hit: full.filter(d => d.status === 'hit').length,
    over: full.filter(d => d.status === 'over').length,
    avgKcal: full.length ? Math.round(full.reduce((n, d) => n + d.kcal, 0) / full.length) : null,
    noTarget: days.every(d => d.target === null),
  };
}

// ─── Workouts in a week ──────────────────────────────────────────────────────

export type WorkoutDayStatus =
  | 'trained'  // at least one finished session
  | 'missed'   // a planned workout left undone on a past day
  | 'planned'  // a planned workout today or later, not done yet
  | 'rest';

export interface WorkoutDay {
  date: string;
  sessions: number;
  planned: number;
  /** Planned workouts of this day done (on any day of the range). */
  done: number;
  missed: number;
  status: WorkoutDayStatus;
}

/**
 * Per date: finished sessions and the trainer's planned workouts. A planned
 * workout counts as done when a finished session in the range started from it
 * (`assignedId`), whichever day that was; it is missed when its day has passed.
 */
/** What workoutDays needs of a session: a full one, or a summary from the stats docs (finished by definition). */
export type SessionDay = Pick<Session, 'date'> & { assignedId?: string | null; finishedAt?: number | null };

export function workoutDays(sessions: SessionDay[], assigned: AssignedWorkout[], dates: string[], todayStr: string): WorkoutDay[] {
  const finished = sessions.filter(s => s.finishedAt && dates.includes(s.date));
  const doneIds = new Set(finished.map(s => s.assignedId).filter(Boolean));
  return dates.map(date => {
    const planned = assigned.filter(a => a.date === date);
    const done = planned.filter(a => doneIds.has(a.id)).length;
    const missed = date < todayStr ? planned.length - done : 0;
    const count = finished.filter(s => s.date === date).length;
    const status: WorkoutDayStatus = count > 0 ? 'trained' : missed > 0 ? 'missed' : planned.length > done ? 'planned' : 'rest';
    return { date, sessions: count, planned: planned.length, done, missed, status };
  });
}

/** The target in force on `date`, if any. */
export function targetOn(targets: CalorieGoalLog[], date: string): CalorieGoalLog | null {
  return [...targets]
    .filter(t => t.date <= date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .at(-1) ?? null;
}

// ─── Stats doc ids (functions/src/stats.ts) ─────────────────────────────────

/** Every month from the one `from` is in to the one `to` is in, as training stats doc ids. */
export function trainingDocIds(from: string, to: string): string[] {
  const ids: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7);) {
    ids.push(trainingDocId(`${m}-01`));
    const [y, mo] = m.split('-').map(Number);
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  }
  return ids;
}

/** Every year from `from` to `to`, as nutrition stats doc ids. */
export function nutritionDocIds(from: string, to: string): string[] {
  const ids: string[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) ids.push(nutritionDocId(`${y}-01-01`));
  return ids;
}

// ─── Team workouts (orgs/{orgId}/workouts, ADR 0005) ─────────────────────────

/** A workout template shared by a team's coaches: snapshots of its custom exercises and who saved it last. */
export interface TeamWorkout extends Workout {
  exercises: Exercise[];
  updatedBy: string;
  updatedByName: string;
}

/**
 * A workout as a team workout: the custom exercises its blocks use are
 * snapshotted from the coach's library, else kept from the previous snapshot
 * (another coach's exercise the editing coach does not have).
 */
export function toTeamWorkout(
  w: Workout, library: Map<string, Exercise>, previous: readonly Exercise[], by: { uid: string; name: string }, now: number,
): TeamWorkout {
  const before = new Map(previous.map(e => [e.id, e]));
  const custom = new Map<string, Exercise>();
  for (const b of w.groups.flatMap(g => g.blocks)) {
    const ex = library.get(b.exerciseId);
    const snap = ex?.source === 'custom' ? ex : ex ? undefined : before.get(b.exerciseId);
    if (snap) custom.set(snap.id, snap);
  }
  return {
    id: w.id,
    name: w.name,
    notes: w.notes ?? '',
    groups: w.groups,
    archived: false,
    ...(w.tags?.length ? { tags: w.tags } : {}),
    exercises: [...custom.values()].slice(0, 100),
    updatedBy: by.uid,
    updatedByName: by.name,
    updatedAt: now,
  };
}

/** The custom exercises of a team workout the coach's library lacks: added to it to edit or copy the workout. */
export function missingExercises(t: Pick<TeamWorkout, 'exercises'>, library: Map<string, Exercise>): Exercise[] {
  return t.exercises.filter(e => !library.has(e.id));
}

/** A team workout as one of the coach's own: a new id, no team fields. */
export function ownCopy(t: TeamWorkout, id: string, now: number): Workout {
  return {
    id, name: t.name, notes: t.notes ?? '', groups: t.groups, archived: false,
    ...(t.tags?.length ? { tags: t.tags } : {}),
    updatedAt: now,
  };
}
