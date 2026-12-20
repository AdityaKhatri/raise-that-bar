import { useCallback, useEffect, useMemo, useState } from 'react';
import { getAllCalorieGoals } from '../../db/calorieGoalLog';
import { getAllWaterLogs } from '../../db/waterLog';
import { getProfile } from '../../db/profile';
import { useDataChanged } from '../../hooks/useDataChanged';
import { totalsByDate, waterGoalFor } from '../../lib/hydration';
import type { Totals } from '../../lib/plate';
import type { DaySummary } from '../../stats/derive';
import type { CalorieGoalLog, ProfileRecord } from '../../types';

/** A day's totals from its summary (useNutritionDays); null with none. */
export function totalsFromSummary(d: DaySummary | undefined): Totals | null {
  if (!d) return null;
  return { kcal: d.kcal, protein: d.protein ?? 0, carbs: d.carbs ?? 0, fiber: d.fiber ?? 0, fat: d.fat ?? 0 };
}

/** Every calorie goal, and the one active on a date (the newest from on or before it). */
export function useGoals() {
  const [goals, setGoals] = useState<CalorieGoalLog[]>([]);
  const load = useCallback(() => { getAllCalorieGoals().then(setGoals); }, []);
  useEffect(load, [load]);
  useDataChanged(['calorieGoalLog'], load);
  const goalOn = useCallback((date: string): CalorieGoalLog | null => {
    let g: CalorieGoalLog | null = null;
    for (const x of goals) { if (x.date <= date) g = x; else break; }
    return g;
  }, [goals]);
  return goalOn;
}

/** Water per date and the goal that applied on a date (§6.1: a coach's on their target wins). */
export function useWaterDays(reloadKey: unknown, goalOn: (date: string) => CalorieGoalLog | null) {
  const [totals, setTotals] = useState<Map<string, number>>(new Map());
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const load = useCallback(() => {
    Promise.all([getAllWaterLogs(), getProfile()]).then(([logs, p]) => {
      setTotals(totalsByDate(logs));
      setProfile(p);
    });
  }, []);
  useEffect(load, [load, reloadKey]);
  useDataChanged(['waterLog', 'profile', 'calorieGoalLog'], load);
  const goalMlOn = useCallback((date: string) => waterGoalFor(goalOn(date), profile)?.ml ?? null, [goalOn, profile]);
  return useMemo(() => ({ totals, goalMlOn }), [totals, goalMlOn]);
}
