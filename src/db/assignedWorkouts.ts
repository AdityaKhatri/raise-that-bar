import { getDb, idbGetAll } from './connection';
import type { AssignedWorkout } from '../types';

// Read-only here: the trainer writes these and account sync pulls them in
// (src/sync/stores.ts marks the store readOnly, so the write guard blocks writes).

export async function getAllAssignedWorkouts(): Promise<AssignedWorkout[]> {
  const db = await getDb();
  return idbGetAll<AssignedWorkout>(db, 'assignedWorkouts');
}

export async function getAssignedWorkoutsByDate(date: string): Promise<AssignedWorkout[]> {
  const db = await getDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction('assignedWorkouts', 'readonly').objectStore('assignedWorkouts').index('date').getAll(date);
    req.onsuccess = () => resolve(req.result as AssignedWorkout[]);
    req.onerror = () => reject(req.error);
  });
}
