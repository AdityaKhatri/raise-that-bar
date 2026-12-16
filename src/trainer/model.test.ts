import { describe, expect, it } from 'vitest';
import {
  accessSummary, addDays, adherence, copyWeek, effectiveModules, formatSet, formatTarget, nutritionDaysFromTotals, nutritionDocIds, trainingDocIds, monthCells, nutritionDays, sessionVolume, shiftMonth,
  sortMeals, targetOn, weekDates, weekStart, workoutDays, toTeamWorkout, missingExercises, ownCopy,
} from './model';
import type { AssignedWorkout, CalorieGoalLog, Exercise, NutritionLog, Session, Workout } from '../types';

const DAY = 86400000;
const NOW = new Date(2026, 11, 11, 12).getTime();

describe('accessSummary', () => {
  it('warns within 14 days, and says when access ended', () => {
    expect(accessSummary({ status: 'active', expiresAt: NOW + 40 * DAY }, null, NOW).tone).toBe('ok');
    expect(accessSummary({ status: 'active', expiresAt: NOW + 3 * DAY }, null, NOW)).toMatchObject({ tone: 'warn', short: '3 days left' });
    expect(accessSummary({ status: 'active', expiresAt: NOW - DAY }, null, NOW)).toMatchObject({ tone: 'warn', short: 'Grace' });
    expect(accessSummary({ status: 'active', expiresAt: NOW - 7 * DAY }, null, NOW)).toMatchObject({ tone: 'off', short: 'Ended' });
    // The org's end comes first: it decides.
    expect(accessSummary({ status: 'active', expiresAt: NOW + 40 * DAY }, NOW - DAY, NOW)).toMatchObject({ short: 'Grace' });
    expect(accessSummary({ status: 'active', expiresAt: NOW - 3 * DAY }, NOW - 10 * DAY, NOW)).toMatchObject({ short: 'Ended' });
    expect(accessSummary({ status: 'disabled', expiresAt: NOW + 40 * DAY }, null, NOW).tone).toBe('off');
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
  it("moves every coach's workouts of the week to the same weekdays, with new ids, as the copying coach's", () => {
    let n = 0;
    const out = copyWeek(
      [aw('a', '2026-12-07'), aw('b', '2026-12-12'), aw('c', '2026-12-13'), { ...aw('d', '2026-12-08', 'other'), updatedBy: 'other', updatedByName: 'Ravi' }],
      '2026-12-06', '2026-12-27', { uid: 't1', name: 'Subina' }, () => `new${++n}`, 99,
    );
    expect(out.map(a => [a.id, a.date, a.workout.name])).toEqual([['new1', '2026-12-28', 'a'], ['new2', '2026-12-29', 'd'], ['new3', '2027-01-02', 'b']]);
    expect(out[0]).toMatchObject({ assignedBy: 't1', assignedByName: 'Subina', updatedAt: 99 });
    expect(out[1]).toMatchObject({ assignedBy: 't1' });
    expect(out[1]).not.toHaveProperty('updatedBy');
    expect(out[1]).not.toHaveProperty('updatedByName');
  });
});

describe('adherence', () => {
  const log = (date: string, kcal: number, estimateState: NutritionLog['estimateState'] = 'user-updated') =>
    ({ id: `${date}${kcal}`, date, kcal, estimateState }) as NutritionLog;
  const goal = (date: string, targetCalories: number) => ({ id: `cg_${date}`, date, targetCalories }) as CalorieGoalLog;
  it('counts complete days against the target in force, skipping days with pending meals', () => {
    const logs = [log('2026-12-07', 2000), log('2026-12-08', 2600), log('2026-12-09', 900), log('2026-12-10', 1500), log('2026-12-10', 0, 'pending')];
    const targets = [goal('2026-12-01', 2000), goal('2026-12-09', 1000)];
    expect(adherence(logs, targets, weekDates('2026-12-06'))).toEqual({ logged: 3, hit: 2, over: 1, avgKcal: 1833, noTarget: false });
    expect(adherence(logs, [], weekDates('2026-12-06')).noTarget).toBe(true);
    expect(targetOn(targets, '2026-12-08')?.targetCalories).toBe(2000);
    expect(targetOn(targets, '2026-11-30')).toBeNull();
  });
});

describe('nutritionDays', () => {
  const meal = (o: Partial<NutritionLog>) => ({
    id: 'nl', date: '2026-12-07', name: '', category: 'misc', kcal: 0, notes: '', estimateState: 'user-updated', createdAt: '', updatedAt: 0, ...o,
  }) as NutritionLog;
  const targets = [{ id: 'cg_1', date: '2026-12-01', targetCalories: 2000 }] as CalorieGoalLog[];

  it('totals each day and rates it against the target in force', () => {
    const logs = [
      meal({ id: 'a', kcal: 600, protein: 40, carbs: 70 }),
      meal({ id: 'b', kcal: 1300, protein: 60 }),
      meal({ id: 'c', date: '2026-12-08', kcal: 2600 }),
      meal({ id: 'd', date: '2026-12-09', kcal: 500 }),
      meal({ id: 'e', date: '2026-12-09', kcal: 0, estimateState: 'pending', aiDescription: 'two eggs and toast' }),
    ];
    const days = nutritionDays(logs, targets, ['2026-11-30', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);
    expect(days.map(d => [d.date, d.status, d.kcal, d.target])).toEqual([
      ['2026-11-30', 'empty', 0, null],
      ['2026-12-07', 'hit', 1900, 2000],
      ['2026-12-08', 'over', 2600, 2000],
      ['2026-12-09', 'pending', 500, 2000],
      ['2026-12-10', 'empty', 0, 2000],
    ]);
    expect(days[1]).toMatchObject({ protein: 100, carbs: 70, pending: 0 });
    expect(days[3].pending).toBe(1);
    expect(nutritionDays([meal({ kcal: 900 })], [], ['2026-12-07'])[0].status).toBe('none');
    expect(nutritionDays([meal({ kcal: 900 })], targets, ['2026-12-07'])[0].status).toBe('partial');
  });

  it('orders meals by time, then meal, then when they were logged', () => {
    const out = sortMeals([
      meal({ id: 'snack', category: 'snack', createdAt: '2026-12-07T10:00:00Z' }),
      meal({ id: 'dinner', category: 'dinner', time: '19:30' }),
      meal({ id: 'early', category: 'dinner', time: '07:15' }),
      meal({ id: 'breakfast2', category: 'breakfast', createdAt: '2026-12-07T09:00:00Z' }),
      meal({ id: 'breakfast1', category: 'breakfast', createdAt: '2026-12-07T08:00:00Z' }),
    ]);
    expect(out.map(m => m.id)).toEqual(['breakfast1', 'breakfast2', 'early', 'dinner', 'snack']);
  });
});

describe('workoutDays', () => {
  const session = (date: string, assignedId: string | null = null, finishedAt: number | null = 1) =>
    ({ id: `s_${date}_${assignedId}`, date, assignedId, finishedAt }) as Session;
  const planned = (id: string, date: string) => ({ id, date }) as AssignedWorkout;

  it('marks trained, missed and still-planned days', () => {
    const dates = weekDates('2026-12-06');
    const days = workoutDays(
      [session('2026-12-07', 'p1'), session('2026-12-09', 'p2'), session('2026-12-09'), session('2026-12-10', null, null), session('2026-12-01')],
      [planned('p1', '2026-12-07'), planned('p2', '2026-12-08'), planned('p3', '2026-12-08'), planned('p4', '2026-12-11'), planned('p5', '2026-12-12')],
      dates,
      '2026-12-11',
    );
    expect(days.map(d => [d.date.slice(8), d.status, d.sessions, d.planned, d.done, d.missed])).toEqual([
      ['06', 'rest', 0, 0, 0, 0],
      ['07', 'trained', 1, 1, 1, 0],
      ['08', 'missed', 0, 2, 1, 1],   // p2 was done a day late, p3 never
      ['09', 'trained', 2, 0, 0, 0],
      ['10', 'rest', 0, 0, 0, 0],     // an unfinished session does not count
      ['11', 'planned', 0, 1, 0, 0],  // today: not missed yet
      ['12', 'planned', 0, 1, 0, 0],
    ]);
  });
});

describe('formatTarget', () => {
  const b = (o: Partial<Parameters<typeof formatTarget>[0]>) => ({
    targetSets: null, targetReps: null, targetWeight: null, targetTime: null, targetDistance: null, restSec: null, ...o,
  });
  it('reads like a coach writes it', () => {
    expect(formatTarget(b({ targetSets: 4, targetReps: '6-8', targetWeight: 60, restSec: 90 }))).toBe('4 × 6-8 reps · 60 kg · rest 90 s');
    expect(formatTarget(b({ targetSets: 3, targetReps: 'AMRAP' }))).toBe('3 × AMRAP');
    expect(formatTarget(b({ targetSets: 3, targetTime: 45 }))).toBe('3 × 45 s');
    expect(formatTarget(b({ targetTime: 300 }))).toBe('300 s');
    expect(formatTarget(b({ targetSets: 1 }))).toBe('1 set');
    expect(formatTarget(b({ targetDistance: 2500 }))).toBe('2.5 km');
    expect(formatTarget(b({}))).toBe('No targets');
  });
});

describe('stats doc ids', () => {
  it('names every month and year a range touches', () => {
    expect(trainingDocIds('2026-12-27', '2027-01-02')).toEqual(['training_2026-12', 'training_2027-01']);
    expect(trainingDocIds('2026-11-01', '2026-12-14')).toEqual(['training_2026-11', 'training_2026-12']);
    expect(trainingDocIds('2026-12-01', '2026-12-31')).toEqual(['training_2026-12']);
    expect(nutritionDocIds('2026-12-27', '2027-01-02')).toEqual(['nutrition_2026', 'nutrition_2027']);
    expect(nutritionDocIds('2026-03-01', '2026-03-07')).toEqual(['nutrition_2026']);
  });
});

describe('nutritionDaysFromTotals', () => {
  const target = (date: string, kcal: number) => ({ id: `cg_${date}`, date, targetCalories: kcal, calculatedMaintenance: 2200, weightAtTime: 70, note: '', updatedAt: 1 });
  it('matches nutritionDays from the day totals: status, target in force, meal count', () => {
    const totals = new Map([
      ['2026-12-13', { kcal: 1700, protein: 90, carbs: 200, fat: 50, fiber: 25, meals: 3, pending: 0 }],
      ['2026-12-14', { kcal: 400, protein: 20, carbs: 50, fat: 10, fiber: 5, meals: 2, pending: 1 }],
    ]);
    const days = nutritionDaysFromTotals(totals, [target('2026-11-01', 1700)], ['2026-12-12', '2026-12-13', '2026-12-14']);
    expect(days.map(d => [d.date, d.status, d.kcal, d.mealCount, d.target])).toEqual([
      ['2026-12-12', 'empty', 0, 0, 1700],
      ['2026-12-13', 'hit', 1700, 3, 1700],
      ['2026-12-14', 'pending', 400, 2, 1700],
    ]);
    expect(days.every(d => d.meals.length === 0)).toBe(true);
  });
});

describe('team workouts', () => {
  const ex = (id: string, source: Exercise['source']): Exercise => ({
    id, name: id, muscleGroup: 'legs', secondaryMuscles: [], equipment: 'barbell', category: 'muscle',
    videoUrl: null, defaultUnit: 'kg', source, archived: false, updatedAt: 1,
  });
  const block = (exerciseId: string) => ({
    id: exerciseId, exerciseId, targetSets: 3, targetReps: '5', targetWeight: null, targetTime: null, targetDistance: null, restSec: null, notes: '',
  });
  const w: Workout = {
    id: 'w1', name: 'Legs', notes: '', archived: false, updatedAt: 1, tags: ['strength'],
    groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: [block('ex_squat'), block('mine'), block('theirs')] }],
  };
  const library = new Map([['ex_squat', ex('ex_squat', 'library')], ['mine', ex('mine', 'custom')]]);

  it("snapshots the custom exercises used: the coach's own, and another coach's kept from before", () => {
    const t = toTeamWorkout(w, library, [ex('theirs', 'custom'), ex('unused', 'custom')], { uid: 'c1', name: 'Ravi' }, 9);
    expect(t.exercises.map(e => e.id)).toEqual(['mine', 'theirs']);
    expect(t).toMatchObject({ id: 'w1', updatedBy: 'c1', updatedByName: 'Ravi', updatedAt: 9, archived: false, tags: ['strength'] });
    expect(missingExercises(t, library).map(e => e.id)).toEqual(['theirs']);
  });

  it('copies a team workout as an own workout without the team fields', () => {
    const t = toTeamWorkout(w, library, [], { uid: 'c1', name: 'Ravi' }, 9);
    const own = ownCopy(t, 'w2', 10);
    expect(own).toEqual({ id: 'w2', name: 'Legs', notes: '', groups: w.groups, archived: false, tags: ['strength'], updatedAt: 10 });
  });
});
