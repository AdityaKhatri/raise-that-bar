import { describe, expect, it } from 'vitest';
import {
  dueSlot, isValidTimeZone, localParts, nextIsoDate, nextReminderAt, zonedTimeToUtc,
} from '../../functions/src/shared/push';
import type { ReminderState } from '../../functions/src/shared/push';

const KTM = 'Asia/Kathmandu'; // UTC+5:45, no daylight saving
const ktm = (date: string, time: string) => zonedTimeToUtc(date, time, KTM);

describe('zonedTimeToUtc', () => {
  it('handles a quarter-hour offset', () => {
    expect(ktm('2026-12-21', '12:00')).toBe(Date.UTC(2026, 11, 21, 6, 15));
  });

  it('follows daylight saving', () => {
    expect(zonedTimeToUtc('2026-07-01', '12:00', 'Europe/London')).toBe(Date.UTC(2026, 6, 1, 11, 0));
    expect(zonedTimeToUtc('2026-12-01', '12:00', 'Europe/London')).toBe(Date.UTC(2026, 11, 1, 12, 0));
    // The day clocks go forward in New York (02:00 → 03:00): noon is already EDT.
    expect(zonedTimeToUtc('2026-03-08', '12:00', 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 16, 0));
  });
});

describe('localParts', () => {
  it('gives the local date and minutes', () => {
    expect(localParts(Date.UTC(2026, 11, 21, 18, 30), KTM)).toEqual({ date: '2026-12-22', minutes: 15 });
  });
});

describe('nextIsoDate', () => {
  it('crosses months and years', () => {
    expect(nextIsoDate('2026-12-31')).toBe('2027-01-01');
    expect(nextIsoDate('2028-02-28')).toBe('2028-02-29');
  });
});

describe('isValidTimeZone', () => {
  it('accepts IANA names only', () => {
    expect(isValidTimeZone(KTM)).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone(42)).toBe(false);
  });
});

describe('nextReminderAt', () => {
  const state = (over: Partial<ReminderState> = {}): ReminderState =>
    ({ timeZone: KTM, water: true, food: true, sent: {}, ...over });

  it('is the next slot today', () => {
    expect(nextReminderAt(state(), ktm('2026-12-21', '10:00'))).toBe(ktm('2026-12-21', '12:00'));
  });

  it('skips categories that are off', () => {
    expect(nextReminderAt(state({ food: false }), ktm('2026-12-21', '10:00'))).toBe(ktm('2026-12-21', '14:00'));
    expect(nextReminderAt(state({ water: false, food: false }), ktm('2026-12-21', '10:00'))).toBeNull();
  });

  it('keeps an unsent slot due for an hour, then skips it', () => {
    expect(nextReminderAt(state(), ktm('2026-12-21', '12:40'))).toBe(ktm('2026-12-21', '12:00'));
    expect(nextReminderAt(state(), ktm('2026-12-21', '13:10'))).toBe(ktm('2026-12-21', '14:00'));
  });

  it('skips slots sent today', () => {
    expect(nextReminderAt(state({ sent: { food1: '2026-12-21' } }), ktm('2026-12-21', '12:05')))
      .toBe(ktm('2026-12-21', '14:00'));
  });

  it('moves to tomorrow after the last slot', () => {
    const sent = { food1: '2026-12-21', water1: '2026-12-21', water2: '2026-12-21', food2: '2026-12-21' } as const;
    expect(nextReminderAt(state({ sent }), ktm('2026-12-21', '19:31'))).toBe(ktm('2026-12-22', '12:00'));
    expect(nextReminderAt(state(), ktm('2026-12-21', '22:00'))).toBe(ktm('2026-12-22', '12:00'));
  });
});

describe('dueSlot', () => {
  const state = (over: Partial<ReminderState> = {}): ReminderState =>
    ({ timeZone: KTM, water: true, food: true, sent: {}, ...over });

  it('is the slot whose time has come', () => {
    expect(dueSlot(state(), ktm('2026-12-21', '12:00'))).toMatchObject({ id: 'food1', date: '2026-12-21', category: 'food' });
    expect(dueSlot(state(), ktm('2026-12-21', '18:20'))).toMatchObject({ id: 'water2' });
  });

  it('is nothing before a slot, after an hour late, when sent or switched off', () => {
    expect(dueSlot(state(), ktm('2026-12-21', '11:59'))).toBeNull();
    expect(dueSlot(state(), ktm('2026-12-21', '13:01'))).toBeNull();
    expect(dueSlot(state({ sent: { food1: '2026-12-21' } }), ktm('2026-12-21', '12:10'))).toBeNull();
    expect(dueSlot(state({ food: false }), ktm('2026-12-21', '12:10'))).toBeNull();
  });

  it('agrees with nextReminderAt', () => {
    const s = state();
    const now = ktm('2026-12-21', '14:30');
    const next = nextReminderAt(s, now)!;
    expect(next).toBeLessThanOrEqual(now);
    expect(dueSlot(s, now)).toMatchObject({ id: 'water1' });
  });
});
