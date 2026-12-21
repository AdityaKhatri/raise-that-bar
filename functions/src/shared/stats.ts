// Per-user stats, shared by the Cloud Functions that keep them
// (functions/src/stats.ts) and the app that reads them (src/stats/). Pure
// TypeScript with no imports, so it compiles in both projects (functions:
// nodenext + strict; app: bundler + erasableSyntaxOnly). See
// docs/spec/subscriptions.md, "Per-user stats".
//
// Stats live in users/{uid}/stats:
//   training_<yyyy-mm>  sessions: { [sessionId]: SessionSummary without id }  (by session date)
//   nutrition_<yyyy>    days:     { [date]: DaySummary }                       (by log date)
//   bodyweight          entries:  { [date]: { weight, unit } }
// Each summary depends only on its own source doc (or one day's food logs),
// so a trigger can rebuild one entry from the current data: retried or
// out-of-order events give the same result.

// ─── Inputs (structural: the app's types fit) ────────────────────────────────

export interface SetLike {
  completed: boolean;
  weight: number | null;
  reps: number | null;
  time: number | null;
  distance: number | null;
}

export interface SessionLike {
  id: string;
  date: string;
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
  workoutId: string | null;
  workoutName: string;
  unplanned?: boolean;
  estimatedKcal?: number | null;
  assignedId?: string | null;
  deleted?: boolean;
  groups: { blocks: { exerciseId: string; exerciseName: string; skipped: boolean; sets: SetLike[] }[] }[];
}

export interface FoodLogLike {
  date: string;
  name?: string;
  aiDescription?: string;
  createdAt?: string;
  kcal: number;
  protein?: number | null;
  carbs?: number | null;
  fat?: number | null;
  fiber?: number | null;
  estimateState?: string;
  deleted?: boolean;
}

// ─── Summaries ───────────────────────────────────────────────────────────────

export interface ExerciseSummary {
  /** Exercise id, as in the session's blocks. */
  id: string;
  /** The name the session recorded (when the exercise is no longer in the library). */
  name: string;
  /** Completed sets in blocks that were not skipped (muscle scores, cardio). */
  sets: number;
  /** Seconds and metres over those sets; omitted when 0. */
  time?: number;
  distance?: number;
  /** Heaviest completed set with weight > 0 (top-set chart). */
  top?: number;
  /** Completed set with the best Epley 1RM, weight and reps > 0 (records, e1RM chart). */
  best?: { weight: number; reps: number; e1rm: number };
  /** Sum of weight × (reps, or 1) over completed sets with weight > 0 (volume chart). */
  volume?: number;
  /** Heaviest completed set, ties to more reps: what "Prev:" shows next time. */
  last?: { weight: number | null; reps: number | null; time: number | null };
}

export interface SessionSummary {
  id: string;
  date: string;
  startedAt: number;
  workoutId: string | null;
  workoutName: string;
  /** Logged without a plan (freestyle or added on the fly). */
  unplanned: boolean;
  assignedId: string | null;
  durationMs: number;
  kcal: number;
  /** Sum of weight × reps over completed sets that have both (training totals). */
  volume: number;
  /** One per exercise, in the order the session first used it. */
  exercises: ExerciseSummary[];
}

export interface DaySummary {
  kcal: number;
  protein: number;
  carbs: number;
  /** Fat and fiber sums; days summarised before they were logged have none (read through `daySummary`). */
  fat: number;
  fiber: number;
  meals: number;
  /** Meals still waiting for an AI estimate (their kcal count as 0). */
  pending: number;
}

export interface BodyweightEntry {
  weight: number;
  unit: 'kg' | 'lb';
}

export const TRAINING_PREFIX = 'training_';
export const NUTRITION_PREFIX = 'nutrition_';
export const BODYWEIGHT_DOC = 'bodyweight';

/** The training stats doc a session dated `date` belongs to. */
export function trainingDocId(date: string): string {
  return `${TRAINING_PREFIX}${date.slice(0, 7)}`;
}

/** The nutrition stats doc for a day. */
export function nutritionDocId(date: string): string {
  return `${NUTRITION_PREFIX}${date.slice(0, 4)}`;
}

export function isIsoDate(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

/** Estimated one-rep max (Epley). */
export function epley(weight: number, reps: number): number {
  return reps === 1 ? weight : weight * (1 + reps / 30);
}

// The rules check nested session lists for type and length only, so a stored
// session can hold anything inside them: read defensively (the trigger must not
// fail on one bad doc).
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A finished session's summary; null for unfinished sessions and tombstones. */
export function summarizeSession(s: SessionLike): SessionSummary | null {
  if (s.deleted === true || !s.finishedAt || !isIsoDate(s.date)) return null;
  const byId = new Map<string, ExerciseSummary>();
  let volume = 0;
  for (const g of list<unknown>(s.groups)) {
    if (!isObj(g)) continue;
    for (const b of list<unknown>(g.blocks)) {
      if (!isObj(b) || typeof b.exerciseId !== 'string') continue;
      let ex = byId.get(b.exerciseId);
      if (!ex) {
        ex = { id: b.exerciseId, name: typeof b.exerciseName === 'string' ? b.exerciseName : '', sets: 0 };
        byId.set(b.exerciseId, ex);
      }
      for (const raw of list<unknown>(b.sets)) {
        if (!isObj(raw) || raw.completed !== true) continue;
        const st: SetLike = { completed: true, weight: num(raw.weight), reps: num(raw.reps), time: num(raw.time), distance: num(raw.distance) };
        if (st.weight && st.reps) volume += st.weight * st.reps;
        if (!b.skipped) {
          ex.sets++;
          if (st.time != null) ex.time = (ex.time ?? 0) + st.time;
          if (st.distance != null) ex.distance = (ex.distance ?? 0) + st.distance;
        }
        if (st.weight != null && st.weight > 0) {
          ex.top = Math.max(ex.top ?? 0, st.weight);
          ex.volume = (ex.volume ?? 0) + st.weight * (st.reps ?? 1);
          if (st.reps != null && st.reps > 0) {
            const e1rm = epley(st.weight, st.reps);
            if (!ex.best || e1rm > ex.best.e1rm) ex.best = { weight: st.weight, reps: st.reps, e1rm };
          }
        }
        const prev = ex.last;
        if (!prev || (st.weight ?? 0) > (prev.weight ?? 0)
          || ((st.weight ?? 0) === (prev.weight ?? 0) && (st.reps ?? 0) > (prev.reps ?? 0))) {
          ex.last = { weight: st.weight ?? null, reps: st.reps ?? null, time: st.time ?? null };
        }
      }
    }
  }
  return {
    id: s.id,
    date: s.date,
    startedAt: num(s.startedAt) ?? 0,
    workoutId: typeof s.workoutId === 'string' ? s.workoutId : null,
    workoutName: typeof s.workoutName === 'string' ? s.workoutName : '',
    unplanned: s.unplanned === true,
    assignedId: typeof s.assignedId === 'string' ? s.assignedId : null,
    durationMs: num(s.durationMs) ?? 0,
    kcal: num(s.estimatedKcal) ?? 0,
    volume,
    exercises: [...byId.values()],
  };
}

/** One day's food totals from its live logs; null when there are none. */
export function summarizeDay(logs: FoodLogLike[]): DaySummary | null {
  const live = logs.filter(l => l.deleted !== true);
  if (live.length === 0) return null;
  const day: DaySummary = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, meals: live.length, pending: 0 };
  for (const l of live) {
    day.kcal += num(l.kcal) ?? 0;
    day.protein += num(l.protein) ?? 0;
    day.carbs += num(l.carbs) ?? 0;
    day.fat += num(l.fat) ?? 0;
    day.fiber += num(l.fiber) ?? 0;
    if (l.estimateState === 'pending') day.pending++;
  }
  return day;
}

/**
 * The day's meal with the most protein (at least 10 g, estimated, named), for
 * protein ideas from the user's own meals (docs/spec/notifications.md §8).
 * Stored next to the day's totals as `top`; the app does not read it.
 */
export function topProteinMeal(logs: FoodLogLike[]): { name: string; protein: number } | null {
  let best: { name: string; protein: number } | null = null;
  for (const l of logs) {
    if (l.deleted === true || l.estimateState === 'pending') continue;
    const protein = num(l.protein) ?? 0;
    const name = (typeof l.name === 'string' && l.name.trim()) || (typeof l.aiDescription === 'string' && l.aiDescription.trim()) || '';
    if (protein < 10 || !name) continue;
    if (!best || protein > best.protein) best = { name: name.slice(0, 80), protein: Math.round(protein) };
  }
  return best;
}

/** A stored day summary as read back: any total it lacks (fat, fiber on older days) is 0. */
export function daySummary(v: Partial<DaySummary>): DaySummary {
  return {
    kcal: num(v.kcal) ?? 0, protein: num(v.protein) ?? 0, carbs: num(v.carbs) ?? 0,
    fat: num(v.fat) ?? 0, fiber: num(v.fiber) ?? 0,
    meals: num(v.meals) ?? 0, pending: num(v.pending) ?? 0,
  };
}

/** The stored value of a session summary (the map key is the id). */
export function storedSummary(s: SessionSummary): Omit<SessionSummary, 'id'> {
  const { id: _id, ...rest } = s;
  void _id;
  return rest;
}
