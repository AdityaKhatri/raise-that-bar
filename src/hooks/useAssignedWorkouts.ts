import { useCallback, useEffect, useState } from 'react';
import { getAllAssignedWorkouts, getAssignedWorkoutsByDate } from '../db/assignedWorkouts';
import type { AssignedWorkout } from '../types';
import { useDataChanged } from './useDataChanged';

/** Trainer-planned workouts for one day. Always empty in legacy mode. */
export function useAssignedForDate(date: string): AssignedWorkout[] {
  const [items, setItems] = useState<{ date: string; list: AssignedWorkout[] }>({ date, list: [] });
  const load = useCallback(() => {
    getAssignedWorkoutsByDate(date).then(list => setItems({ date, list: sortByName(list) }));
  }, [date]);
  useEffect(load, [load]);
  useDataChanged(['assignedWorkouts'], load);
  return items.date === date ? items.list : [];
}

/** All trainer-planned workouts, keyed by date. */
export function useAssignedByDate(): Map<string, AssignedWorkout[]> {
  const [byDate, setByDate] = useState<Map<string, AssignedWorkout[]>>(new Map());
  const load = useCallback(() => {
    getAllAssignedWorkouts().then(all => {
      const m = new Map<string, AssignedWorkout[]>();
      for (const a of sortByName(all)) m.set(a.date, [...(m.get(a.date) ?? []), a]);
      setByDate(m);
    });
  }, []);
  useEffect(load, [load]);
  useDataChanged(['assignedWorkouts'], load);
  return byDate;
}

function sortByName(list: AssignedWorkout[]): AssignedWorkout[] {
  return [...list].sort((a, b) => a.workout.name.localeCompare(b.workout.name));
}
