import { describe, expect, it } from 'vitest';
import {
  STORE_SPECS, decide, fromDoc, historyFromAfterPull, keyOf, maxSyncedAt, specFor, specForCollection, syncs, toDoc, tombstone,
  writeBlockReason,
} from './stores';

const spec = (store: string) => specFor(store)!;
const ALL = { workout: true, nutrition: true };

describe('store specs', () => {
  it('maps every synced store to a distinct collection', () => {
    const collections = STORE_SPECS.map(s => s.collection);
    expect(new Set(collections).size).toBe(collections.length);
    expect(specForCollection('foodLogs')?.store).toBe('nutritionLog');
    expect(specForCollection('bodyProfile')?.store).toBe('profile');
    expect(specFor('meta')).toBeUndefined();
  });

  it('every spec syncs its key and updatedAt', () => {
    for (const s of STORE_SPECS) {
      expect(s.fields).toContain(s.keyPath);
      expect(s.fields).toContain('updatedAt');
    }
  });

  it('uses the record key as the doc id', () => {
    expect(keyOf(spec('plan'), { date: '2026-12-10' })).toBe('2026-12-10');
    expect(keyOf(spec('profile'), { id: 'profile' })).toBe('profile');
  });

  it('syncs only custom exercises', () => {
    expect(syncs(spec('exercises'), { source: 'custom' })).toBe(true);
    expect(syncs(spec('exercises'), { source: 'library' })).toBe(false);
    expect(syncs(spec('sessions'), {})).toBe(true);
  });
});

describe('toDoc', () => {
  it('keeps only synced fields and drops undefined values', () => {
    const d = toDoc(spec('bodyweight'), { date: '2026-12-10', weight: 80, unit: 'kg', notes: undefined, extra: 1, updatedAt: 5 }, 'u1');
    expect(d).toEqual({ date: '2026-12-10', weight: 80, unit: 'kg', updatedAt: 5 });
  });

  it('drops undefined values nested in lists', () => {
    const d = toDoc(spec('plan'), { date: '2026-12-10', workouts: [{ workoutId: 'w', note: undefined }], updatedAt: 1 }, 'u1');
    expect(d.workouts).toEqual([{ workoutId: 'w' }]);
  });

  it('backfills nutrition logs saved before estimate tracking', () => {
    const d = toDoc(spec('nutritionLog'), { id: 'nl_1', date: '2026-12-10', kcal: 500, createdAt: '2026-12-10T08:00:00.000Z' }, 'u1');
    expect(d).toMatchObject({ category: 'misc', estimateState: 'user-updated', updatedAt: Date.parse('2026-12-10T08:00:00.000Z') });
  });

  it('marks own calorie goals as self-set and dates them from the id', () => {
    const d = toDoc(spec('calorieGoalLog'), { id: 'cg_1765400000000', date: '2026-12-10', targetCalories: 2400, note: '' }, 'u1');
    expect(d).toMatchObject({ setBy: 'u1', setByRole: 'self', updatedAt: 1765400000000 });
  });

  it('keeps a trainer-set target as the trainer\'s', () => {
    const d = toDoc(spec('calorieGoalLog'), { id: 'cg_1', date: '2026-12-10', targetCalories: 2000, setBy: 't1', setByRole: 'trainer', updatedAt: 9 }, 'u1');
    expect(d).toMatchObject({ setBy: 't1', setByRole: 'trainer', updatedAt: 9 });
  });
});

describe('fromDoc', () => {
  it('restores the key from the doc id', () => {
    expect(fromDoc(spec('plan'), '2026-12-10', { workouts: [], updatedAt: 1 })).toEqual({ date: '2026-12-10', workouts: [], updatedAt: 1 });
  });
  it('drops syncedAt (server bookkeeping, not part of the record)', () => {
    expect(fromDoc(spec('plan'), '2026-12-10', { workouts: [], updatedAt: 1, syncedAt: { seconds: 1 } }))
      .toEqual({ date: '2026-12-10', workouts: [], updatedAt: 1 });
  });
});

describe('decide (last write wins)', () => {
  const rec = (updatedAt: number) => ({ id: 'a', updatedAt });

  it('pulls a remote doc that is missing or older locally', () => {
    expect(decide(undefined, rec(5))).toBe('pull');
    expect(decide(rec(4), rec(5))).toBe('pull');
  });
  it('pushes a local record that is missing or older remotely', () => {
    expect(decide(rec(5), undefined)).toBe('push');
    expect(decide(rec(6), rec(5))).toBe('push');
  });
  it('does nothing on a tie or when both are missing', () => {
    expect(decide(rec(5), rec(5))).toBe('none');
    expect(decide(undefined, undefined)).toBe('none');
  });
  it('a newer or equal tombstone deletes the local record', () => {
    expect(decide(rec(5), tombstone(6))).toBe('delete-local');
    expect(decide(rec(5), tombstone(5))).toBe('delete-local');
  });
  it('a local edit made after the delete wins over the tombstone', () => {
    expect(decide(rec(7), tombstone(6))).toBe('push');
  });
  it('a tombstone for a record that is not here is ignored', () => {
    expect(decide(undefined, tombstone(6))).toBe('none');
  });

  it('an unconfirmed local delete is not undone by the echo of an older write', () => {
    expect(decide(undefined, rec(5), 6)).toBe('none');
    expect(decide(undefined, rec(5), 5)).toBe('none');
    // A newer write from another device still comes back.
    expect(decide(undefined, rec(7), 6)).toBe('pull');
    expect(decide(undefined, rec(5), undefined)).toBe('pull');
  });
  it('treats a missing updatedAt as 0', () => {
    expect(decide({ id: 'a' }, rec(1))).toBe('pull');
  });
});

describe('writeBlockReason', () => {
  it('allows writes to stores that do not sync', () => {
    expect(writeBlockReason(specFor('meta'), { canWrite: false, modules: ALL })).toBeNull();
  });
  it('blocks every synced store when read-only', () => {
    expect(writeBlockReason(spec('bodyweight'), { canWrite: false, modules: ALL })).toMatch(/read-only/);
  });
  it('blocks stores of a module that is off', () => {
    const access = { canWrite: true, modules: { workout: true, nutrition: false } };
    expect(writeBlockReason(spec('nutritionLog'), access)).toMatch(/nutrition/);
    expect(writeBlockReason(spec('sessions'), access)).toBeNull();
    expect(writeBlockReason(spec('bodyweight'), access)).toBeNull();
  });
  it('always blocks local writes to trainer-planned workouts', () => {
    expect(spec('assignedWorkouts').readOnly).toBe(true);
    expect(writeBlockReason(spec('assignedWorkouts'), { canWrite: true, modules: ALL })).toMatch(/trainer/);
    expect(STORE_SPECS.filter(s => s.readOnly).map(s => s.store)).toEqual(['assignedWorkouts', 'sessionComments', 'nutritionComments', 'stats']);
  });
  it('always blocks local writes to trainer comments, with their own message', () => {
    expect(writeBlockReason(spec('sessionComments'), { canWrite: true, modules: ALL })).toMatch(/comments/);
  });
  it('blocks calorie targets once the trainer sets them', () => {
    const own = { canWrite: true, modules: ALL, targetsSetBy: 'self' as const };
    const trainer = { ...own, targetsSetBy: 'trainer' as const };
    expect(writeBlockReason(spec('calorieGoalLog'), own)).toBeNull();
    expect(writeBlockReason(spec('calorieGoalLog'), trainer)).toMatch(/trainer sets/);
    expect(writeBlockReason(spec('nutritionLog'), trainer)).toBeNull();
  });
});

describe('change-only sync helpers', () => {
  const ts = (ms: number) => ({ toMillis: () => ms });

  it('maxSyncedAt: newest server time, ignoring docs not yet stamped', () => {
    expect(maxSyncedAt([])).toBe(0);
    expect(maxSyncedAt([{ syncedAt: ts(5) }, { syncedAt: null }, {}, { syncedAt: ts(9) }, { syncedAt: ts(7) }])).toBe(9);
  });

  it('dated stores pull a window first; small ones are pulled whole', () => {
    const windowed = STORE_SPECS.filter(s => s.window).map(s => s.store).sort();
    expect(windowed).toEqual(['assignedWorkouts', 'bodyweight', 'nutritionComments', 'nutritionLog', 'plan', 'sessions', 'waterLog']);
    for (const s of STORE_SPECS.filter(x => x.window)) expect(s.fields).toContain('date');
  });

  it('historyFromAfterPull: the cutoff for a day window', () => {
    expect(historyFromAfterPull(spec('sessions'), '2026-11-06', ['2026-12-01'])).toBe('2026-11-06');
    expect(historyFromAfterPull(spec('sessions'), '2026-11-06', [])).toBe('2026-11-06');
  });

  it('historyFromAfterPull: for "newest N", the oldest of them, or everything when fewer came back', () => {
    const bw = spec('bodyweight');
    const n = bw.window!.latest!;
    const full = Array.from({ length: n }, (_, i) => `2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`);
    expect(historyFromAfterPull(bw, '2026-11-06', full)).toBe('2026-01-01');
    expect(historyFromAfterPull(bw, '2026-11-06', full.slice(1))).toBe('');
  });
});
