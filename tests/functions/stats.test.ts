import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initializeApp as initAdmin, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import type { App as AdminApp } from 'firebase-admin/app';
import { FieldValue, getFirestore as getAdminDb } from 'firebase-admin/firestore';

// Per-user stats kept by Firestore triggers (functions/src/stats.ts), against the emulators.

const PROJECT = 'demo-raise-that-bar';
let admin: AdminApp;
let seq = 0;
const adb = () => getAdminDb(admin);
const newUid = () => `stats_${Date.now()}_${seq++}`;
const stamp = () => FieldValue.serverTimestamp();

const set = (o: Partial<{ weight: number | null; reps: number | null; time: number | null; completed: boolean }>) => ({
  completed: true, weight: null, reps: null, time: null, distance: null, rpe: null, notes: '', ...o,
});
const session = (id: string, date: string, extra: Record<string, unknown> = {}) => ({
  id, date, startedAt: 1000, finishedAt: 2000, durationMs: 1000, workoutId: 'w1', workoutName: 'Upper A',
  unplanned: false, notes: '', estimatedKcal: 300, updatedAt: Date.now(), syncedAt: stamp(),
  groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: [
    { id: 'b1', exerciseId: 'ex_bench_press', exerciseName: 'Bench Press', skipped: false, skipReason: '',
      sets: [set({ weight: 80, reps: 5 }), set({ weight: 85, reps: 3 }), set({ weight: 90, reps: 1, completed: false })] },
  ] }],
  ...extra,
});

/** Polls until `check` passes on the doc's data (triggers run asynchronously). */
async function eventually(path: string, check: (d: FirebaseFirestore.DocumentData | undefined) => boolean, ms = 15000) {
  const end = Date.now() + ms;
  let last: FirebaseFirestore.DocumentData | undefined;
  while (Date.now() < end) {
    last = (await adb().doc(path).get()).data();
    if (check(last)) return last;
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`timed out waiting on ${path}: ${JSON.stringify(last)}`);
}

beforeAll(() => {
  admin = initAdmin({ projectId: PROJECT }, 'stats-test');
});

afterAll(async () => {
  await deleteAdminApp(admin);
});

describe('training stats', () => {
  it('a finished session gets a summary in its month doc, stamped for sync', async () => {
    const uid = newUid();
    await adb().doc(`users/${uid}/sessions/s1`).set(session('s1', '2026-11-03'));
    const d = await eventually(`users/${uid}/stats/training_2026-11`, x => !!x?.sessions?.s1);
    expect(d!.id).toBe('training_2026-11');
    expect(d!.month).toBe('2026-11');
    expect(typeof d!.syncedAt?.toMillis).toBe('function');
    expect(d!.sessions.s1).toMatchObject({
      date: '2026-11-03', workoutId: 'w1', kcal: 300, durationMs: 1000, volume: 80 * 5 + 85 * 3,
      exercises: [{ id: 'ex_bench_press', name: 'Bench Press', sets: 2, top: 85, volume: 655, last: { weight: 85, reps: 3, time: null } }],
    });
    expect(d!.sessions.s1.exercises[0].best.weight).toBe(85);
  });

  it('an unfinished session has none; finishing it adds it', async () => {
    const uid = newUid();
    await adb().doc(`users/${uid}/sessions/s2`).set(session('s2', '2026-11-04', { finishedAt: null }));
    await new Promise(r => setTimeout(r, 1500));
    expect((await adb().doc(`users/${uid}/stats/training_2026-11`).get()).exists).toBe(false);
    await adb().doc(`users/${uid}/sessions/s2`).set(session('s2', '2026-11-04'));
    await eventually(`users/${uid}/stats/training_2026-11`, x => !!x?.sessions?.s2);
  });

  it('moving a session to another month moves its summary; a tombstone removes it', async () => {
    const uid = newUid();
    await adb().doc(`users/${uid}/sessions/s3`).set(session('s3', '2026-10-31'));
    await eventually(`users/${uid}/stats/training_2026-10`, x => !!x?.sessions?.s3);
    await adb().doc(`users/${uid}/sessions/s3`).set(session('s3', '2026-11-01'));
    await eventually(`users/${uid}/stats/training_2026-11`, x => !!x?.sessions?.s3);
    await eventually(`users/${uid}/stats/training_2026-10`, x => !x?.sessions?.s3);
    const before = (await adb().doc(`users/${uid}/stats/training_2026-11`).get()).get('updatedAt') as number;
    await adb().doc(`users/${uid}/sessions/s3`).set({ deleted: true, updatedAt: Date.now(), syncedAt: stamp() });
    const after = await eventually(`users/${uid}/stats/training_2026-11`, x => !!x && !x.sessions?.s3);
    expect(after!.updatedAt).toBeGreaterThan(before);
  });
});

describe('nutrition stats', () => {
  it('each day holds the totals of its live logs, pending meals counted', async () => {
    const uid = newUid();
    const log = (id: string, extra: Record<string, unknown>) => adb().doc(`users/${uid}/foodLogs/${id}`).set({
      id, date: '2026-11-05', name: 'Meal', category: 'lunch', kcal: 0, notes: '', estimateState: 'user-updated',
      createdAt: new Date().toISOString(), updatedAt: Date.now(), syncedAt: stamp(), ...extra,
    });
    await log('n1', { kcal: 600, protein: 30, carbs: 70, fat: 18, fiber: 9 });
    await log('n2', { kcal: 0, estimateState: 'pending' });
    const d = await eventually(`users/${uid}/stats/nutrition_2026`, x => x?.days?.['2026-11-05']?.meals === 2);
    expect(d!.year).toBe(2026);
    // Fat and fiber are summed like protein and carbs; a log without them adds 0.
    // `top`: the day's highest-protein estimated meal, for protein ideas (docs/spec/notifications.md §8).
    expect(d!.days['2026-11-05']).toEqual({
      kcal: 600, protein: 30, carbs: 70, fat: 18, fiber: 9, meals: 2, pending: 1, top: { name: 'Meal', protein: 30 },
    });

    await log('n2', { kcal: 400, protein: 20, carbs: 10, fat: 12.5, fiber: 4, estimateState: 'ai-triggered' });
    const both = await eventually(`users/${uid}/stats/nutrition_2026`, x => x?.days?.['2026-11-05']?.kcal === 1000 && x.days['2026-11-05'].pending === 0);
    expect(both!.days['2026-11-05']).toEqual({
      kcal: 1000, protein: 50, carbs: 80, fat: 30.5, fiber: 13, meals: 2, pending: 0, top: { name: 'Meal', protein: 30 },
    });

    // Moving a log to another day updates both days; deleting the last one removes the day.
    await log('n2', { date: '2026-11-06', kcal: 400, protein: 20, carbs: 10, estimateState: 'ai-triggered' });
    await eventually(`users/${uid}/stats/nutrition_2026`, x => x?.days?.['2026-11-05']?.meals === 1 && x.days['2026-11-06']?.meals === 1);
    await adb().doc(`users/${uid}/foodLogs/n2`).set({ deleted: true, updatedAt: Date.now(), syncedAt: stamp() });
    await eventually(`users/${uid}/stats/nutrition_2026`, x => !!x && !x.days['2026-11-06'] && x.days['2026-11-05']?.meals === 1);
  });
});

describe('bodyweight stats', () => {
  it('keeps one entry per date; a tombstone removes it', async () => {
    const uid = newUid();
    const bw = (date: string, weight: number) => adb().doc(`users/${uid}/bodyweight/${date}`).set({
      date, weight, unit: 'kg', notes: '', updatedAt: Date.now(), syncedAt: stamp(),
    });
    await bw('2026-11-01', 81.2);
    await bw('2026-11-02', 80.9);
    const d = await eventually(`users/${uid}/stats/bodyweight`, x => Object.keys(x?.entries ?? {}).length === 2);
    expect(d!.entries['2026-11-01']).toEqual({ weight: 81.2, unit: 'kg' });
    await adb().doc(`users/${uid}/bodyweight/2026-11-01`).set({ deleted: true, updatedAt: Date.now(), syncedAt: stamp() });
    await eventually(`users/${uid}/stats/bodyweight`, x => !!x && !x.entries['2026-11-01'] && !!x.entries['2026-11-02']);
  });
});
