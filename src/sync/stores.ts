// IndexedDB store <-> Firestore collection mapping for account-mode sync
// (docs/spec/subscriptions.md, "FirestoreSync design"). Pure: no Firebase or
// IndexedDB imports, so it is unit-tested and shared by the engine and the
// write guard. The field lists mirror the validators in firestore.rules.

import type { Modules } from '../access/types';

export type SyncedStore =
  | 'sessions' | 'workouts' | 'plan' | 'exercises'
  | 'bodyweight' | 'profile' | 'nutritionLog' | 'calorieGoalLog' | 'bottles' | 'waterLog' | 'assignedWorkouts' | 'sessionComments' | 'nutritionComments' | 'stats';

type Rec = Record<string, unknown>;

export interface StoreSpec {
  store: SyncedStore;
  /** Subcollection of users/{uid}. */
  collection: string;
  /** IndexedDB keyPath; its value is the Firestore doc id. */
  keyPath: 'id' | 'date';
  /** null = always on (body data). */
  module: keyof Modules | null;
  /** Fields copied to Firestore. Anything else stays local. */
  fields: readonly string[];
  /** Whether a local record syncs at all. */
  include?: (r: Rec) => boolean;
  /** Fills fields the rules require that older local records may lack. */
  normalize?: (r: Rec, uid: string) => Rec;
  /** Written by someone else (the trainer): pulled only, never pushed, local writes blocked. */
  readOnly?: boolean;
  /** What the write guard says when a local write to a readOnly store is blocked. */
  readOnlyReason?: string;
  /**
   * Dated history: a new device first pulls only recent docs (by `date`) and
   * fetches older ones when a view needs them (src/sync/history.ts). Unset:
   * the whole collection is pulled.
   */
  window?: WindowSpec;
}

export interface WindowSpec {
  /** Instead of the last WINDOW_DAYS days: the newest N docs by date. */
  latest?: number;
  /** Also every doc with field == value, whatever its date (e.g. meals waiting for an estimate). */
  alsoEqual?: { field: string; value: string };
}

/** How many days of dated history a new device pulls first. */
export const WINDOW_DAYS = 35;

const TS_IN_ID = /_(\d{12,})$/;

export const STORE_SPECS: readonly StoreSpec[] = [
  {
    store: 'sessions', collection: 'sessions', keyPath: 'id', module: 'workout',
    fields: ['id', 'date', 'startedAt', 'finishedAt', 'durationMs', 'workoutId', 'workoutName',
      'unplanned', 'groups', 'notes', 'estimatedKcal', 'assignedId', 'updatedAt'],
    window: {},
  },
  {
    store: 'workouts', collection: 'workouts', keyPath: 'id', module: 'workout',
    fields: ['id', 'name', 'notes', 'groups', 'archived', 'tags', 'updatedAt'],
  },
  {
    store: 'plan', collection: 'plan', keyPath: 'date', module: 'workout',
    fields: ['date', 'workouts', 'notes', 'updatedAt'],
    window: {},
  },
  {
    // The shared library comes from library.csv on every device; only custom exercises sync.
    store: 'exercises', collection: 'exercises', keyPath: 'id', module: 'workout',
    fields: ['id', 'name', 'muscleGroup', 'secondaryMuscles', 'equipment', 'category',
      'videoUrl', 'defaultUnit', 'source', 'archived', 'updatedAt'],
    include: r => r.source === 'custom',
  },
  {
    store: 'bodyweight', collection: 'bodyweight', keyPath: 'date', module: null,
    fields: ['date', 'weight', 'unit', 'notes', 'updatedAt'],
    // The latest weight drives the protein goal and kcal estimates however old
    // it is, and the Body chart shows the last 60 entries.
    window: { latest: 60 },
  },
  {
    store: 'profile', collection: 'bodyProfile', keyPath: 'id', module: null,
    fields: ['id', 'name', 'dateOfBirth', 'heightCm', 'sex', 'activityLevel', 'unit', 'goalWeight', 'waterGoalMl', 'diet', 'nutrients', 'updatedAt'],
  },
  {
    store: 'nutritionLog', collection: 'foodLogs', keyPath: 'id', module: 'nutrition',
    fields: ['id', 'date', 'name', 'category', 'kcal', 'protein', 'carbs', 'fat', 'fiber', 'time', 'notes',
      'aiDescription', 'estimateState', 'estimateError', 'createdAt', 'updatedAt'],
    // Meals waiting for an AI estimate are listed on Today whatever their date.
    window: { alsoEqual: { field: 'estimateState', value: 'pending' } },
    // Same backfill as src/db/nutritionLog.ts applies when reading.
    normalize: r => ({
      ...r,
      category: r.category ?? 'misc',
      estimateState: r.estimateState ?? 'user-updated',
      updatedAt: r.updatedAt ?? (Date.parse(String(r.createdAt)) || 0),
    }),
  },
  {
    // Calorie goals are append-only locally and had no updatedAt; the id carries
    // the creation time ('cg_<ms>'). Trainer-set targets keep their own setBy.
    store: 'calorieGoalLog', collection: 'targets', keyPath: 'id', module: 'nutrition',
    fields: ['id', 'date', 'targetCalories', 'calculatedMaintenance', 'weightAtTime', 'note',
      'proteinG', 'carbsG', 'fatG', 'fiberG', 'waterMl', 'setBy', 'setByRole', 'updatedAt'],
    normalize: (r, uid) => ({
      ...r,
      setBy: r.setBy ?? uid,
      setByRole: r.setByRole ?? 'self',
      updatedAt: r.updatedAt ?? Number(TS_IN_ID.exec(String(r.id))?.[1] ?? 0),
    }),
  },
  {
    // The user's bottles (docs/spec/nutrition.md §6). Defaults are stored only once changed.
    store: 'bottles', collection: 'bottles', keyPath: 'id', module: 'nutrition',
    fields: ['id', 'name', 'ml', 'kind', 'color', 'order', 'archived', 'updatedAt'],
  },
  {
    // One doc per tap of a bottle (or typed amount); undo is a tombstone.
    store: 'waterLog', collection: 'waterLogs', keyPath: 'id', module: 'nutrition',
    fields: ['id', 'date', 'ml', 'bottleId', 'time', 'createdAt', 'updatedAt'],
    window: {},
  },
  {
    // Workouts the trainer planned for this user; the trainer writes them.
    store: 'assignedWorkouts', collection: 'assignedWorkouts', keyPath: 'id', module: 'workout',
    fields: ['id', 'date', 'workout', 'exercises', 'sourceWorkoutId', 'note', 'assignedBy', 'assignedByName', 'updatedAt'],
    window: {},
    readOnly: true,
    readOnlyReason: 'Your trainer plans these workouts; only they can change them.',
  },
  {
    // The trainer's comments on this user's sessions; the trainer writes them.
    store: 'sessionComments', collection: 'sessionComments', keyPath: 'id', module: 'workout',
    fields: ['id', 'sessionId', 'text', 'authorId', 'authorName', 'createdAt', 'updatedAt'],
    readOnly: true,
    readOnlyReason: 'Only your trainer writes comments on your sessions.',
  },
  {
    // The trainer's comments on days of this user's eating; the trainer writes them.
    // Dated: a new device pulls the recent window, older days come with their meals.
    store: 'nutritionComments', collection: 'nutritionComments', keyPath: 'id', module: 'nutrition',
    fields: ['id', 'date', 'text', 'authorId', 'authorName', 'createdAt', 'updatedAt'],
    window: {},
    readOnly: true,
    readOnlyReason: 'Only your trainer writes comments on your food.',
  },
  {
    // Stats the server keeps from sessions, food logs and bodyweight
    // (functions/src/stats.ts): history older than this device holds.
    store: 'stats', collection: 'stats', keyPath: 'id', module: null,
    fields: ['id', 'month', 'year', 'sessions', 'days', 'entries', 'updatedAt'],
    readOnly: true,
    readOnlyReason: 'Stats are kept by the server.',
  },
];

const BY_STORE = new Map(STORE_SPECS.map(s => [s.store, s]));
const BY_COLLECTION = new Map(STORE_SPECS.map(s => [s.collection, s]));

export function specFor(store: string): StoreSpec | undefined {
  return BY_STORE.get(store as SyncedStore);
}

export function specForCollection(collection: string): StoreSpec | undefined {
  return BY_COLLECTION.get(collection);
}

export function keyOf(spec: StoreSpec, r: Rec): string {
  return String(r[spec.keyPath]);
}

export function updatedAtOf(r: Rec | undefined | null): number {
  const v = r?.updatedAt;
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export function syncs(spec: StoreSpec, r: Rec): boolean {
  return spec.include ? spec.include(r) : true;
}

/**
 * The Firestore doc for a local record: normalized, only the synced fields,
 * no undefined values (Firestore rejects them).
 */
export function toDoc(spec: StoreSpec, r: Rec, uid: string): Rec {
  const n = spec.normalize ? spec.normalize(r, uid) : r;
  const out: Rec = {};
  for (const f of spec.fields) {
    if (n[f] !== undefined) out[f] = n[f];
  }
  // Plain JSON data only (drops nested undefined, copies nested arrays).
  return JSON.parse(JSON.stringify(out)) as Rec;
}

export type Tombstone = { deleted: true; updatedAt: number };

export function tombstone(updatedAt: number): Tombstone {
  return { deleted: true, updatedAt };
}

export function isTombstone(d: Rec): boolean {
  return d.deleted === true;
}

/**
 * The local record for a remote doc (the doc is the record; the key comes from
 * the doc id). syncedAt is the server's sync bookkeeping, not part of the record.
 */
export function fromDoc(spec: StoreSpec, id: string, d: Rec): Rec {
  const rest = { ...d };
  delete rest.syncedAt;
  return { ...rest, [spec.keyPath]: id };
}

export type Decision = 'pull' | 'push' | 'delete-local' | 'none';

/**
 * Last-write-wins between a local record and the remote doc (either may be missing).
 * Ties keep what is there: equal updatedAt means the same write.
 */
export function decide(local: Rec | undefined, remote: Rec | undefined, pendingDeleteAt?: number): Decision {
  if (!remote) return local ? 'push' : 'none';
  const r = updatedAtOf(remote);
  // Deleted on this device and not yet confirmed (an undo right after a tap):
  // an echo of the earlier write must not bring it back; the tombstone on its
  // way settles the server's copy.
  if (!local && pendingDeleteAt !== undefined && pendingDeleteAt >= r) return 'none';
  if (isTombstone(remote)) {
    if (!local) return 'none';
    return updatedAtOf(local) > r ? 'push' : 'delete-local';
  }
  if (!local) return 'pull';
  const l = updatedAtOf(local);
  if (r > l) return 'pull';
  if (l > r) return 'push';
  return 'none';
}

// ─── Change-only sync ────────────────────────────────────────────────────────

/** Newest syncedAt (ms) among docs the server has confirmed; 0 if none. */
export function maxSyncedAt(docs: { syncedAt?: unknown }[]): number {
  let max = 0;
  for (const d of docs) {
    const t = d.syncedAt as { toMillis?: () => number } | null | undefined;
    const ms = typeof t?.toMillis === 'function' ? t.toMillis() : 0;
    if (ms > max) max = ms;
  }
  return max;
}

/**
 * The oldest date this device holds every doc from, after a first pull that
 * fetched `dates`: the cutoff for a day window; for "newest N", the oldest of
 * them, or '' (everything) when the collection had fewer than N.
 */
export function historyFromAfterPull(spec: StoreSpec, cutoff: string, dates: string[]): string {
  const latest = spec.window?.latest;
  if (latest === undefined) return cutoff;
  if (dates.length < latest) return '';
  return dates.reduce((min, d) => (d < min ? d : min), dates[0] ?? '');
}

/** Why a write to this store is blocked right now, or null if it is allowed. */
export function writeBlockReason(
  spec: StoreSpec | undefined,
  access: { canWrite: boolean; modules: Modules; targetsSetBy?: 'self' | 'trainer' },
): string | null {
  if (!spec) return null;
  if (spec.readOnly) return spec.readOnlyReason ?? 'Only your trainer can change these.';
  // Once the trainer has set a target, only they change targets (trainerSetTargets).
  if (spec.store === 'calorieGoalLog' && access.targetsSetBy === 'trainer') {
    return 'Your trainer sets your calorie target.';
  }
  if (!access.canWrite) return 'Your access is read-only, so changes are not saved.';
  if (spec.module && !access.modules[spec.module]) {
    return `The ${spec.module} module is turned off for your account.`;
  }
  return null;
}
