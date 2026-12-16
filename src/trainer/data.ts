import { useEffect, useState } from 'react';
import {
  collection, doc, documentId, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, where, writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { firebase } from '../lib/firebase';
import { uid as newId } from '../lib/ids';
import { toProfile } from '../access/profile';
import { inviteErrorMessage } from '../access/invites';
import type { AccessProfile, Modules } from '../access/types';
import type { NutrientSet, TargetField } from '../lib/nutrients';
import type { AssignedWorkout, Bodyweight, CalorieGoalLog, Exercise, NutritionComment, Session, SessionComment, Workout } from '../types';
import { usePagedQuery } from '../lib/pagedQuery';
import type { Paged } from '../lib/pagedQuery';
import { addDays } from '../lib/date';
import { summariesFromDocs } from '../stats/derive';
import type { StatsDoc } from '../stats/derive';
import { trainingDocIds } from './model';

// Coach side of the Clients tab (spec §6a, Phases 6, 7a and 7b; ADR 0005).
// Reads clients' data straight from Firestore (rules: canRead lets every coach
// of the client's org read) and writes only assignedWorkouts and comments;
// targets go through the trainerSetTargets callable. Firebase is imported here, so this module
// is only in the lazy trainer chunk.

export interface Client extends AccessProfile {
  uid: string;
}

const db = () => firebase().db;

// ─── Live reads ──────────────────────────────────────────────────────────────

/**
 * Everyone in the coach's org, live: its clients and its coaches (ADR 0005).
 * The rules allow the list only filtered on the coach's own org.
 */
export function useOrgMembers(orgId: string): { clients: Client[]; coaches: Client[]; loaded: boolean; error: string | null } {
  const [state, setState] = useState<{ for: string; members: Client[]; error: string | null } | null>(null);
  useEffect(() => onSnapshot(
    query(collection(db(), 'users'), where('orgId', '==', orgId)),
    snap => setState({
      for: orgId,
      members: snap.docs
        .map(d => ({ ...toProfile(d.data()), uid: d.id }))
        .sort((a, b) => clientName(a).localeCompare(clientName(b))),
      error: null,
    }),
    e => setState({ for: orgId, members: [], error: e.message }),
  ), [orgId]);
  const current = state?.for === orgId ? state : null;
  const members = current?.members ?? [];
  return {
    clients: members.filter(m => m.role === 'trainee'),
    coaches: members.filter(m => m.role === 'trainer'),
    loaded: !!current,
    error: current?.error ?? null,
  };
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

/** Up to 30 values per `in` query (Firestore's limit); more are split across queries. */
const IN_LIMIT = 30;

/**
 * A client's docs whose `field` (or doc id, for 'id') is one of `values`,
 * live; tombstones dropped. Reads only those docs: for the comments on the
 * sessions on screen, or the templates a month of the plan names.
 */
export function useClientDocsIn<T>(clientUid: string, coll: string, field: string, values: string[]): { docs: T[]; loaded: boolean } {
  // Ids and dates never contain commas: the key carries the values into the effect.
  const valuesKey = [...new Set(values)].sort().join(',');
  const key = `${clientUid}/${coll}/${field}/${valuesKey}`;
  const [state, setState] = useState<{ key: string; parts: (T[] | undefined)[] } | null>(null);
  useEffect(() => {
    const list = valuesKey ? valuesKey.split(',') : [];
    const chunks: string[][] = [];
    for (let i = 0; i < list.length; i += IN_LIMIT) chunks.push(list.slice(i, i + IN_LIMIT));
    const parts: (T[] | undefined)[] = chunks.map(() => undefined);
    const unsubs = chunks.map((chunk, i) => onSnapshot(
      query(collection(db(), 'users', clientUid, coll), where(field === 'id' ? documentId() : field, 'in', chunk)),
      snap => {
        parts[i] = snap.docs.map(d => d.data() as Rec).filter(d => d.deleted !== true) as T[];
        setState({ key, parts: [...parts] });
      },
      () => { parts[i] = []; setState({ key, parts: [...parts] }); },
    ));
    return () => unsubs.forEach(u => u());
  }, [clientUid, coll, field, valuesKey, key]);
  if (!valuesKey) return { docs: [], loaded: true };
  const current = state?.key === key ? state : null;
  const loaded = !!current && current.parts.length > 0 && current.parts.every(p => p !== undefined);
  return { docs: current?.parts.flatMap(p => p ?? []) ?? [], loaded };
}

/**
 * The calorie targets that apply from `from` to `to` (inclusive): those dated
 * in the range, plus the latest one before it (still in force on `from`).
 * Two small queries instead of every target the client ever had.
 */
export function useClientTargets(clientUid: string, from: string, to: string): { docs: CalorieGoalLog[]; loaded: boolean } {
  const inRange = useClientDocsBetween<CalorieGoalLog>(clientUid, 'targets', from, to);
  const key = `${clientUid}/${from}`;
  const [before, setBefore] = useState<{ key: string; docs: CalorieGoalLog[] } | null>(null);
  useEffect(() => onSnapshot(
    // Same date: the highest id is the newest (ids carry the time), as targetOn picks.
    query(collection(db(), 'users', clientUid, 'targets'), where('date', '<', from), orderBy('date', 'desc'), limit(1)),
    snap => setBefore({ key, docs: snap.docs.map(d => d.data() as CalorieGoalLog) }),
    () => setBefore({ key, docs: [] }),
  ), [clientUid, from, key]);
  const prior = before?.key === key ? before.docs : null;
  return { docs: [...(prior ?? []), ...inRange.docs], loaded: inRange.loaded && prior !== null };
}

/** A client's latest bodyweight entry, live; null while loading, undefined when none. */
export function useLatestBodyweight(clientUid: string): Bodyweight | null | undefined {
  const [state, setState] = useState<{ key: string; entry: Bodyweight | undefined } | null>(null);
  useEffect(() => onSnapshot(
    // Tombstones have no date, so the query skips them.
    query(collection(db(), 'users', clientUid, 'bodyweight'), orderBy('date', 'desc'), limit(1)),
    snap => setState({ key: clientUid, entry: snap.docs[0]?.data() as Bodyweight | undefined }),
    () => setState({ key: clientUid, entry: undefined }),
  ), [clientUid]);
  return state?.key === clientUid ? state.entry : null;
}

/** The server-kept stats docs (functions/src/stats.ts) of a client's months or years. */
export function useClientStats(clientUid: string, ids: string[]): { docs: StatsDoc[]; loaded: boolean } {
  return useClientDocsIn<StatsDoc>(clientUid, 'stats', 'id', ids);
}

/**
 * A client's last finished workout and how many they did in the last 7 days,
 * from the stats of this month and the one before (2 small docs, not every
 * session). Only when neither month has one: one query for the latest session.
 */
export function useLastWorkout(clientUid: string, todayStr: string): { last: string | null; lastWeek: number } | null {
  // The 1st of last month: the 7-day count and a recent last workout always fall in these two.
  const from = addDays(`${todayStr.slice(0, 7)}-01`, -1).slice(0, 7) + '-01';
  const stats = useClientStats(clientUid, trainingDocIds(from, todayStr));
  const recent = summariesFromDocs(stats.docs).filter(s => s.date <= todayStr);
  const none = stats.loaded && recent.length === 0;
  const older = useLatestSessionDate(clientUid, none);
  if (!stats.loaded) return null;
  const weekAgo = addDays(todayStr, -7);
  if (recent.length > 0) {
    return { last: recent.reduce((m, s) => (s.date > m ? s.date : m), ''), lastWeek: recent.filter(s => s.date > weekAgo).length };
  }
  return older === undefined ? null : { last: older, lastWeek: 0 };
}

/** The date of the client's latest finished session (a few docs read), or null; undefined while loading or not asked. */
function useLatestSessionDate(clientUid: string, enabled: boolean): string | null | undefined {
  const key = `${clientUid}/${enabled}`;
  const [state, setState] = useState<{ key: string; date: string | null } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    return onSnapshot(
      query(collection(db(), 'users', clientUid, 'sessions'), orderBy('date', 'desc'), limit(3)),
      snap => setState({ key, date: (snap.docs.map(d => d.data() as Session).find(s => s.finishedAt)?.date) ?? null }),
      () => setState({ key, date: null }),
    );
  }, [clientUid, enabled, key]);
  return enabled && state?.key === key ? state.date : undefined;
}

/**
 * A client's sessions, newest first, a page at a time (live). Unfinished
 * sessions are left out, so a page may show a few less.
 */
export function useSessionPages(clientUid: string, pageSize: number): Paged<Session> {
  return usePagedQuery<Session>(
    clientUid,
    () => query(collection(db(), 'users', clientUid, 'sessions'), orderBy('date', 'desc')),
    pageSize,
    d => (d.deleted !== true && d.finishedAt ? d as Session : null),
  );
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

export function moveAssigned(clientUid: string, a: AssignedWorkout, date: string, by: { uid: string; name: string }): Promise<void> {
  return setDoc(doc(db(), 'users', clientUid, 'assignedWorkouts', a.id),
    stamped({ ...a, date, updatedBy: by.uid, updatedByName: by.name, updatedAt: Date.now() }));
}

/**
 * A planned workout with its content replaced by the edited workout: same id,
 * day, note and template reference. Blocks carry exercise names (from the
 * trainer's library, else the name the block had) and the custom exercises
 * used are snapshotted, as when planning.
 */
export function editedAssigned(
  a: AssignedWorkout, w: Pick<Workout, 'name' | 'notes' | 'groups'>, library: Map<string, Exercise>, now: number,
  by: { uid: string; name: string },
): AssignedWorkout {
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
    updatedBy: by.uid,
    updatedByName: by.name,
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

/** `nutrients: null` puts the client back on the team's default (docs/spec/nutrition.md §5). */
export const updateClient = (data: { uid: string; modules?: Modules; expiresAt?: number; nutrients?: NutrientSet | null }) =>
  call('trainerUpdateTrainee', data);

export const removeClient = (uid: string) => call('trainerRemoveTrainee', { uid });

/** A new calorie target from `date`; from then on only the trainer sets the client's targets. */
export const setClientTarget = (data: {
  uid: string; date: string; targetCalories: number; note?: string; waterMl?: number;
} & Partial<Record<TargetField, number>>) =>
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
