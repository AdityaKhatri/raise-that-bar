import { describe, expect, it } from 'vitest';
import {
  MAX_TAGS, addTags, blockCount, duplicateNames, duplicates, isEmptyWorkout, normalizeTag, removeTags, tagCounts,
} from './workoutTools';
import type { Workout } from '../../types';

const w = (id: string, o: Partial<Workout> = {}): Workout => ({
  id, name: id, notes: '', archived: false, updatedAt: 1,
  groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: [] }], ...o,
});
const block = (id: string) => ({
  id, exerciseId: `ex_${id}`, targetSets: 3, targetReps: '10', targetWeight: null, targetTime: null, targetDistance: null, restSec: 90, notes: '',
});

describe('tags', () => {
  it('normalizes: trimmed, lower case, single spaces, at most 40 chars, no commas', () => {
    expect(normalizeTag('  Push   Day ')).toBe('push day');
    expect(normalizeTag('Week, 1')).toBe('week 1');
    expect(normalizeTag('x'.repeat(50))).toHaveLength(40);
    expect(normalizeTag('   ')).toBe('');
  });
  it('adds without duplicates, up to the limit; removes', () => {
    expect(addTags(['push'], ['Push', 'legs', ''])).toEqual(['push', 'legs']);
    const full = Array.from({ length: MAX_TAGS }, (_, i) => `t${i}`);
    expect(addTags(full, ['extra'])).toEqual(full);
    expect(removeTags(['push', 'legs'], ['PUSH'])).toEqual(['legs']);
    expect(addTags(undefined, ['a'])).toEqual(['a']);
  });
  it('counts tags across workouts, most used first, then by name', () => {
    expect(tagCounts([w('a', { tags: ['push', 'week 1'] }), w('b', { tags: ['push'] }), w('c', { tags: ['legs'] })]))
      .toEqual([['push', 2], ['legs', 1], ['week 1', 1]]);
  });
});

describe('empty workouts', () => {
  it('a workout without exercises is empty', () => {
    expect(isEmptyWorkout(w('a'))).toBe(true);
    expect(isEmptyWorkout(w('a', { groups: [] }))).toBe(true);
    expect(blockCount(w('b', { groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: [block('b1'), block('b2')] }] }))).toBe(2);
    expect(isEmptyWorkout(w('b', { groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: [block('b1')] }] }))).toBe(false);
  });
});

describe('duplicate with variations', () => {
  it('names copies from a pattern with {name} and {n}', () => {
    expect(duplicateNames('Upper A', '{name} · Week {n}', 3, 2)).toEqual(['Upper A · Week 2', 'Upper A · Week 3', 'Upper A · Week 4']);
    expect(duplicateNames('Upper A', 'Copy', 2, 1)).toEqual(['Copy 1', 'Copy 2']); // no {n}: numbered at the end
    expect(duplicateNames('Upper A', '', 1, 1)).toEqual(['Upper A 1']);
  });
  it('copies groups, blocks and tags under new ids, never archived', () => {
    const src = w('src', {
      name: 'Upper A', notes: 'Heavy', archived: true, tags: ['upper'],
      groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: [block('b1')] }],
    });
    let n = 0;
    const out = duplicates(src, ['Upper A · Week 2', 'Upper A · Week 3'], () => `w_new${++n}`, 99);
    expect(out.map(x => [x.id, x.name, x.archived, x.updatedAt])).toEqual([
      ['w_new1', 'Upper A · Week 2', false, 99],
      ['w_new2', 'Upper A · Week 3', false, 99],
    ]);
    expect(out[0]).toMatchObject({ notes: 'Heavy', tags: ['upper'], groups: src.groups });
    out[0].groups[0].blocks[0].targetSets = 5;
    expect(src.groups[0].blocks[0].targetSets).toBe(3); // deep copies
  });
});
