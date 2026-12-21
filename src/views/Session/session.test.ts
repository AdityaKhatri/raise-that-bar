import { describe, expect, it } from 'vitest';
import type { Exercise, Session, SessionSet } from '../../types';
import { effectiveSessionDuration } from './sessionTime';
import { computeSessionMuscles } from './sessionMuscles';

const set = (over: Partial<SessionSet> = {}): SessionSet =>
  ({ completed: true, weight: null, reps: 10, time: null, distance: null, rpe: null, notes: '', ...over });

function session(blocks: { exerciseId: string; sets: SessionSet[]; skipped?: boolean }[], durationMs: number | null = null): Session {
  return {
    id: 's1', date: '2026-12-21', startedAt: 0, finishedAt: null, durationMs,
    workoutId: null, workoutName: 'Test', unplanned: false, notes: '', updatedAt: 0,
    groups: [{
      id: 'g1', name: 'Main', groupType: 'main',
      blocks: blocks.map((b, i) => ({ id: `b${i}`, exerciseId: b.exerciseId, exerciseName: b.exerciseId, skipped: b.skipped ?? false, skipReason: '', sets: b.sets })),
    }],
  } as Session;
}

const ex = (id: string, muscleGroup: string, secondaryMuscles: string[] = []): Exercise =>
  ({ id, name: id, muscleGroup, secondaryMuscles, equipment: 'barbell', category: 'muscle', videoUrl: null, defaultUnit: 'kg', source: 'library', archived: false, updatedAt: 0 } as Exercise);

describe('effectiveSessionDuration', () => {
  it('takes the clock time, or the timed sets when they add up to more', () => {
    expect(effectiveSessionDuration(session([{ exerciseId: 'a', sets: [set()] }], 600_000))).toBe(600_000);
    expect(effectiveSessionDuration(session([{ exerciseId: 'a', sets: [set({ time: 900 })] }], 600_000))).toBe(900_000);
  });

  it('skips skipped blocks and unfinished sets; nothing at all is null', () => {
    const s = session([
      { exerciseId: 'a', sets: [set({ time: 60 })], skipped: true },
      { exerciseId: 'b', sets: [set({ time: 60, completed: false })] },
    ]);
    expect(effectiveSessionDuration(s)).toBeNull();
  });
});

describe('computeSessionMuscles', () => {
  it('scores completed sets: full for the primary muscle, half for secondary ones', () => {
    const exercises = new Map([['bench', ex('bench', 'chest', ['shoulders'])]]);
    const muscles = computeSessionMuscles(session([{ exerciseId: 'bench', sets: [set(), set(), set({ completed: false })] }]), exercises);
    expect(muscles.map(m => [m.region, m.score])).toEqual([['chest', 2], ['shoulders', 1]]);
  });

  it('ignores skipped blocks and unknown exercises', () => {
    const muscles = computeSessionMuscles(session([
      { exerciseId: 'gone', sets: [set()] },
      { exerciseId: 'bench', sets: [set()], skipped: true },
    ]), new Map([['bench', ex('bench', 'chest')]]));
    expect(muscles).toEqual([]);
  });
});
