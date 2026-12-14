import { useCallback, useEffect, useState } from 'react';
import { getAllSessions } from '../db/sessions';
import { getAllNutritionLogs } from '../db/nutritionLog';
import { getAllBodyweight } from '../db/bodyweight';
import { getAllStatsDocs } from '../db/stats';
import { historyFrom } from '../sync/history';
import {
  bodyweightFromDocs, daysFromDocs, mergeBodyweight, mergeDays, mergeSummaries, summariesFromDocs, summarizeSession,
} from '../stats/derive';
import type { BodyweightPoint, DaySummary, SessionSummary } from '../stats/derive';
import { useDataChanged } from './useDataChanged';

// The user's whole history as stats (src/stats/derive.ts): this device's
// records where it holds them, the server's stats docs for older history
// (account mode). In legacy mode the device holds everything. Each hook reloads
// when sync pulls changes, and when `reloadKey` changes (e.g. after a local write).

/** A summary per finished session, all history, in no particular order. */
export function useTrainingSummaries(reloadKey?: unknown): SessionSummary[] | null {
  const [state, setState] = useState<SessionSummary[] | null>(null);
  const load = useCallback(() => {
    Promise.all([getAllSessions(), getAllStatsDocs(), historyFrom('sessions')]).then(([sessions, docs, held]) => {
      const local = sessions.map(summarizeSession).filter((s): s is SessionSummary => s !== null);
      setState(mergeSummaries(summariesFromDocs(docs), local, held));
    });
  }, []);
  useEffect(load, [load, reloadKey]);
  useDataChanged(['sessions', 'stats'], load);
  return state;
}

/** Food totals per day ('YYYY-MM-DD'), all history. */
export function useNutritionDays(reloadKey?: unknown): Map<string, DaySummary> | null {
  const [state, setState] = useState<Map<string, DaySummary> | null>(null);
  const load = useCallback(() => {
    Promise.all([getAllNutritionLogs(), getAllStatsDocs(), historyFrom('nutritionLog')]).then(([logs, docs, held]) => {
      setState(mergeDays(daysFromDocs(docs), logs, held));
    });
  }, []);
  useEffect(load, [load, reloadKey]);
  useDataChanged(['nutritionLog', 'stats'], load);
  return state;
}

/** Every bodyweight entry, oldest first. */
export function useBodyweightSeries(reloadKey?: unknown): BodyweightPoint[] | null {
  const [state, setState] = useState<BodyweightPoint[] | null>(null);
  const load = useCallback(() => {
    Promise.all([getAllBodyweight(), getAllStatsDocs(), historyFrom('bodyweight')]).then(([entries, docs, held]) => {
      const local = entries.map(b => ({ date: b.date, weight: b.weight, unit: b.unit }));
      setState(mergeBodyweight(bodyweightFromDocs(docs), local, held));
    });
  }, []);
  useEffect(load, [load, reloadKey]);
  useDataChanged(['bodyweight', 'stats'], load);
  return state;
}
