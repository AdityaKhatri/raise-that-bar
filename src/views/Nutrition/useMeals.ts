import { useCallback, useEffect, useState } from 'react';
import {
  addNutritionLog, deleteNutritionLog, getAllNutritionLogs, getNutritionLogsByDate, updateNutritionLog, updateNutritionLogs,
} from '../../db/nutritionLog';
import { getActiveGoalForDate } from '../../db/calorieGoalLog';
import { AI_LIMIT_MESSAGE, estimateMeals, MAX_MEALS_PER_REQUEST } from '../../lib/mealEstimator';
import { aiEstimatesLeft } from '../../lib/aiQuota';
import { useDataChanged } from '../../hooks/useDataChanged';
import { macroFields } from './meals';
import type { MealEntry } from './meals';
import type { CalorieGoalLog, NutritionLog } from '../../types';

const byCreated = (a: NutritionLog, b: NutritionLog) => a.createdAt.localeCompare(b.createdAt);

/**
 * One day's meals and the targets active on it, with add / edit / remove.
 * `version` goes up after every write here, for views that derive from all days.
 */
export function useDayMeals(date: string) {
  const [logs, setLogs] = useState<NutritionLog[]>([]);
  const [goal, setGoal] = useState<CalorieGoalLog | null>(null);
  const [version, setVersion] = useState(0);
  const bump = () => setVersion(v => v + 1);

  const reload = useCallback(() => {
    Promise.all([getNutritionLogsByDate(date), getActiveGoalForDate(date)]).then(([l, g]) => {
      setLogs([...l].sort(byCreated));
      setGoal(g);
    });
  }, [date]);
  useEffect(reload, [reload]);
  useDataChanged(['nutritionLog', 'calorieGoalLog'], reload);

  async function add(entry: MealEntry) {
    const { macros, ...rest } = entry;
    const log = await addNutritionLog({ ...rest, ...macroFields(macros), time: entry.time || undefined, date });
    setLogs(prev => [...prev, log].sort(byCreated));
    bump();
  }

  async function update(log: NutritionLog, entry: MealEntry) {
    const { macros, ...rest } = entry;
    const saved = await updateNutritionLog({ ...log, ...rest, ...macroFields(macros), time: entry.time || undefined });
    setLogs(prev => prev.map(l => (l.id === saved.id ? saved : l)).sort(byCreated));
    bump();
  }

  async function remove(id: string) {
    await deleteNutritionLog(id);
    setLogs(prev => prev.filter(l => l.id !== id));
    bump();
  }

  return { logs, goal, version, reload, bump, add, update, remove };
}

/**
 * Meals on any day saved with only a description, and "Estimate all": one
 * request per tap, capped by the request size and the day's AI estimates left
 * (CLAUDE.md, "Offline / AI-down meal logging").
 */
export function usePendingEstimates(reloadKey: unknown, onEstimated: () => void) {
  const [pending, setPending] = useState<NutritionLog[]>([]);
  const [estimating, setEstimating] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  // AI estimates left today; null until read.
  const [aiLeft, setAiLeft] = useState<number | null>(null);

  const load = useCallback(() => {
    getAllNutritionLogs().then(all => setPending(all.filter(l => l.estimateState === 'pending')));
  }, []);
  useEffect(load, [load, reloadKey]);
  useDataChanged(['nutritionLog'], load);

  // Re-read after estimating and when the app comes back to the front (a new day resets it).
  useEffect(() => {
    const read = () => { aiEstimatesLeft().then(setAiLeft).catch(() => {}); };
    read();
    const onVisible = () => { if (document.visibilityState === 'visible') read(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reloadKey]);

  async function estimateAll() {
    if (pending.length === 0) return;
    const left = await aiEstimatesLeft();
    setAiLeft(left);
    if (left === 0) { setSummary(AI_LIMIT_MESSAGE); return; }
    // Never-tried meals first (meals that failed as "too vague" can't hog every batch), then oldest.
    const batch = [...pending]
      .sort((a, b) => Number(!!a.estimateError) - Number(!!b.estimateError) || a.createdAt.localeCompare(b.createdAt))
      .slice(0, Math.min(MAX_MEALS_PER_REQUEST, left));
    const remainingAfter = pending.length - batch.length;
    setEstimating(true);
    setSummary(null);
    try {
      const results = await estimateMeals(batch.map(l => ({ id: l.id, description: (l.aiDescription || l.name).trim() })));
      const resultById = new Map(results.map(r => [r.id, r]));
      const changed: NutritionLog[] = batch.map(l => {
        const r = resultById.get(l.id);
        if (!r || (!r.ok && r.limited)) return l;
        if (!r.ok) return { ...l, estimateError: r.error };
        return {
          ...l,
          name: l.name || r.title,
          kcal: r.kcal,
          protein: r.protein ?? undefined,
          carbs: r.carbs ?? undefined,
          fat: r.fat ?? undefined,
          fiber: r.fiber ?? undefined,
          estimateState: 'ai-triggered' as const,
          estimateError: undefined,
        };
      });
      await updateNutritionLogs(changed);
      load();
      onEstimated();

      const okCount = results.filter(r => r.ok).length;
      const failed = results.filter(r => !r.ok);
      const stillPending = failed.length + remainingAfter;
      const tail = stillPending > 0 ? ` — ${stillPending} still pending` : '';
      if (okCount === 0 && failed.length > 0 && !failed[0].ok) setSummary(failed[0].error);
      else if (failed.length === 0) setSummary(`Estimated ${okCount} meal${okCount === 1 ? '' : 's'}${tail}`);
      else setSummary(`Estimated ${okCount} of ${results.length}${tail}`);
    } finally {
      setEstimating(false);
      aiEstimatesLeft().then(setAiLeft).catch(() => {});
    }
  }

  return { pending, estimating, summary, aiLeft, estimateAll };
}
