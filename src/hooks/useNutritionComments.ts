import { useCallback, useEffect, useState } from 'react';
import { getAllNutritionComments } from '../db/nutritionComments';
import type { NutritionComment } from '../types';
import { useDataChanged } from './useDataChanged';

/** The trainer's comments on days of eating, by date, oldest first. Always empty in legacy mode. */
export function useNutritionComments(): Map<string, NutritionComment[]> {
  const [byDate, setByDate] = useState<Map<string, NutritionComment[]>>(new Map());
  const load = useCallback(() => {
    getAllNutritionComments().then(all => {
      const m = new Map<string, NutritionComment[]>();
      for (const c of [...all].sort((a, b) => a.createdAt - b.createdAt)) {
        m.set(c.date, [...(m.get(c.date) ?? []), c]);
      }
      setByDate(m);
    });
  }, []);
  useEffect(load, [load]);
  useDataChanged(['nutritionComments'], load);
  return byDate;
}
