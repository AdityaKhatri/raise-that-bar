import { describe, expect, it } from 'vitest';
import {
  accessSummary, addDays, adherence, copyWeek, effectiveModules, formatSet, monthCells, sessionVolume, shiftMonth, targetOn,
  weekDates, weekStart,
} from './model';
import type { AssignedWorkout, CalorieGoalLog, NutritionLog, Session } from '../types';

const DAY = 86400000;
const NOW = new Date(2026, 11, 11, 12).getTime();

describe('accessSummary', () => {
  it('warns within 14 days, and says when access ended', () => {
    expect(accessSummary({ status: 'active', expiresAt: NOW + 40 * DAY }, NOW).tone).toBe('ok');
    expect(accessSummary({ status: 'active', expiresAt: NOW + 3 * DAY }, NOW)).toMatchObject({ tone: 'warn', short: '3 days left' });
    expect(accessSummary({ status: 'active', expiresAt: NOW - DAY }, NOW)).toMatchObject({ tone: 'warn', short: 'Grace' });
    expect(accessSummary({ status: 'active', expiresAt: NOW - 7 * DAY }, NOW)).toMatchObject({ tone: 'off', short: 'Ended' });
    // The trainer's own end comes first: it decides.
    expect(accessSummary({ status: 'active', expiresAt: NOW + 40 * DAY, trainerExpiresAt: NOW - DAY }, NOW)).toMatchObject({ short: 'Grace' });
    expect(accessSummary({ status: 'active', expiresAt: NOW - 3 * DAY, trainerExpiresAt: NOW - 10 * DAY }, NOW)).toMatchObject({ short: 'Ended' });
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

describe('weeks', () => {
  it('starts on Sunday and crosses months and DST', () => {
    expect(weekStart('2026-12-11')).toBe('2026-12-06');
    expect(weekStart('2026-12-06')).toBe('2026-12-06');
    expect(weekStart('2026-03-03')).toBe('2026-03-01');
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(weekDates('2026-12-06')).toEqual(['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']);
  });
});

describe('copyWeek', () => {
  const aw = (id: string, date: string, by = 't1'): AssignedWorkout => ({
    id, date, workout: { name: id, notes: '', groups: [] }, exercises: [], sourceWorkoutId: null, note: '',
    assignedBy: by, assignedByName: 'Old', updatedAt: 1,
  });
  it("moves the trainer's own workouts of the week to the same weekdays, with new ids", () => {
    let n = 0;
    const out = copyWeek(
      [aw('a', '2026-12-07'), aw('b', '2026-12-12'), aw('c', '2026-12-13'), aw('d', '2026-12-08', 'other')],
      '2026-12-06', '2026-12-27', { uid: 't1', name: 'Subina' }, () => `new${++n}`, 99,
    );
    expect(out.map(a => [a.id, a.date, a.workout.name])).toEqual([['new1', '2026-12-28', 'a'], ['new2', '2027-01-02', 'b']]);
    expect(out[0]).toMatchObject({ assignedBy: 't1', assignedByName: 'Subina', updatedAt: 99 });
  });
});

describe('adherence', () => {
  const log = (date: string, kcal: number, estimateState: NutritionLog['estimateState'] = 'user-updated') =>
    ({ id: `${date}${kcal}`, date, kcal, estimateState }) as NutritionLog;
  const goal = (date: string, targetCalories: number) => ({ id: `cg_${date}`, date, targetCalories }) as CalorieGoalLog;
  it('counts complete days against the target in force, skipping days with pending meals', () => {
    const logs = [log('2026-12-07', 2000), log('2026-12-08', 2600), log('2026-12-09', 900), log('2026-12-10', 1500), log('2026-12-10', 0, 'pending')];
    const targets = [goal('2026-12-01', 2000), goal('2026-12-09', 1000)];
    expect(adherence(logs, targets, weekDates('2026-12-06'))).toEqual({ logged: 3, hit: 2, over: 1, noTarget: false });
    expect(adherence(logs, [], weekDates('2026-12-06')).noTarget).toBe(true);
    expect(targetOn(targets, '2026-12-08')?.targetCalories).toBe(2000);
    expect(targetOn(targets, '2026-11-30')).toBeNull();
  });
});
