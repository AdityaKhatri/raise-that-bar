import { useEffect, useState } from 'react';
import { collection, deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { firebase } from '../lib/firebase';
import { getAllExercises, putExercise } from '../db/exercises';
import { putWorkout } from '../db/workouts';
import { uid as newId } from '../lib/ids';
import type { Workout } from '../types';
import { missingExercises, ownCopy, toTeamWorkout } from './model';
import type { TeamWorkout } from './model';

// A team's shared workout templates, orgs/{orgId}/workouts (ADR 0005, spec §2b).
// Read live from Firestore and written straight to it: not synced to IndexedDB.

const col = (orgId: string) => collection(firebase().db, 'orgs', orgId, 'workouts');

/** Plain JSON for Firestore (no undefined anywhere). */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export interface TeamWorkoutsState {
  workouts: TeamWorkout[];
  loaded: boolean;
  error: string | null;
}

/** The team's workouts, live, by name. */
export function useTeamWorkouts(orgId: string | null): TeamWorkoutsState {
  const [state, setState] = useState<TeamWorkoutsState & { for: string | null }>({ for: null, workouts: [], loaded: false, error: null });
  useEffect(() => {
    if (!orgId) return;
    return onSnapshot(
      col(orgId),
      snap => setState({
        for: orgId,
        workouts: snap.docs.map(d => ({ ...(d.data() as TeamWorkout), id: d.id })).sort((a, b) => a.name.localeCompare(b.name)),
        loaded: true,
        error: null,
      }),
      e => setState({ for: orgId, workouts: [], loaded: true, error: e.message }),
    );
  }, [orgId]);
  return state.for === orgId ? state : { workouts: [], loaded: false, error: null };
}

/** Saves a workout to the team, snapshotting the custom exercises it uses. */
export async function saveTeamWorkout(
  orgId: string, w: Workout, previous: TeamWorkout['exercises'], by: { uid: string; name: string },
): Promise<TeamWorkout> {
  const library = new Map((await getAllExercises()).map(e => [e.id, e]));
  const t = toTeamWorkout(w, library, previous, by, Date.now());
  await setDoc(doc(col(orgId), t.id), plain(t));
  return t;
}

/** One of the coach's own workouts, copied to the team under a new id. */
export function copyToTeam(orgId: string, w: Workout, by: { uid: string; name: string }): Promise<TeamWorkout> {
  return saveTeamWorkout(orgId, { ...w, id: newId('w') }, [], by);
}

/** A real delete: nothing syncs team workouts. */
export function deleteTeamWorkout(orgId: string, id: string): Promise<void> {
  return deleteDoc(doc(col(orgId), id));
}

/** Adds the team workout's custom exercises the coach lacks to their library (to edit or copy it). */
export async function addMissingExercises(t: TeamWorkout): Promise<number> {
  const library = new Map((await getAllExercises()).map(e => [e.id, e]));
  const missing = missingExercises(t, library);
  for (const e of missing) await putExercise({ ...e, updatedAt: Date.now() });
  return missing.length;
}

/** A team workout copied into the coach's own workouts. */
export async function copyToMine(t: TeamWorkout): Promise<Workout> {
  await addMissingExercises(t);
  const own = ownCopy(t, newId('w'), Date.now());
  await putWorkout(own);
  return own;
}
