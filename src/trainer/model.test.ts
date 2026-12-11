import { describe, expect, it } from 'vitest';
import { accessSummary, effectiveModules, formatSet, monthCells, sessionVolume, shiftMonth } from './model';
import type { Session } from '../types';

const DAY = 86400000;
const NOW = new Date(2026, 11, 11, 12).getTime();

describe('accessSummary', () => {
  it('warns within 14 days, and says when access ended', () => {
    expect(accessSummary({ status: 'active', expiresAt: NOW + 40 * DAY }, NOW).tone).toBe('ok');
    expect(accessSummary({ status: 'active', expiresAt: NOW + 3 * DAY }, NOW)).toMatchObject({ tone: 'warn', short: '3 days left' });
    expect(accessSummary({ status: 'active', expiresAt: NOW - DAY }, NOW)).toMatchObject({ tone: 'off', short: 'Ended' });
    expect(accessSummary({ status: 'disabled', expiresAt: NOW + 40 * DAY }, NOW).tone).toBe('off');
  });
});

describe('effectiveModules', () => {
  it('needs the module on for the client and in the trainer plan', () => {
    expect(effectiveModules({ modules: { workout: true, nutrition: true } }, { workout: true, nutrition: false }))
      .toEqual({ workout: true, nutrition: false });
  });
});

describe('calendar', () => {
  it('pads to the first weekday and lists every day', () => {
    const cells = monthCells(2026, 11); // December 2026 starts on a Tuesday
    expect(cells.slice(0, 3)).toEqual([null, null, '2026-12-01']);
    expect(cells.at(-1)).toBe('2026-12-31');
  });
  it('shifts across years', () => {
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 });
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 });
  });
});

describe('sessions', () => {
  const set = (o: Partial<Session['groups'][0]['blocks'][0]['sets'][0]>) => ({
    completed: true, weight: null, reps: null, time: null, distance: null, rpe: null, notes: '', ...o,
  });
  it('volume counts completed weighted sets only', () => {
    const s = { groups: [{ blocks: [{ sets: [set({ weight: 80, reps: 5 }), set({ weight: 80, reps: 5, completed: false }), set({ reps: 10 })] }] }] } as unknown as Session;
    expect(sessionVolume(s)).toBe(400);
  });
  it('formats each kind of set', () => {
    expect(formatSet(set({ weight: 80, reps: 8, rpe: 8 }))).toBe('80 kg × 8 · RPE 8');
    expect(formatSet(set({ time: 45 }))).toBe('45 s');
    expect(formatSet(set({ time: 1200, distance: 3500 }))).toBe('1200 s · 3.5 km');
    expect(formatSet(set({}))).toBe('—');
  });
});
