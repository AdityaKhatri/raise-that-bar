import { describe, expect, it } from 'vitest';
import { addDays, dayOfWeek, formatDateRange, weekOf } from './date';

describe('date helpers', () => {
  it('dayOfWeek: 0 Sunday … 6 Saturday', () => {
    expect(dayOfWeek('2026-12-20')).toBe(0);
    expect(dayOfWeek('2026-12-19')).toBe(6);
  });

  it('addDays crosses months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('weekOf runs Saturday to Friday', () => {
    const w = weekOf('2026-12-23');
    expect(w[0]).toBe('2026-12-19');
    expect(w[6]).toBe('2026-12-25');
  });

  it('formatDateRange within and across months', () => {
    expect(formatDateRange('2026-12-19', '2026-12-25')).toBe('Dec 19–25');
    expect(formatDateRange('2026-11-28', '2026-12-04')).toBe('Nov 28 – Dec 4');
  });
});
