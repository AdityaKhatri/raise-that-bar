import { describe, expect, it } from 'vitest';
import { templateToSessionGroups } from './sessionFromTemplate';
import type { Exercise } from '../types';

const block = (over: Record<string, unknown> = {}) => ({
  id: 'b1', exerciseId: 'ex_bench_press', targetSets: 2, targetReps: '6-8', targetWeight: 80,
  targetTime: null, targetDistance: null, restSec: 90, notes: '', ...over,
});
const group = (blocks: ReturnType<typeof block>[]) => [{ id: 'g1', name: 'Main', groupType: 'main' as const, blocks }];

describe('templateToSessionGroups', () => {
  it('creates targetSets empty sets pre-filled with the targets', () => {
    const [g] = templateToSessionGroups(group([block()]), new Map());
    expect(g.blocks[0].sets).toHaveLength(2);
    expect(g.blocks[0].sets[0]).toMatchObject({ completed: false, weight: 80, reps: 6, time: null });
  });

  it('names come from the library, then the block, then the id', () => {
    const lib = new Map([['ex_bench_press', { id: 'ex_bench_press', name: 'Bench Press' } as Exercise]]);
    const groups = group([
      block(),
      block({ id: 'b2', exerciseId: 'ex_custom_x', exerciseName: 'Landmine Press' }),
      block({ id: 'b3', exerciseId: 'ex_custom_y' }),
    ]);
    const names = templateToSessionGroups(groups, lib)[0].blocks.map(b => b.exerciseName);
    expect(names).toEqual(['Bench Press', 'Landmine Press', 'ex_custom_y']);
  });

  it('defaults to 3 sets when the template has no target', () => {
    expect(templateToSessionGroups(group([block({ targetSets: null })]), new Map())[0].blocks[0].sets).toHaveLength(3);
  });
});
