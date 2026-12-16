import { beforeEach, describe, expect, it, vi } from 'vitest';

// The day's count lives in IndexedDB meta; keep it in memory here.
let usage: unknown;
vi.mock('../db/meta', () => ({
  getMeta: vi.fn(async () => usage),
  setMeta: vi.fn(async (_k: string, v: unknown) => { usage = v; }),
}));

const { estimateMeals, AI_LIMIT_MESSAGE } = await import('./mealEstimator');
const { today } = await import('./date');

function geminiReply(ids: string[]) {
  const text = JSON.stringify(ids.map(id => ({ id, title: `Meal ${id}`, total_cal: 400, total_protein: 20, total_carbs: 50, total_fat: 12, total_fiber: 6, status: 'success' })));
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
}

const meals = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, description: `meal number ${i}` }));

describe('estimateMeals daily limit', () => {
  beforeEach(() => { usage = undefined; vi.unstubAllGlobals(); });

  it('sends at most the day\'s remaining estimates; the rest come back limited, unsent', async () => {
    usage = { date: today(), count: 27 };
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const prompt = JSON.parse(init.body as string).prompt as string;
      const ids = [...prompt.matchAll(/"id":"(m\d+)"/g)].map(m => m[1]);
      return geminiReply(ids);
    });
    vi.stubGlobal('fetch', fetchMock);

    const results = await estimateMeals(meals(5));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(results.slice(0, 3).every(r => r.ok)).toBe(true);
    expect(results[0]).toMatchObject({ protein: 20, carbs: 50, fat: 12, fiber: 6 });
    expect(results.slice(3)).toEqual([
      { id: 'm3', ok: false, error: AI_LIMIT_MESSAGE, limited: true },
      { id: 'm4', ok: false, error: AI_LIMIT_MESSAGE, limited: true },
    ]);
    expect(usage).toEqual({ date: today(), count: 30 });

    const again = await estimateMeals(meals(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(again[0]).toMatchObject({ ok: false, limited: true });
  });

  it('a failed request is not counted', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    const [r] = await estimateMeals(meals(1));
    expect(r).toMatchObject({ ok: false });
    expect('limited' in r).toBe(false);
    expect(usage).toBeUndefined();
  });
});
