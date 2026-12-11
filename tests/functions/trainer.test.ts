import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initializeApp as initAdmin, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import type { App as AdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminDb, Timestamp } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';

// Trainer client management (spec §3, Phase 7a), against the emulators.

const PROJECT = 'demo-raise-that-bar';
const HOST = '127.0.0.1';
const DAY = 24 * 60 * 60 * 1000;
const both = { workout: true, nutrition: true };

let admin: AdminApp;
const apps: FirebaseApp[] = [];
let seq = 0;

const adb = () => getAdminDb(admin);
const inFuture = (days: number) => Date.now() + days * DAY;

async function user(profile: Record<string, unknown> | null = null) {
  const email = `t${Date.now()}_${seq++}@example.com`;
  const password = 'password123';
  const u = await getAdminAuth(admin).createUser({ email, password, emailVerified: true, displayName: `User ${seq}` });
  if (profile) {
    await adb().collection('users').doc(u.uid).set({
      email, displayName: `User ${seq}`, source: 'invite', createdAt: Timestamp.now(), ...profile,
    });
  }
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, `trn${seq++}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${HOST}:9099`, { disableWarnings: true });
  const functions = getFunctions(app, 'europe-west1');
  connectFunctionsEmulator(functions, HOST, 5001);
  await signInWithEmailAndPassword(auth, email, password);
  const call = (name: string, data: unknown = {}) => httpsCallable(functions, name)(data).then(r => r.data);
  return { uid: u.uid, email, call };
}

const trainerProfile = (extra: Record<string, unknown> = {}) => ({
  role: 'trainer', status: 'active', expiresAt: Timestamp.fromMillis(inFuture(60)), modules: both,
  planModules: { workout: true, nutrition: false }, seatLimit: 3, ...extra,
});

/** A trainee of `trainerUid`, with the copies acceptInvite would have set. */
const traineeOf = (trainerUid: string, extra: Record<string, unknown> = {}) => ({
  role: 'trainee', status: 'active', expiresAt: Timestamp.fromMillis(inFuture(20)),
  modules: { workout: true, nutrition: false }, trainerId: trainerUid, trainerName: 'Coach',
  trainerStatus: 'active', trainerExpiresAt: Timestamp.fromMillis(inFuture(60)),
  trainerPlanModules: { workout: true, nutrition: false }, targetsSetBy: 'self', ...extra,
});

async function expectCode(p: Promise<unknown>, code: string, message?: RegExp) {
  const err = await p.then(() => null, (e: { code?: string; message?: string }) => e);
  expect(err?.code).toBe(`functions/${code}`);
  if (message) expect(err?.message).toMatch(message);
}

const profileOf = (uid: string) => adb().collection('users').doc(uid).get().then(s => s.data());

beforeAll(() => {
  admin = initAdmin({ projectId: PROJECT }, 'trainer-test');
});

afterAll(async () => {
  await Promise.all(apps.map(a => deleteApp(a)));
  await deleteAdminApp(admin);
});

describe('trainerUpdateTrainee', () => {
  it('changes a client\'s access end date and modules', async () => {
    const t = await user(trainerProfile());
    const c = await user(traineeOf(t.uid));
    const until = inFuture(40);
    await t.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: until, modules: { workout: true, nutrition: false } });
    const p = await profileOf(c.uid);
    expect(p?.expiresAt.toMillis()).toBe(until);
    expect(p?.modules).toEqual({ workout: true, nutrition: false });
    expect(p?.trainerId).toBe(t.uid);
  });

  it('keeps modules within the plan, at least one on, and access within the trainer\'s', async () => {
    const t = await user(trainerProfile());
    const c = await user(traineeOf(t.uid));
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, modules: both }), 'invalid-argument', /plan/);
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, modules: { workout: false, nutrition: false } }),
      'invalid-argument', /at least one/);
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: inFuture(90) }), 'invalid-argument', /past your own/);
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid }), 'invalid-argument', /Nothing/);
  });

  it('only changes the trainer\'s own clients', async () => {
    const t = await user(trainerProfile());
    const other = await user(trainerProfile());
    const c = await user(traineeOf(other.uid));
    const stranger = await user({ role: 'personal', status: 'active', expiresAt: Timestamp.fromMillis(inFuture(5)), modules: both });
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: inFuture(10) }), 'not-found');
    await expectCode(t.call('trainerUpdateTrainee', { uid: stranger.uid, expiresAt: inFuture(10) }), 'not-found');
    expect((await profileOf(c.uid))?.expiresAt.toMillis()).not.toBe(inFuture(10));
  });

  it('an expired trainer cannot change clients; clients cannot change themselves', async () => {
    const t = await user(trainerProfile({ expiresAt: Timestamp.fromMillis(Date.now() - DAY) }));
    const c = await user(traineeOf(t.uid));
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: inFuture(10) }), 'permission-denied');
    await expectCode(c.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: inFuture(10) }), 'permission-denied');
  });
});

describe('trainerRemoveTrainee', () => {
  it('turns the client into a pending personal user and clears the trainer link', async () => {
    const t = await user(trainerProfile());
    const c = await user(traineeOf(t.uid));
    await t.call('trainerRemoveTrainee', { uid: c.uid });
    const p = await profileOf(c.uid);
    expect(p?.role).toBe('personal');
    expect(p?.status).toBe('pending');
    for (const f of ['trainerId', 'trainerName', 'trainerStatus', 'trainerExpiresAt', 'trainerPlanModules', 'targetsSetBy']) {
      expect(p).not.toHaveProperty(f);
    }
  });

  it('only removes the trainer\'s own clients', async () => {
    const t = await user(trainerProfile());
    const other = await user(trainerProfile());
    const c = await user(traineeOf(other.uid));
    await expectCode(t.call('trainerRemoveTrainee', { uid: c.uid }), 'not-found');
    expect((await profileOf(c.uid))?.trainerId).toBe(other.uid);
    await expectCode(c.call('trainerRemoveTrainee', { uid: c.uid }), 'permission-denied');
  });

  it('a trainer whose subscription ended can still let a client go', async () => {
    const t = await user(trainerProfile({ expiresAt: Timestamp.fromMillis(Date.now() - DAY) }));
    const c = await user(traineeOf(t.uid));
    await t.call('trainerRemoveTrainee', { uid: c.uid });
    expect((await profileOf(c.uid))?.role).toBe('personal');
  });
});

describe('trainerSetTargets', () => {
  const nutritionTrainer = (extra: Record<string, unknown> = {}) => trainerProfile({ planModules: both, ...extra });
  const nutritionClient = (trainerUid: string) => traineeOf(trainerUid, { modules: both, trainerPlanModules: both });
  const doc = (path: string) => adb().doc(path).get().then(s => s.data());

  it('adds a trainer target and takes the client\'s targets over', async () => {
    const t = await user(nutritionTrainer());
    const c = await user(nutritionClient(t.uid));
    await adb().doc(`users/${c.uid}/bodyweight/2026-12-01`).set({ date: '2026-12-01', weight: 70, unit: 'kg', notes: '', updatedAt: 1 });
    await adb().doc(`users/${c.uid}/targets/cg_1700000000000`).set({
      id: 'cg_1700000000000', date: '2026-11-01', targetCalories: 2000, calculatedMaintenance: 2400,
      weightAtTime: 72, note: '', setBy: c.uid, setByRole: 'self', updatedAt: 1,
    });
    const r = await t.call('trainerSetTargets', { uid: c.uid, date: '2026-12-10', targetCalories: 1800, note: 'Cut' }) as { id: string };
    expect(r.id).toMatch(/^cg_\d{12,}$/);
    expect(await doc(`users/${c.uid}/targets/${r.id}`)).toMatchObject({
      id: r.id, date: '2026-12-10', targetCalories: 1800, calculatedMaintenance: 2400, weightAtTime: 70,
      note: 'Cut', setBy: t.uid, setByRole: 'trainer',
    });
    // Stamped with the commit time, so the client's change-only sync picks it up.
    const written = await doc(`users/${c.uid}/targets/${r.id}`);
    expect(typeof written?.syncedAt?.toMillis).toBe('function');
    expect((await profileOf(c.uid))?.targetsSetBy).toBe('trainer');
  });

  it('without history, maintenance is the target and the weight 0', async () => {
    const t = await user(nutritionTrainer());
    const c = await user(nutritionClient(t.uid));
    const r = await t.call('trainerSetTargets', { uid: c.uid, date: '2026-12-10', targetCalories: 2100 }) as { id: string };
    expect(await doc(`users/${c.uid}/targets/${r.id}`)).toMatchObject({ calculatedMaintenance: 2100, weightAtTime: 0, note: '' });
  });

  it('only the client\'s active trainer, with Nutrition on, and with a valid target', async () => {
    const t = await user(nutritionTrainer());
    const other = await user(nutritionTrainer());
    const c = await user(nutritionClient(t.uid));
    const ok = { uid: c.uid, date: '2026-12-10', targetCalories: 1800 };
    await expectCode(other.call('trainerSetTargets', ok), 'not-found');
    await expectCode(c.call('trainerSetTargets', ok), 'permission-denied');
    await expectCode(t.call('trainerSetTargets', { ...ok, targetCalories: 100 }), 'invalid-argument');
    await expectCode(t.call('trainerSetTargets', { ...ok, targetCalories: 1800.5 }), 'invalid-argument');
    await expectCode(t.call('trainerSetTargets', { ...ok, date: '10/12/2026' }), 'invalid-argument');
    await expectCode(t.call('trainerSetTargets', { ...ok, note: 'x'.repeat(301) }), 'invalid-argument');

    const ended = await user(nutritionTrainer({ expiresAt: Timestamp.fromMillis(Date.now() - DAY) }));
    const endedClient = await user(nutritionClient(ended.uid));
    await expectCode(ended.call('trainerSetTargets', { ...ok, uid: endedClient.uid }), 'permission-denied');

    const workoutOnly = await user(traineeOf(t.uid));
    await expectCode(t.call('trainerSetTargets', { ...ok, uid: workoutOnly.uid }), 'failed-precondition');
    expect((await profileOf(c.uid))?.targetsSetBy).toBe('self');
  });
});

describe('leaveTrainer', () => {
  it('the client leaves: same result as being removed, targets theirs again', async () => {
    const t = await user(trainerProfile());
    const c = await user(traineeOf(t.uid, { targetsSetBy: 'trainer' }));
    await c.call('leaveTrainer');
    const p = await profileOf(c.uid);
    expect(p?.role).toBe('personal');
    expect(p?.status).toBe('pending');
    for (const f of ['trainerId', 'trainerName', 'trainerStatus', 'trainerExpiresAt', 'trainerPlanModules', 'targetsSetBy']) {
      expect(p).not.toHaveProperty(f);
    }
  });

  it('only a trainee can leave', async () => {
    const t = await user(trainerProfile());
    await expectCode(t.call('leaveTrainer'), 'failed-precondition');
    expect((await profileOf(t.uid))?.role).toBe('trainer');
  });
});
