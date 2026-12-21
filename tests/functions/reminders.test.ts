import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initializeApp as initAdmin, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import type { App as AdminApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { zonedTimeToUtc } from '../../functions/src/shared/push';

// Runs under `firebase emulators:exec`. Water and food reminders and comment
// pushes (docs/spec/notifications.md §4–§6) against emulator data. The
// reminder code is imported from functions/lib and run here (the emulators
// don't fire schedules); FUNCTIONS_EMULATOR makes it log sends, not call FCM.

const PROJECT = 'demo-raise-that-bar';
const KTM = 'Asia/Kathmandu';
const DATE = '2026-12-21';
const at = (time: string) => zonedTimeToUtc(DATE, time, KTM);
const DAY = 24 * 60 * 60 * 1000;

/** What the test uses from functions/lib/push/reminders.js (compiled JS, no type declarations). */
interface Reminders {
  reminderFor(uid: string, target: unknown, slot: { id: string; time: string; category: string; date: string }, now: number):
    Promise<{ title: string; body: string } | null>;
  runReminders(now: number): Promise<number>;
}
let reminders: Reminders;
let admin: AdminApp;
let db: Firestore;
let seq = 0;

beforeAll(async () => {
  process.env.FUNCTIONS_EMULATOR = 'true';
  process.env.GCLOUD_PROJECT = PROJECT;
  // @ts-expect-error compiled by `npm --prefix functions run build`, without .d.ts files
  reminders = (await import('../../functions/lib/push/reminders.js')) as Reminders;
  admin = initAdmin({ projectId: PROJECT }, 'reminders-test');
  db = getFirestore(admin);
});

afterAll(async () => {
  await deleteAdminApp(admin);
});

interface Seed {
  expiresAt?: number;
  waterGoalMl?: number;
  diet?: string;
  proteinG?: number;
  meals?: { protein?: number; createdAt?: string; estimateState?: string; name?: string }[];
  water?: number[];
  bottle?: { ml: number; kind: string };
  topMeals?: Record<string, { name: string; protein: number }>;
  push?: Record<string, unknown>;
}

async function seedUser(s: Seed = {}): Promise<string> {
  const uid = `rem${Date.now()}_${seq++}`;
  const user = db.collection('users').doc(uid);
  await user.set({
    email: `${uid}@example.com`, displayName: 'Asha', role: 'personal', status: 'active',
    expiresAt: Timestamp.fromMillis(s.expiresAt ?? at('12:00') + 30 * DAY),
    modules: { workout: true, nutrition: true }, source: 'self-signup', createdAt: Timestamp.now(),
  });
  await user.collection('bodyProfile').doc('profile').set({
    id: 'profile', updatedAt: 1, ...(s.waterGoalMl ? { waterGoalMl: s.waterGoalMl } : {}), ...(s.diet ? { diet: s.diet } : {}),
  });
  if (s.proteinG) {
    await user.collection('targets').doc('cg_1').set({
      id: 'cg_1', date: '2026-12-01', targetCalories: 2200, calculatedMaintenance: 2400, weightAtTime: 70, note: '',
      proteinG: s.proteinG, setByRole: 'self', updatedAt: 1,
    });
  }
  for (const [i, m] of (s.meals ?? []).entries()) {
    await user.collection('foodLogs').doc(`nl_${i}`).set({
      id: `nl_${i}`, date: DATE, name: m.name ?? 'Dal bhat', category: 'misc', kcal: 500, protein: m.protein ?? 15, notes: '',
      estimateState: m.estimateState ?? 'ai-triggered', createdAt: m.createdAt ?? new Date(at('09:30')).toISOString(), updatedAt: 1,
    });
  }
  for (const [i, ml] of (s.water ?? []).entries()) {
    await user.collection('waterLogs').doc(`wl_${i}`).set({ id: `wl_${i}`, date: DATE, ml, bottleId: null, time: '09:00', createdAt: '', updatedAt: 1 });
  }
  if (s.bottle) {
    await user.collection('bottles').doc('bt_1').set({ id: 'bt_1', name: '', ...s.bottle, color: 'ocean', order: 0, archived: false, updatedAt: 1 });
  }
  if (s.topMeals) {
    const days = Object.fromEntries(Object.entries(s.topMeals).map(([d, top]) => [d, { kcal: 1, protein: top.protein, meals: 1, pending: 0, top }]));
    await user.collection('stats').doc('nutrition_2026').set({ id: 'nutrition_2026', year: 2026, days, updatedAt: 1 });
  }
  await db.collection('pushTargets').doc(uid).set({
    tokens: { h1: { token: 'tok-' + 'x'.repeat(30), platform: 'android', addedAt: 1, lastSeenAt: 1 } },
    timeZone: KTM, enabled: true, water: true, food: true, comments: true, sent: {}, nextDueAt: null, updatedAt: 1,
    ...s.push,
  });
  return uid;
}

async function remind(uid: string, id: 'food1' | 'water1' | 'water2' | 'food2', time: string) {
  const t = (await db.collection('pushTargets').doc(uid).get()).data();
  const category = id.startsWith('food') ? 'food' : 'water';
  return reminders.reminderFor(uid, t, { id, time, category, date: DATE }, at(time));
}

describe('water reminders', () => {
  it('14:00 nudges only when nothing is logged', async () => {
    expect(await remind(await seedUser({ waterGoalMl: 2500 }), 'water1', '14:00')).toMatchObject({ title: expect.any(String) });
    expect(await remind(await seedUser({ waterGoalMl: 2500, water: [300] }), 'water1', '14:00')).toBeNull();
  });

  it('18:00 nudges under half the goal, with the first bottle', async () => {
    const behind = await remind(await seedUser({ waterGoalMl: 2500, water: [500, 400], bottle: { ml: 1000, kind: 'bottle' } }), 'water2', '18:00');
    expect(behind!.body).toContain('1 L bottle');
    expect(await remind(await seedUser({ waterGoalMl: 2500, water: [1300] }), 'water2', '18:00')).toBeNull();
    expect(await remind(await seedUser({ water: [100] }), 'water2', '18:00')).toBeNull();
  });
});

describe('food reminders', () => {
  it('12:00 nudges only with no meal today', async () => {
    expect(await remind(await seedUser(), 'food1', '12:00')).not.toBeNull();
    expect(await remind(await seedUser({ meals: [{}] }), 'food1', '12:00')).toBeNull();
  });

  it('19:30 gives protein ideas within the diet when short', async () => {
    const uid = await seedUser({ proteinG: 90, diet: 'veg', meals: [{ protein: 20 }, { protein: 20, createdAt: new Date(at('16:00')).toISOString() }] });
    const c = await remind(uid, 'food2', '19:30');
    expect(`${c!.title} ${c!.body}`).toMatch(/protein/);
    expect(c!.body).not.toMatch(/egg|chicken|fish|mutton|sukuti/);
  });

  it('19:30 prefers a meal the user often has', async () => {
    const uid = await seedUser({
      proteinG: 90, meals: [{ protein: 50, createdAt: new Date(at('16:00')).toISOString() }],
      topMeals: { '2026-12-10': { name: 'Eggs and curd', protein: 21 }, '2026-12-15': { name: 'Eggs and curd', protein: 21 } },
    });
    expect((await remind(uid, 'food2', '19:30'))!.body).toBe('Your usual eggs and curd (~21 g protein) would get you over halfway.');
  });

  it('19:30 asks for estimates, then for the afternoon, then says nothing', async () => {
    expect((await remind(await seedUser({ proteinG: 90, meals: [{ estimateState: 'pending', protein: 0 }] }), 'food2', '19:30'))!.title)
      .toBe('1 meal waiting for an estimate');
    expect(await remind(await seedUser({ meals: [{}] }), 'food2', '19:30')).not.toBeNull();
    expect(await remind(await seedUser({ meals: [{ createdAt: new Date(at('17:00')).toISOString() }] }), 'food2', '19:30')).toBeNull();
  });

  it('nothing for users who can no longer log', async () => {
    const uid = await seedUser({ expiresAt: at('12:00') - 30 * DAY });
    expect(await remind(uid, 'food1', '12:00')).toBeNull();
  });
});

describe('runReminders', () => {
  it('marks the slot sent and moves to the next one', async () => {
    const uid = await seedUser({ push: { nextDueAt: at('12:00') } });
    await reminders.runReminders(at('12:05'));
    const t = (await db.collection('pushTargets').doc(uid).get()).data()!;
    expect(t.sent).toEqual({ food1: DATE });
    expect(t.nextDueAt).toBe(at('14:00'));
  });

  it('with All notifications off it sends nothing and stops', async () => {
    const uid = await seedUser({ push: { nextDueAt: at('12:00'), enabled: false } });
    await reminders.runReminders(at('12:05'));
    const t = (await db.collection('pushTargets').doc(uid).get()).data()!;
    expect(t.sent).toEqual({});
    expect(t.nextDueAt).toBeNull();
  });
});

describe('comment pushes (trigger)', () => {
  async function burstAfter(uid: string, write: () => Promise<unknown>, count: number) {
    await write();
    for (let i = 0; i < 40; i++) {
      const b = (await db.collection('pushTargets').doc(uid).get()).get('commentBurst');
      if (b?.count === count) return b;
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error('the comment trigger did not run');
  }

  it('counts comments that come close together', async () => {
    const uid = await seedUser();
    const comments = db.collection('users').doc(uid).collection('nutritionComments');
    const comment = (id: string, authorName: string) => comments.doc(id).set({
      id, date: DATE, text: 'Good protein today.', authorId: 'coach1', authorName, createdAt: Date.now(), updatedAt: Date.now(),
    });
    expect(await burstAfter(uid, () => comment('nc_1', 'Subina'), 1)).toMatchObject({ count: 1, authorName: 'Subina' });
    expect(await burstAfter(uid, () => comment('nc_2', 'Ravi'), 2)).toMatchObject({ count: 2, authorName: '' });
  });

  it('skips users with comments switched off', async () => {
    const uid = await seedUser({ push: { comments: false } });
    await db.collection('users').doc(uid).collection('sessionComments').doc('sc_1').set({
      id: 'sc_1', sessionId: 's1', text: 'Nice', authorId: 'coach1', authorName: 'Subina', createdAt: 1, updatedAt: 1,
    });
    await new Promise(r => setTimeout(r, 2000));
    expect((await db.collection('pushTargets').doc(uid).get()).get('commentBurst')).toBeUndefined();
  });
});
