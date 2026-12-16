// Stats for the views, from session summaries, day totals and bodyweight
// entries (docs/spec/subscriptions.md, "Per-user stats"). Pure and unit-tested.
//
// Where the numbers come from: this device's own records for the history it
// holds (all of it in legacy mode; in account mode from the store's
// historyFrom date, src/sync/history.ts), and the server's stats docs
// (functions/src/stats.ts) for anything older. The merge* functions combine
// the two.

import {
  BODYWEIGHT_DOC, NUTRITION_PREFIX, TRAINING_PREFIX, daySummary, summarizeDay,
} from '../../functions/src/shared/stats';
import type { BodyweightEntry, DaySummary, FoodLogLike, SessionSummary } from '../../functions/src/shared/stats';
import { addDays } from '../lib/date';

export { epley, summarizeDay, summarizeSession } from '../../functions/src/shared/stats';
export type { BodyweightEntry, DaySummary, ExerciseSummary, SessionSummary } from '../../functions/src/shared/stats';

/** A users/{uid}/stats doc as stored locally (or read by the trainer). */
export interface StatsDoc {
  id: string;
  sessions?: Record<string, Omit<SessionSummary, 'id'>>;
  /** Days summarised before fat and fiber were logged lack them (daySummary fills 0). */
  days?: Record<string, Partial<DaySummary>>;
  entries?: Record<string, BodyweightEntry>;
  updatedAt?: number;
}

export interface BodyweightPoint extends BodyweightEntry {
  date: string;
}

// ─── Server docs → values ────────────────────────────────────────────────────

export function summariesFromDocs(docs: StatsDoc[]): SessionSummary[] {
  const out: SessionSummary[] = [];
  for (const d of docs) {
    if (!d.id.startsWith(TRAINING_PREFIX) || !d.sessions) continue;
    for (const [id, s] of Object.entries(d.sessions)) out.push({ ...s, id });
  }
  return out;
}

export function daysFromDocs(docs: StatsDoc[]): Map<string, DaySummary> {
  const out = new Map<string, DaySummary>();
  for (const d of docs) {
    if (!d.id.startsWith(NUTRITION_PREFIX) || !d.days) continue;
    // Days summarised before fat and fiber were logged lack them: read as 0.
    for (const [date, day] of Object.entries(d.days)) out.set(date, daySummary(day));
  }
  return out;
}

export function bodyweightFromDocs(docs: StatsDoc[]): BodyweightPoint[] {
  const d = docs.find(x => x.id === BODYWEIGHT_DOC);
  return Object.entries(d?.entries ?? {})
    .map(([date, e]) => ({ date, weight: e.weight, unit: e.unit }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ─── Merging server stats with local records ─────────────────────────────────
// `heldFrom`: the oldest date the device holds every record from ('' = all).
// Local records win for every date from there, and for any record held
// locally; the server's stats fill in what is older.

export function mergeSummaries(server: SessionSummary[], local: SessionSummary[], heldFrom: string): SessionSummary[] {
  if (!heldFrom) return local;
  const localIds = new Set(local.map(s => s.id));
  return [...server.filter(s => s.date < heldFrom && !localIds.has(s.id)), ...local];
}

export function mergeDays(server: Map<string, DaySummary>, localLogs: (FoodLogLike & { date: string })[], heldFrom: string): Map<string, DaySummary> {
  const byDate = new Map<string, FoodLogLike[]>();
  for (const l of localLogs) byDate.set(l.date, [...(byDate.get(l.date) ?? []), l]);
  const out = new Map<string, DaySummary>();
  if (heldFrom) for (const [date, day] of server) if (date < heldFrom) out.set(date, day);
  for (const [date, logs] of byDate) {
    // Before heldFrom only some of a day's meals are here (e.g. ones waiting
    // for an estimate): the server's total for that day is the whole day.
    if (heldFrom && date < heldFrom && out.has(date)) continue;
    const day = summarizeDay(logs);
    if (day) out.set(date, day);
  }
  return out;
}

export function mergeBodyweight(server: BodyweightPoint[], local: BodyweightPoint[], heldFrom: string): BodyweightPoint[] {
  const localDates = new Set(local.map(b => b.date));
  const older = heldFrom ? server.filter(b => b.date < heldFrom && !localDates.has(b.date)) : [];
  return [...older, ...local].sort((a, b) => a.date.localeCompare(b.date));
}

// ─── Derived numbers ─────────────────────────────────────────────────────────

/** Newest first, like getAllSessions (startedAt desc). */
export function newestFirst(summaries: SessionSummary[]): SessionSummary[] {
  return [...summaries].sort((a, b) => b.startedAt - a.startedAt);
}

export function workoutDates(summaries: SessionSummary[]): Set<string> {
  return new Set(summaries.map(s => s.date));
}

/**
 * Days in a row with a finished workout, counted back from today; a rest day
 * today doesn't break it (counting starts at yesterday). Returns the dates.
 */
export function streakDates(dates: Set<string>, todayIso: string): Set<string> {
  const out = new Set<string>();
  let cur = dates.has(todayIso) ? todayIso : addDays(todayIso, -1);
  while (dates.has(cur)) {
    out.add(cur);
    cur = addDays(cur, -1);
  }
  return out;
}

export interface PrevBest {
  weight: number | null;
  reps: number | null;
  time: number | null;
}

/** Per exercise: the heaviest set of the most recent session that has completed sets for it. */
export function lastPerformance(summaries: SessionSummary[], excludeSessionId: string | null): Map<string, PrevBest> {
  const map = new Map<string, PrevBest>();
  for (const s of newestFirst(summaries)) {
    if (s.id === excludeSessionId) continue;
    for (const e of s.exercises) if (e.last && !map.has(e.id)) map.set(e.id, e.last);
  }
  return map;
}

export function trainingTotals(summaries: SessionSummary[]): { sessions: number; volume: number; durationMs: number; kcal: number } {
  return summaries.reduce(
    (t, s) => ({
      sessions: t.sessions + 1,
      volume: t.volume + s.volume,
      durationMs: t.durationMs + s.durationMs,
      kcal: t.kcal + s.kcal,
    }),
    { sessions: 0, volume: 0, durationMs: 0, kcal: 0 },
  );
}

/** Finished sessions per template id. */
export function workoutUsage(summaries: SessionSummary[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of summaries) if (s.workoutId) m.set(s.workoutId, (m.get(s.workoutId) ?? 0) + 1);
  return m;
}

/** Ids of every exercise any session used. */
export function usedExerciseIds(summaries: SessionSummary[]): Set<string> {
  const ids = new Set<string>();
  for (const s of summaries) for (const e of s.exercises) ids.add(e.id);
  return ids;
}

export interface ExercisePoint {
  date: string;
  label: string;
  topWeight: number;
  est1RM: number;
  volume: number;
}

/** One point per session with a weighted completed set of the exercise, oldest first. */
export function exercisePoints(summaries: SessionSummary[], exerciseId: string): ExercisePoint[] {
  const points: ExercisePoint[] = [];
  const ordered = newestFirst(summaries).sort((a, b) => a.date.localeCompare(b.date));
  for (const s of ordered) {
    const e = s.exercises.find(x => x.id === exerciseId);
    if (!e || e.top === undefined) continue;
    points.push({
      date: s.date,
      label: s.date.slice(5).replace('-', '/'),
      topWeight: e.top,
      est1RM: e.best?.e1rm ?? e.top,
      volume: e.volume ?? 0,
    });
  }
  return points;
}

export interface PREntry {
  exerciseId: string;
  exerciseName: string;
  weight: number;
  reps: number;
  est1RM: number;
  date: string;
}

/** Per exercise, the set with the best estimated 1RM; best first. */
export function personalRecords(summaries: SessionSummary[], nameOf: (id: string) => string | undefined): PREntry[] {
  const best = new Map<string, PREntry>();
  for (const s of newestFirst(summaries)) {
    for (const e of s.exercises) {
      if (!e.best) continue;
      const existing = best.get(e.id);
      if (!existing || e.best.e1rm > existing.est1RM) {
        best.set(e.id, {
          exerciseId: e.id,
          exerciseName: nameOf(e.id) ?? e.name,
          weight: e.best.weight,
          reps: e.best.reps,
          est1RM: e.best.e1rm,
          date: s.date,
        });
      }
    }
  }
  return [...best.values()].sort((a, b) => b.est1RM - a.est1RM);
}
