// Daily cap on AI meal estimates (CLAUDE.md, "AI integration"). Counted per
// meal sent to the AI, per local day, on this device (IndexedDB `meta`, not synced).

import { getMeta, setMeta } from '../db/meta';
import { today } from './date';

export const DAILY_AI_ESTIMATES = 30;
const KEY = 'aiEstimateUsage';

export interface AiUsage {
  date: string; // local YYYY-MM-DD
  count: number;
}

/** Estimates still allowed on `day`. A record from another day counts as none used. */
export function estimatesLeft(usage: AiUsage | undefined, day: string, limit = DAILY_AI_ESTIMATES): number {
  const used = usage && usage.date === day ? usage.count : 0;
  return Math.max(0, limit - used);
}

export function addEstimates(usage: AiUsage | undefined, day: string, n: number): AiUsage {
  const used = usage && usage.date === day ? usage.count : 0;
  return { date: day, count: used + n };
}

export async function aiEstimatesLeft(): Promise<number> {
  return estimatesLeft(await getMeta<AiUsage>(KEY), today());
}

export async function recordAiEstimates(n: number): Promise<void> {
  if (n <= 0) return;
  await setMeta(KEY, addEstimates(await getMeta<AiUsage>(KEY), today(), n));
}
