import { describe, expect, it } from 'vitest';
import { addEstimates, DAILY_AI_ESTIMATES, estimatesLeft } from './aiQuota';

describe('daily AI estimates', () => {
  it('allows 30 a day, counted per local day', () => {
    expect(DAILY_AI_ESTIMATES).toBe(30);
    expect(estimatesLeft(undefined, '2026-12-15')).toBe(30);
    const used = addEstimates(addEstimates(undefined, '2026-12-15', 20), '2026-12-15', 8);
    expect(used).toEqual({ date: '2026-12-15', count: 28 });
    expect(estimatesLeft(used, '2026-12-15')).toBe(2);
    expect(estimatesLeft(addEstimates(used, '2026-12-15', 5), '2026-12-15')).toBe(0);
  });

  it('starts again the next day', () => {
    const used = { date: '2026-12-15', count: 30 };
    expect(estimatesLeft(used, '2026-12-16')).toBe(30);
    expect(addEstimates(used, '2026-12-16', 3)).toEqual({ date: '2026-12-16', count: 3 });
  });
});
