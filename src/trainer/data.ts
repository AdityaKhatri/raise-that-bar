import { useEffect, useState } from 'react';
import {
  collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, where, writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { firebase } from '../lib/firebase';
import { uid as newId } from '../lib/ids';
import { toProfile } from '../access/profile';
import { inviteErrorMessage } from '../access/invites';
import type { AccessProfile, Modules } from '../access/types';
import type { AssignedWorkout, Exercise, NutritionComment, Session, SessionComment, Workout } from '../types';

// Trainer side of the Clients tab (spec §6a, Phases 6, 7a and 7b). Reads
// clients' data straight from Firestore (rules: canRead lets the current
// trainer read) and writes only assignedWorkouts and sessionComments; targets
// go through the trainerSetTargets callable. Firebase is imported here, so this module
// is only in the lazy trainer chunk.

export interface Client extends AccessProfile {
  uid: string;
}

const db = () => firebase().db;

// ─── Live reads ──────────────────────────────────────────────────────────────

/** The trainer's clients. The rules allow this list only with both filters. */
export function useClients(trainerUid: string): { clients: Client[]; loaded: boolean; error: string | null } {
  const [state, setState] = useState<{ for: string; clients: Client[]; error: string | null } | null>(null);
  useEffect(() => onSnapshot(
    query(collection(db(), 'users'), where('role', '==', 'trainee'), where('trainerId', '==', trainerUid)),
    snap => setState({
      for: trainerUid,
      clients: snap.docs
        .map(d => ({ ...toProfile(d.data()), uid: d.id }))
        .sort((a, b) => clientName(a).localeCompare(clientName(b))),
      error: null,
    }),
    e => setState({ for: trainerUid, clients: [], error: e.message }),
  ), [trainerUid]);
  const current = state?.for === trainerUid ? state : null;
  return { clients: current?.clients ?? [], loaded: !!current, error: current?.error ?? null };
}

type Rec = Record<string, unknown>;

/** Every live (non-tombstone) doc of one of a client's collections. */
export function useClientDocs<T>(clientUid: string, coll: string): { docs: T[]; loaded: boolean; error: string | null } {
  const key = `${clientUid}/${coll}`;
  const [state, setState] = useState<{ key: string; docs: T[]; error: string | null } | null>(null);
  useEffect(() => onSnapshot(
    collection(db(), 'users', clientUid, coll),
    snap => setState({
      key,
      docs: snap.docs.map(d => d.data() as Rec).filter(d => d.deleted !== true) as T[],
      error: null,
    }),
    e => setState({ key, docs: [], error: e.message }),
  ), [clientUid, coll, key]);
  const current = state?.key === key ? state : null;
  return { docs: current?.docs ?? [], loaded: !!current, error: current?.error ?? null };
}

/** A client's docs dated on or after `from` ('YYYY-MM-DD'), live; tombstones dropped. */
export function useClientDocsSince<T>(clientUid: string, coll: string, from: string): T[] | null {
  const key = `${clientUid}/${coll}/${from}`;
  const [state, setState] = useState<{ key: string; docs: T[] } | null>(null);
  useEffect(() => onSnapshot(
    query(collection(db(), 'users', clientUid, coll), where('date', '>=', from)),
    snap => setState({ key, docs: snap.docs.map(d => d.data() as Rec).filter(d => d.deleted !== true) as T[] }),
    () => setState({ key, docs: [] }),
  ), [clientUid, coll, from, key]);
  return state?.key === key ? state.docs : null;
}

/** A client's docs dated from `from` to `to` (inclusive, 'YYYY-MM-DD'), live. Tombstones have no date, so none come back. */
export function useClientDocsBetween<T>(clientUid: string, coll: string, from: string, to: string): { docs: T[]; loaded: boolean; error: string | null } {
  const key = `${clientUid}/${coll}/${from}/${to}`;
  const [state, setState] = useState<{ key: string; docs: T[]; error: string | null } | null>(null);
  useEffect(() => onSnapshot(
    query(collection(db(), 'users', clientUid, coll), where('date', '>=', from), where('date', '<=', to)),
    snap => setState({ key, docs: snap.docs.map(d => d.data() as T), error: null }),
    e => setState({ key, docs: [], error: e.message }),
  ), [clientUid, coll, from, to, key]);
  const current = state?.key === key ? state : null;
  return { docs: current?.docs ?? [], loaded: !!current, error: current?.error ?? null };
}

/** One of a client's docs, live; null while loading, or when missing or tombstoned. */
export function useClientDoc<T>(clientUid: string, coll: string, id: string): { doc: T | null; loaded: boolean } {
  const key = `${clientUid}/${coll}/${id}`;
  const [state, setState] = useState<{ key: string; doc: T | null } | null>(null);
  useEffect(() => onSnapshot(
    doc(db(), 'users', clientUid, coll, id),
    snap => {
      const d = snap.data() as Rec | undefined;
      setState({ key, doc: d && d.deleted !== true ? d as T : null });
    },
    () => setState({ key, doc: null }),
  ), [clientUid, coll, id, key]);
  const current = state?.key === key ? state : null;
  return { doc: current?.doc ?? null, loaded: !!current };
}

/**
 * A client's most recent finished sessions, newest first: the last `count`
 * sessions by date (unfinished ones are dropped, so a few less may come back).
 * `more`: whether older sessions may exist.
 */
export function useRecentSessions(clientUid: string, count = 15): { list: Session[]; more: boolean } | null {
  const key = `${clientUid}/${count}`;
  const [state, setState] = useState<{ key: string; list: Session[]; more: boolean } | null>(null);
  useEffect(() => onSnapshot(
    query(collection(db(), 'users', clientUid, 'sessions'), orderBy('date', 'desc'), limit(count)),
    snap => setState({
      key,
      list: snap.docs.map(d => d.data() as Session).filter(s => s.finishedAt),
      more: snap.size >= count,
    }),
    () => setState({ key, list: [], more: false }),
  ), [clientUid, count, key]);
  return state?.key === key ? { list: state.list, more: state.more } : null;
}

// ─── Planning (assignedWorkouts) ─────────────────────────────────────────────

/**
 * The doc a client gets for one planned day: a copy of the template (blocks
 * carry exercise names) and snapshots of the trainer's custom exercises in it.
 */
export function buildAssigned(
  workout: Workout,
  exerciseMap: Map<string, Exercise>,
  date: string,
  note: string,
  trainer: { uid: string; name: string },
): AssignedWorkout {
  const custom = new Map<string, Exercise>();
  const groups = workout.groups.map(g => ({
    ...g,
    blocks: g.blocks.map(b => {
      const ex = exerciseMap.get(b.exerciseId);
      if (ex?.source === 'custom') custom.set(ex.id, ex);
      return { ...b, exerciseName: ex?.name ?? b.exerciseId };
    }),
  }));
  return {
    id: newId('aw'),
    date,
    workout: { name: workout.name, notes: workout.notes ?? '', groups },
    exercises: [...custom.values()],
    sourceWorkoutId: workout.id,
    note,
    assignedBy: trainer.uid,
    assignedByName: trainer.name,
    updatedAt: Date.now(),
  };
}

/** Plain JSON for Firestore (no undefined anywhere). */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** What the trainer writes into a client's data: plain JSON, stamped with the server time (firestore.rules `stamped`). */
const stamped = (v: object) => ({ ...plain(v), syncedAt: serverTimestamp() });

/**
 * Plans the workout on every date for every client: one batch per client, so
 * each batch's rule checks stay small. The writes show up at once through the
 * local cache; the promise settles when the server has them (or refused).
 */
export function planWorkouts(clientUids: string[], docsFor: (date: string) => AssignedWorkout, dates: string[]): Promise<void> {
  return writeAssigned(clientUids, () => dates.map(docsFor));
}

/**
 * Writes the docs `docsFor` builds for each client (fresh ids per client), one
 * batch per client. Used for planning and for copying a week.
 */
export async function writeAssigned(clientUids: string[], docsFor: (clientUid: string) => AssignedWorkout[]): Promise<void> {
  const results = await Promise.allSettled(clientUids.map(clientUid => {
    const batch = writeBatch(db());
    for (const a of docsFor(clientUid)) {
      batch.set(doc(db(), 'users', clientUid, 'assignedWorkouts', a.id), stamped(a));
    }
    return batch.commit();
  }));
  const failed = results.filter(r => r.status === 'rejected').length;
  if (failed) throw new Error(`${failed} of ${clientUids.length} clients could not be planned for. ${describe(results.find(r => r.status === 'rejected'))}`);
}

export function moveAssigned(clientUid: string, a: AssignedWorkout, date: string): Promise<void> {
  return setDoc(doc(db(), 'users', clientUid, 'assignedWorkouts', a.id), stamped({ ...a, date, updatedAt: Date.now() }));
}

/**
 * A planned workout with its content replaced by the edited workout: same id,
 * day, note and template reference. Blocks carry exercise names (from the
 * trainer's library, else the name the block had) and the custom exercises
 * used are snapshotted, as when planning.
 */
export function editedAssigned(a: AssignedWorkout, w: Pick<Workout, 'name' | 'notes' | 'groups'>, library: Map<string, Exercise>, now: number): AssignedWorkout {
  const before = new Map(a.workout.groups.flatMap(g => g.blocks).map(b => [b.exerciseId, b.exerciseName]));
  const custom = new Map<string, Exercise>(a.exercises.map(e => [e.id, e]));
  const groups = w.groups.map(g => ({
    ...g,
    blocks: g.blocks.map(b => {
      const ex = library.get(b.exerciseId);
      if (ex?.source === 'custom') custom.set(ex.id, ex);
      return { ...b, exerciseName: ex?.name ?? before.get(b.exerciseId) ?? b.exerciseId };
    }),
  }));
  const used = new Set(groups.flatMap(g => g.blocks.map(b => b.exerciseId)));
  return {
    ...a,
    workout: { name: w.name.trim() || a.workout.name, notes: w.notes ?? '', groups },
    exercises: [...custom.values()].filter(e => used.has(e.id)),
    updatedAt: now,
  };
}

export function saveAssigned(clientUid: string, a: AssignedWorkout): Promise<void> {
  return setDoc(doc(db(), 'users', clientUid, 'assignedWorkouts', a.id), stamped(a));
}

export function removeAssigned(clientUid: string, id: string): Promise<void> {
  return setDoc(doc(db(), 'users', clientUid, 'assignedWorkouts', id), stamped({ deleted: true, updatedAt: Date.now() }));
}

// ─── Comments on sessions (sessionComments) ──────────────────────────────────

export function newComment(sessionId: string, text: string, author: { uid: string; name: string }): SessionComment {
  const now = Date.now();
  return { id: newId('sc'), sessionId, text, authorId: author.uid, authorName: author.name, createdAt: now, updatedAt: now };
}

export function saveComment(clientUid: string, c: SessionComment): Promise<void> {
  return setDoc(doc(db(), 'users', clientUid, 'sessionComments', c.id), stamped(c));
}

export function removeComment(clientUid: string, id: string): Promise<void> {
  return setDoc(doc(db(), 'users', clientUid, 'sessionComments', id), stamped({ deleted: true, updatedAt: Date.now() }));
}

// ─── Comments on days of eating (nutritionComments) ──────────────────────────

export function newDayComment(date: string, text: string, author: { uid: string; name: string }): NutritionComment {
  const now = Date.now();
  return { id: newId('nc'), date, text, authorId: author.uid, authorName: author.name, createdAt: now, updatedAt: now };
}

export function saveDayComment(clientUid: string, c: NutritionComment): Promise<void> {
  return setDoc(doc(db(), 'users', clientUid, 'nutritionComments', c.id), stamped(c));
}

export function removeDayComment(clientUid: string, id: string): Promise<void> {
  return setDoc(doc(db(), 'users', clientUid, 'nutritionComments', id), stamped({ deleted: true, updatedAt: Date.now() }));
}

// ─── Managing clients (callables) ────────────────────────────────────────────

async function call(name: string, data: unknown): Promise<void> {
  try {
    await httpsCallable(firebase().functions, name)(data);
  } catch (e) {
    throw new Error(inviteErrorMessage(e), { cause: e });
  }
}

export const updateClient = (data: { uid: string; modules?: Modules; expiresAt?: number }) =>
  call('trainerUpdateTrainee', data);

export const removeClient = (uid: string) => call('trainerRemoveTrainee', { uid });

/** A new calorie target from `date`; from then on only the trainer sets the client's targets. */
export const setClientTarget = (data: { uid: string; date: string; targetCalories: number; note?: string }) =>
  call('trainerSetTargets', data);

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function clientName(c: Pick<AccessProfile, 'displayName' | 'email'>): string {
  return c.displayName || c.email || 'Client';
}

function describe(r: PromiseSettledResult<unknown> | undefined): string {
  if (!r || r.status !== 'rejected') return '';
  const e = r.reason as { code?: string; message?: string };
  return e.code === 'permission-denied'
    ? 'The server refused it (check the client\'s Workouts module and your own access).'
    : e.message ?? '';
}
