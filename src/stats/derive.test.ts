import { describe, expect, it } from 'vitest';
import type { Session, SessionSet } from '../types';
import {
  bodyweightFromDocs, daysFromDocs, exercisePoints, lastPerformance, mergeBodyweight, mergeDays, mergeSummaries,
  personalRecords, streakDates, summarizeDay, summarizeSession, summariesFromDocs, trainingTotals, usedExerciseIds,
  workoutUsage,
} from './derive';
import type { SessionSummary } from './derive';

const set = (o: Partial<SessionSet>): SessionSet => ({
  completed: true, weight: null, reps: null, time: null, distance: null, rpe: null, notes: '', ...o,
});
function session(id: string, date: string, blocks: { ex: string; sets: SessionSet[]; skipped?: boolean }[], extra: Partial<Session> = {}): Session {
  return {
    id, date, startedAt: Date.parse(`${date}T10:00:00`), finishedAt: Date.parse(`${date}T11:00:00`), durationMs: 3600_000,
    workoutId: 'w1', workoutName: 'Upper A', unplanned: false, notes: '', estimatedKcal: 250, updatedAt: 1,
    groups: [{ id: 'g', name: 'Main', groupType: 'main', blocks: blocks.map((b, i) => ({
      id: `b${i}`, exerciseId: b.ex, exerciseName: b.ex.toUpperCase(), skipped: !!b.skipped, skipReason: '', sets: b.sets,
    })) }],
    ...extra,
  };
}
const sum = (s: Session) => summarizeSession(s)!;

describe('summarizeSession', () => {
  it('only finished, live sessions', () => {
    expect(summarizeSession(session('a', '2026-11-01', [], { finishedAt: null }))).toBeNull();
    expect(summarizeSession({ ...session('a', '2026-11-01', []), deleted: true })).toBeNull();
  });

  it('matches the Progress formulas: totals volume, top set, e1RM, chart volume', () => {
    const s = sum(session('a', '2026-11-01', [
      { ex: 'bench', sets: [set({ weight: 80, reps: 5 }), set({ weight: 85, reps: 3 }), set({ weight: 100, reps: 1, completed: false })] },
      { ex: 'bench', sets: [set({ weight: 60, reps: null })] },
      { ex: 'plank', sets: [set({ time: 60 }), set({ time: 45 })] },
    ]));
    // Totals: completed sets with weight and reps both set.
    expect(s.volume).toBe(80 * 5 + 85 * 3);
    const bench = s.exercises.find(e => e.id === 'bench')!;
    expect(bench).toMatchObject({ sets: 3, top: 85, volume: 80 * 5 + 85 * 3 + 60 * 1 });
    // Best e1RM: 85 × (1 + 3/30) = 93.5 beats 80 × (1 + 5/30) = 93.3.
    expect(bench.best).toEqual({ weight: 85, reps: 3, e1rm: 85 * (1 + 3 / 30) });
    expect(bench.last).toEqual({ weight: 85, reps: 3, time: null });
    const plank = s.exercises.find(e => e.id === 'plank')!;
    expect(plank).toMatchObject({ sets: 2, time: 105 });
    expect(plank.top).toBeUndefined();
    expect(plank.best).toBeUndefined();
    expect(plank.last).toEqual({ weight: null, reps: null, time: 60 });
  });

  it('skipped blocks count for "Prev:" and the exercise list, not for sets or cardio', () => {
    const s = sum(session('a', '2026-11-01', [{ ex: 'row', skipped: true, sets: [set({ weight: 50, reps: 10, time: 30 })] }]));
    expect(s.exercises[0]).toMatchObject({ id: 'row', sets: 0, top: 50 });
    expect(s.exercises[0].time).toBeUndefined();
    expect(s.exercises[0].last).toEqual({ weight: 50, reps: 10, time: 30 });
  });

  it('"Prev:" ties go to more reps; an exercise with no completed set has none', () => {
    const s = sum(session('a', '2026-11-01', [
      { ex: 'squat', sets: [set({ weight: 100, reps: 3 }), set({ weight: 100, reps: 5 }), set({ weight: 100, reps: 4 })] },
      { ex: 'lunge', sets: [set({ weight: 20, reps: 8, completed: false })] },
    ]));
    expect(s.exercises[0].last).toEqual({ weight: 100, reps: 5, time: null });
    expect(s.exercises[1].last).toBeUndefined();
    expect(usedExerciseIds([s])).toEqual(new Set(['squat', 'lunge']));
  });

  it('tolerates malformed nested data (the rules check list types only)', () => {
    const bad = {
      ...session('a', '2026-11-01', []), estimatedKcal: '300' as unknown as number,
      groups: [null, { blocks: 'x' }, { blocks: [null, { exerciseId: 5 }, { exerciseId: 'row', exerciseName: 'Row', skipped: false,
        sets: [null, { completed: true, weight: '80', reps: 5 }, { completed: true, weight: 60, reps: 10 }] }] }],
    } as unknown as Session;
    const s = summarizeSession(bad)!;
    expect(s.kcal).toBe(0);
    expect(s.exercises).toEqual([expect.objectContaining({ id: 'row', sets: 2, top: 60, volume: 600 })]);
    expect(s.volume).toBe(600);
  });

  it('has no undefined values (Firestore rejects them)', () => {
    const s = sum(session('a', '2026-11-01', [{ ex: 'plank', sets: [set({ time: 60 })] }], { estimatedKcal: undefined }));
    const hasUndefined = (v: unknown): boolean =>
      v === undefined || (typeof v === 'object' && v !== null && Object.values(v).some(hasUndefined));
    expect(hasUndefined(s)).toBe(false);
  });
});

describe('derived numbers', () => {
  const older = sum(session('s1', '2026-11-01', [{ ex: 'bench', sets: [set({ weight: 80, reps: 8 })] }]));
  const newer = sum(session('s2', '2026-11-08', [{ ex: 'bench', sets: [set({ weight: 82.5, reps: 5 })] }], { workoutId: 'w2' }));

  it('lastPerformance: the most recent session, skipping the current one', () => {
    expect(lastPerformance([older, newer], null).get('bench')).toEqual({ weight: 82.5, reps: 5, time: null });
    expect(lastPerformance([older, newer], 's2').get('bench')).toEqual({ weight: 80, reps: 8, time: null });
  });

  it('personalRecords: best e1RM per exercise, with its date', () => {
    const prs = personalRecords([older, newer], id => (id === 'bench' ? 'Bench Press' : undefined));
    expect(prs).toHaveLength(1);
    // 80 × (1 + 8/30) = 101.3 beats 82.5 × (1 + 5/30) = 96.25
    expect(prs[0]).toMatchObject({ exerciseName: 'Bench Press', weight: 80, reps: 8, date: '2026-11-01' });
  });

  it('exercisePoints: oldest first', () => {
    expect(exercisePoints([newer, older], 'bench').map(p => [p.date, p.topWeight, p.label])).toEqual([
      ['2026-11-01', 80, '11/01'], ['2026-11-08', 82.5, '11/08'],
    ]);
  });

  it('totals and template usage', () => {
    expect(trainingTotals([older, newer])).toEqual({ sessions: 2, volume: 80 * 8 + 82.5 * 5, durationMs: 7200_000, kcal: 500 });
    expect(workoutUsage([older, newer])).toEqual(new Map([['w1', 1], ['w2', 1]]));
  });

  it('streakDates: counts back from today, or from yesterday on a rest day', () => {
    const dates = new Set(['2026-12-08', '2026-12-09', '2026-12-10']);
    expect(streakDates(dates, '2026-12-10').size).toBe(3);
    expect(streakDates(dates, '2026-12-11').size).toBe(3);
    expect(streakDates(dates, '2026-12-12').size).toBe(0);
    // Across a month boundary
    expect(streakDates(new Set(['2026-11-30', '2026-12-01']), '2026-12-01').size).toBe(2);
  });
});

describe('server docs and merging', () => {
  const docs = [
    { id: 'training_2026-10', sessions: { old: { ...(summarizeSession(session('old', '2026-10-02', []))!), id: undefined } } },
    { id: 'nutrition_2026', days: { '2026-10-02': { kcal: 2100, protein: 120, carbs: 200, meals: 3, pending: 0 } } },
    { id: 'bodyweight', entries: { '2026-10-02': { weight: 80, unit: 'kg' as const }, '2026-12-01': { weight: 79, unit: 'kg' as const } } },
  ];

  it('reads summaries, days and bodyweight from the docs', () => {
    expect(summariesFromDocs(docs).map(s => s.id)).toEqual(['old']);
    expect(daysFromDocs(docs).get('2026-10-02')?.kcal).toBe(2100);
    expect(bodyweightFromDocs(docs).map(b => b.date)).toEqual(['2026-10-02', '2026-12-01']);
  });

  it('mergeSummaries: server for older history, local for what the device holds', () => {
    const server: SessionSummary[] = [
      { ...sum(session('old', '2026-10-02', [])) },
      { ...sum(session('recent', '2026-11-20', [])) },   // held locally: local decides (here: deleted)
      { ...sum(session('fetched', '2026-09-01', [])), kcal: 1 },
    ];
    const local = [sum(session('fetched', '2026-09-01', []))];
    const merged = mergeSummaries(server, local, '2026-11-06');
    expect(merged.map(s => s.id).sort()).toEqual(['fetched', 'old']);
    expect(merged.find(s => s.id === 'fetched')!.kcal).toBe(250);
    // Legacy mode, or all history held: local only.
    expect(mergeSummaries(server, local, '').map(s => s.id)).toEqual(['fetched']);
  });

  it('mergeDays: a partly held old day keeps the server total', () => {
    const server = new Map([['2026-10-02', { kcal: 2100, protein: 120, carbs: 200, fat: 0, fiber: 0, meals: 3, pending: 1 }]]);
    const local = [
      { date: '2026-10-02', kcal: 0, estimateState: 'pending' },
      { date: '2026-11-20', kcal: 500, protein: 30, estimateState: 'user-updated' },
    ];
    const merged = mergeDays(server, local, '2026-11-06');
    expect(merged.get('2026-10-02')?.kcal).toBe(2100);
    expect(merged.get('2026-11-20')).toEqual({ kcal: 500, protein: 30, carbs: 0, fat: 0, fiber: 0, meals: 1, pending: 0 });
    expect(summarizeDay([])).toBeNull();
  });

  it('mergeBodyweight: server entries before the held range fill the series', () => {
    const merged = mergeBodyweight(bodyweightFromDocs(docs), [{ date: '2026-12-01', weight: 78.8, unit: 'kg' }], '2026-11-01');
    expect(merged).toEqual([
      { date: '2026-10-02', weight: 80, unit: 'kg' },
      { date: '2026-12-01', weight: 78.8, unit: 'kg' },
    ]);
  });
});
