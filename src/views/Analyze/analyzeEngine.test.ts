import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDateRange } from './analyzeEngine';

describe('getDateRange', () => {
  afterEach(() => vi.useRealTimers());

  it('counts back from the local day, not the UTC one', () => {
    // 00:30 local time on 21 Dec: in zones ahead of UTC this is still 20 Dec in UTC.
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 21, 0, 30));
    expect(getDateRange('7d')).toEqual({ from: '2026-12-14', to: '2026-12-21' });
    expect(getDateRange('3mo')).toEqual({ from: '2026-09-21', to: '2026-12-21' });
    expect(getDateRange('custom', '2026-01-01', '2026-02-01')).toEqual({ from: '2026-01-01', to: '2026-02-01' });
  });
});
