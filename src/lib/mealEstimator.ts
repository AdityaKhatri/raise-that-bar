// AI meal estimation via the Cloudflare Worker → Gemini proxy.
// Meals go out as ONE array in ONE request (up to MAX_MEALS_PER_REQUEST), so each
// "Estimate" tap costs a single call against the proxy's rate limit.

import { aiEstimatesLeft, DAILY_AI_ESTIMATES, recordAiEstimates } from './aiQuota';

export { DAILY_AI_ESTIMATES };

const GEMINI_PROXY_URL = import.meta.env.VITE_GEMINI_PROXY_URL as string;

/** Most meals sent in one request. Callers slice; users tap again for the next batch. */
export const MAX_MEALS_PER_REQUEST = 50;

/** A description must be at least this detailed before it can be saved without numbers. */
export const MIN_DESC_CHARS = 6;
export const MIN_DESC_WORDS = 2;

export function isDescriptionDetailed(desc: string): boolean {
  const t = desc.trim();
  return t.length >= MIN_DESC_CHARS && t.split(/\s+/).filter(Boolean).length >= MIN_DESC_WORDS;
}

export async function callGemini(prompt: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(GEMINI_PROXY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
  } catch {
    throw new Error('AI unavailable — check your connection or enter manually.');
  }
  const data = await res.json().catch(() => ({})) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    error?: string | { message?: string };
  };
  if (!res.ok) {
    const err = data.error;
    throw new Error(typeof err === 'string' ? err : err?.message ?? 'AI unavailable — try again or enter manually.');
  }
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Empty response from AI.');
  return text.replace(/```json|```/g, '').trim();
}

export interface MealEstimateInput {
  id: string;
  description: string;
}

export type MealEstimateResult =
  | { id: string; ok: true; title: string; kcal: number; protein: number | null; carbs: number | null; fat: number | null; fiber: number | null }
  | { id: string; ok: false; error: string; /** Not sent: the day's AI estimates are used up. */ limited?: true };

/** Shown when the day's estimates are used up; the meal stays pending for a bulk estimate tomorrow. */
export const AI_LIMIT_MESSAGE = "That's too many estimates in a day. Don't worry, you'll be able to do this in bulk tomorrow.";

const BATCH_PROMPT = (meals: MealEstimateInput[]) =>
  `You are a nutrition estimator. You will receive a JSON array of meals a person ate, each with an "id" and a "description".
Return ONLY a valid JSON array — no markdown, no explanation, nothing else — with exactly one object per input meal, keeping the same "id":
[{"id":"<input id>","title":"brief meal name","total_cal":number,"total_protein":number,"total_carbs":number,"total_fat":number,"total_fiber":number,"status":"success"}]
Protein, carbs, fat and fiber are in grams.
Estimate each meal independently. Use status "failure" (other fields may be 0) only if that description is completely too vague to estimate even roughly (e.g. just "food" or "stuff").
For anything with recognisable food items, always return "success" with your best estimate.

Meals:
${JSON.stringify(meals.map(m => ({ id: m.id, description: m.description })))}`;

interface RawEstimate {
  id?: string;
  title?: string;
  total_cal?: number;
  total_protein?: number;
  total_carbs?: number;
  total_fat?: number;
  total_fiber?: number;
  status?: string;
}

/** Whole grams, or null when the AI left it out or sent something that is not a number. */
function grams(v: unknown): number | null {
  if (v == null) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function requestEstimates(meals: MealEstimateInput[]): Promise<MealEstimateResult[]> {
  const text = await callGemini(BATCH_PROMPT(meals));
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) throw new Error('AI returned an unexpected response.');
  const parsed = JSON.parse(match[0]) as RawEstimate[];
  const byId = new Map(parsed.filter(r => r && typeof r.id === 'string').map(r => [r.id!, r]));

  return meals.map((m): MealEstimateResult => {
    const r = byId.get(m.id);
    if (!r) return { id: m.id, ok: false, error: 'No estimate returned — try again.' };
    if (r.status === 'failure') return { id: m.id, ok: false, error: 'Too vague to estimate — add more detail.' };
    const kcal = Math.round(Number(r.total_cal) || 0);
    if (kcal <= 0) return { id: m.id, ok: false, error: 'Could not estimate calories — add more detail.' };
    return {
      id: m.id,
      ok: true,
      title: r.title?.trim() || m.description,
      kcal,
      protein: grams(r.total_protein),
      carbs: grams(r.total_carbs),
      fat: grams(r.total_fat),
      fiber: grams(r.total_fiber),
    };
  });
}

/**
 * Estimate many meals in a single request. Never throws — each meal gets its own result.
 * At most the day's remaining AI estimates (DAILY_AI_ESTIMATES) are sent, in the order
 * given; the rest come back `limited` without a request. If the request fails (offline,
 * proxy down, rate-limited), every sent meal gets that error and stays pending, and
 * nothing is counted.
 */
export async function estimateMeals(meals: MealEstimateInput[]): Promise<MealEstimateResult[]> {
  if (meals.length === 0) return [];
  const left = await aiEstimatesLeft().catch(() => DAILY_AI_ESTIMATES);
  const send = meals.slice(0, left);
  const over: MealEstimateResult[] = meals.slice(send.length)
    .map(m => ({ id: m.id, ok: false as const, error: AI_LIMIT_MESSAGE, limited: true as const }));
  if (send.length === 0) return over;
  try {
    const results = await requestEstimates(send);
    await recordAiEstimates(send.length).catch(() => {});
    return [...results, ...over];
  } catch (e) {
    const error = e instanceof Error ? e.message : 'AI unavailable — try again or enter manually.';
    return [...send.map(m => ({ id: m.id, ok: false as const, error })), ...over];
  }
}
