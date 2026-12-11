// Pure helpers for the Clients tab: no Firebase, no IndexedDB, unit-tested.

import { addDays, getDaysInMonth, getFirstDayOfMonth } from '../lib/date';
import type { AccessProfile, Modules } from '../access/types';
import { GRACE_MS } from '../access/computeAccess';
import { kcalStatus } from '../lib/calories';
import type { AssignedWorkout, CalorieGoalLog, NutritionLog, Session } from '../types';

const DAY = 24 * 60 * 60 * 1000;
export const EXPIRY_WARNING_DAYS = 14;

export interface AccessSummary {
  tone: 'ok' | 'warn' | 'off';
  /** For the list badge. */
  short: string;
  /** For the detail header. */
  long: string;
}

/** A client's access as the trainer should read it. */
export function accessSummary(c: Pick<AccessProfile, 'status' | 'expiresAt' | 'trainerExpiresAt'>, now: number): AccessSummary {
  if (c.status === 'disabled') return { tone: 'off', short: 'Disabled', long: 'Account disabled by the admin' };
  if (c.expiresAt === null) return { tone: 'warn', short: 'No end date', long: 'No access end date set' };
  // Access ends at the earlier of the client's end and the trainer's own (copied onto the client).
  const end = c.trainerExpiresAt != null ? Math.min(c.expiresAt, c.trainerExpiresAt) : c.expiresAt;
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
 * Copies of the trainer's own planned workouts in the source week, moved by
 * whole weeks: same weekday, new id, stamped as the trainer's now.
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
    .filter(a => a.assignedBy === trainer.uid && days.includes(a.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.workout.name.localeCompare(b.workout.name))
    .map(a => ({ ...a, id: newId(), date: addDays(a.date, shift), assignedBy: trainer.uid, assignedByName: trainer.name, updatedAt: now }));
}

// ─── Nutrition adherence ─────────────────────────────────────────────────────

export interface Adherence {
  /** Days with a complete log (some kcal, no meal waiting for an estimate). */
  logged: number;
  hit: number;
  over: number;
  /** No target set on or before any of the days. */
  noTarget: boolean;
}

/** How a client's logged days compare with their target (kcalStatus: ±15%). */
export function adherence(logs: NutritionLog[], targets: CalorieGoalLog[], dates: string[]): Adherence {
  const goalOn = (date: string) => targetOn(targets, date)?.targetCalories ?? null;
  const result: Adherence = { logged: 0, hit: 0, over: 0, noTarget: dates.every(d => goalOn(d) === null) };
  for (const date of dates) {
    const day = logs.filter(l => l.date === date);
    if (day.length === 0 || day.some(l => l.estimateState === 'pending')) continue;
    const total = day.reduce((n, l) => n + (l.kcal || 0), 0);
    if (total <= 0) continue;
    result.logged++;
    const status = kcalStatus(total, goalOn(date));
    if (status === 'hit') result.hit++;
    if (status === 'over') result.over++;
  }
  return result;
}

/** The target in force on `date`, if any. */
export function targetOn(targets: CalorieGoalLog[], date: string): CalorieGoalLog | null {
  return [...targets]
    .filter(t => t.date <= date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .at(-1) ?? null;
}
