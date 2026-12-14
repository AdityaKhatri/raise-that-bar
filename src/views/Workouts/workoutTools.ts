// Pure helpers for the Workouts tab: tags, empty (accidental) workouts and
// duplicating a workout into several. No IndexedDB here; unit-tested.

import type { Workout } from '../../types';

/** Mirrors firestore.rules (workouts: tags ≤ 10, each 1..40 chars). */
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 40;
export const MAX_COPIES = 12;

/** "  Push,  Day " → "push day": lower case, single spaces, no commas, at most 40 chars. */
export function normalizeTag(raw: string): string {
  return raw.replace(/,/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, MAX_TAG_LENGTH).trim();
}

/** The workout's tags plus the new ones (normalized, no duplicates, at most MAX_TAGS). */
export function addTags(tags: string[] | undefined, add: string[]): string[] {
  const out = [...(tags ?? [])];
  for (const raw of add) {
    const t = normalizeTag(raw);
    if (t && !out.includes(t) && out.length < MAX_TAGS) out.push(t);
  }
  return out;
}

export function removeTags(tags: string[] | undefined, remove: string[]): string[] {
  const drop = new Set(remove.map(normalizeTag));
  return (tags ?? []).filter(t => !drop.has(t));
}

/** Every tag in use with how many workouts carry it: most used first, then by name. */
export function tagCounts(workouts: Workout[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const w of workouts) for (const t of w.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function blockCount(w: Pick<Workout, 'groups'>): number {
  return w.groups.reduce((n, g) => n + g.blocks.length, 0);
}

/** No exercises at all: most likely made by accident. */
export function isEmptyWorkout(w: Pick<Workout, 'groups'>): boolean {
  return blockCount(w) === 0;
}

/**
 * Names for `count` copies from a pattern: {name} is the workout's name, {n}
 * the copy's number counting from `start`. Without {n}, the number goes at the end.
 */
export function duplicateNames(name: string, pattern: string, count: number, start: number): string[] {
  const p = pattern.trim() || name;
  return Array.from({ length: count }, (_, i) => {
    const n = String(start + i);
    const named = p.replace(/\{name\}/g, name);
    return (named.includes('{n}') ? named.replace(/\{n\}/g, n) : `${named} ${n}`).slice(0, 200);
  });
}

/** Copies of `source` with the given names: new ids, same content and tags, not archived. */
export function duplicates(source: Workout, names: string[], newId: () => string, now: number): Workout[] {
  return names.map(name => ({
    ...structuredClone(source),
    id: newId(),
    name,
    archived: false,
    updatedAt: now,
  }));
}

/** A new workout with one empty Main group. Not saved until the user saves it. */
export function blankWorkout(newId: (prefix: string) => string, now: number): Workout {
  return {
    id: newId('w'),
    name: 'New Workout',
    notes: '',
    groups: [{ id: newId('g'), name: 'Main', groupType: 'main', blocks: [] }],
    archived: false,
    updatedAt: now,
  };
}
