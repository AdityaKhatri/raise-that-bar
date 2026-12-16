import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initializeApp as initAdmin, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import type { App as AdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminDb, Timestamp } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { both, clientProfile, coachProfile, inFuture, seedOrg, LEGACY_FIELDS } from './orgFixtures';

// Coach client management (spec §3, Phases 7a and 7b, ADR 0005), against the emulators.

const PROJECT = 'demo-raise-that-bar';
const HOST = '127.0.0.1';
const DAY = 24 * 60 * 60 * 1000;

let admin: AdminApp;
const apps: FirebaseApp[] = [];
let seq = 0;

const adb = () => getAdminDb(admin);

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

/** A coach (manager by default) and their org: workout only, 3 seats, 60 days. */
async function coach(org: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const orgId = await seedOrg(adb(), org);
  return { ...(await user(coachProfile(orgId, extra))), orgId };
}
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
    const t = await coach();
    const c = await user(clientProfile(t.orgId));
    const until = inFuture(40);
    await t.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: until, modules: { workout: true, nutrition: false } });
    const p = await profileOf(c.uid);
    expect(p?.expiresAt.toMillis()).toBe(until);
    expect(p?.modules).toEqual({ workout: true, nutrition: false });
    expect(p?.orgId).toBe(t.orgId);
  });

  it('any coach of the org, not only the lead coach', async () => {
    const t = await coach();
    const second = await user(coachProfile(t.orgId, { orgRole: 'coach' }));
    const c = await user(clientProfile(t.orgId, { leadCoachId: t.uid }));
    await second.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: inFuture(30) });
    expect((await profileOf(c.uid))?.expiresAt.toMillis()).toBeGreaterThan(inFuture(29));
  });

  it('keeps modules within the org\'s plan, at least one on, and access within the org\'s', async () => {
    const t = await coach();
    const c = await user(clientProfile(t.orgId));
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, modules: both }), 'invalid-argument', /plan/);
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, modules: { workout: false, nutrition: false } }),
      'invalid-argument', /at least one/);
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: inFuture(90) }), 'invalid-argument', /subscription/);
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid }), 'invalid-argument', /Nothing/);
  });

  it('only changes clients of the coach\'s own org', async () => {
    const t = await coach();
    const other = await coach();
    const c = await user(clientProfile(other.orgId));
    const stranger = await user({ role: 'personal', status: 'active', expiresAt: Timestamp.fromMillis(inFuture(5)), modules: both });
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: inFuture(10) }), 'not-found');
    await expectCode(t.call('trainerUpdateTrainee', { uid: stranger.uid, expiresAt: inFuture(10) }), 'not-found');
    expect((await profileOf(c.uid))?.expiresAt.toMillis()).not.toBe(inFuture(10));
  });

  it('a coach of an ended or disabled org cannot change clients; clients cannot change themselves', async () => {
    const t = await coach({ expiresAt: Timestamp.fromMillis(Date.now() - DAY) });
    const c = await user(clientProfile(t.orgId));
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: inFuture(10) }), 'permission-denied');
    await expectCode(c.call('trainerUpdateTrainee', { uid: c.uid, expiresAt: inFuture(10) }), 'permission-denied');
    const d = await coach({ status: 'disabled' });
    const dc = await user(clientProfile(d.orgId));
    await expectCode(d.call('trainerUpdateTrainee', { uid: dc.uid, expiresAt: inFuture(10) }), 'permission-denied');
  });

  it('sets the nutrients a client sees, and null goes back to the org\'s default', async () => {
    const t = await coach();
    const c = await user(clientProfile(t.orgId));
    const all = { protein: true, carbs: true, fiber: true, fat: true };
    await t.call('trainerUpdateTrainee', { uid: c.uid, nutrients: all });
    expect((await profileOf(c.uid))?.nutrients).toEqual(all);
    await t.call('trainerUpdateTrainee', { uid: c.uid, nutrients: null });
    const p = await profileOf(c.uid);
    expect(p && 'nutrients' in p).toBe(false);
    expect(p?.orgId).toBe(t.orgId);
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, nutrients: { protein: true } }), 'invalid-argument', /nutrients/);
    await expectCode(t.call('trainerUpdateTrainee', { uid: c.uid, nutrients: 'all' }), 'invalid-argument', /nutrients/);
  });
});

describe('trainerRemoveTrainee', () => {
  it('turns the client into a pending personal user and clears the org link', async () => {
    const t = await coach();
    const c = await user(clientProfile(t.orgId, { leadCoachId: t.uid, leadCoachName: 'Coach' }));
    await t.call('trainerRemoveTrainee', { uid: c.uid });
    const p = await profileOf(c.uid);
    expect(p?.role).toBe('personal');
    expect(p?.status).toBe('pending');
    for (const f of ['orgId', 'leadCoachId', 'leadCoachName', 'targetsSetBy', ...LEGACY_FIELDS]) {
      expect(p).not.toHaveProperty(f);
    }
  });

  it('only removes clients of the coach\'s own org', async () => {
    const t = await coach();
    const other = await coach();
    const c = await user(clientProfile(other.orgId));
    await expectCode(t.call('trainerRemoveTrainee', { uid: c.uid }), 'not-found');
    expect((await profileOf(c.uid))?.orgId).toBe(other.orgId);
    await expectCode(c.call('trainerRemoveTrainee', { uid: c.uid }), 'permission-denied');
  });

  it('a coach whose org\'s subscription ended can still let a client go', async () => {
    const t = await coach({ expiresAt: Timestamp.fromMillis(Date.now() - DAY) });
    const c = await user(clientProfile(t.orgId));
    await t.call('trainerRemoveTrainee', { uid: c.uid });
    expect((await profileOf(c.uid))?.role).toBe('personal');
  });
});

describe('trainerSetLeadCoach', () => {
  it('any coach sets or clears a client\'s lead coach, to a coach of the org', async () => {
    const t = await coach();
    const second = await user(coachProfile(t.orgId, { orgRole: 'coach' }));
    const c = await user(clientProfile(t.orgId, { leadCoachId: t.uid, leadCoachName: 'Coach' }));
    await second.call('trainerSetLeadCoach', { uid: c.uid, coachUid: second.uid });
    expect(await profileOf(c.uid)).toMatchObject({ leadCoachId: second.uid, leadCoachName: expect.stringMatching(/^User/) });
    await t.call('trainerSetLeadCoach', { uid: c.uid, coachUid: null });
    const p = await profileOf(c.uid);
    expect(p).not.toHaveProperty('leadCoachId');
    expect(p).not.toHaveProperty('leadCoachName');
  });

  it('refuses a coach of another org, another org\'s client, and non-coaches', async () => {
    const t = await coach();
    const other = await coach();
    const c = await user(clientProfile(t.orgId));
    const otherClient = await user(clientProfile(other.orgId));
    await expectCode(t.call('trainerSetLeadCoach', { uid: c.uid, coachUid: other.uid }), 'not-found');
    await expectCode(t.call('trainerSetLeadCoach', { uid: otherClient.uid, coachUid: t.uid }), 'not-found');
    await expectCode(t.call('trainerSetLeadCoach', { uid: c.uid, coachUid: c.uid }), 'not-found');
    await expectCode(c.call('trainerSetLeadCoach', { uid: c.uid, coachUid: t.uid }), 'permission-denied');
  });
});

describe('trainerSetTargets', () => {
  const nutritionCoach = (org: Record<string, unknown> = {}) => coach({ planModules: both, ...org });
  const nutritionClient = (orgId: string) => clientProfile(orgId, { modules: both });
  const doc = (path: string) => adb().doc(path).get().then(s => s.data());

  it('adds a coach target and takes the client\'s targets over', async () => {
    const t = await nutritionCoach();
    const c = await user(nutritionClient(t.orgId));
    await adb().doc(`users/${c.uid}/bodyweight/2026-12-01`).set({ date: '2026-12-01', weight: 70, unit: 'kg', notes: '', updatedAt: 1 });
    await adb().doc(`users/${c.uid}/targets/cg_1700000000000`).set({
      id: 'cg_1700000000000', date: '2026-11-01', targetCalories: 2000, calculatedMaintenance: 2400,
      weightAtTime: 72, note: '', setBy: c.uid, setByRole: 'self', updatedAt: 1,
    });
    const r = await t.call('trainerSetTargets', { uid: c.uid, date: '2026-12-10', targetCalories: 1800, note: 'Cut' }) as { id: string };
    expect(r.id).toMatch(/^cg_\d{12,}$/);
    expect(await doc(`users/${c.uid}/targets/${r.id}`)).toMatchObject({
      id: r.id, date: '2026-12-10', targetCalories: 1800, calculatedMaintenance: 2400, weightAtTime: 70,
      note: 'Cut', setBy: t.uid, setByName: expect.stringMatching(/^User/), setByRole: 'trainer',
    });
    // Stamped with the commit time, so the client's change-only sync picks it up.
    const written = await doc(`users/${c.uid}/targets/${r.id}`);
    expect(typeof written?.syncedAt?.toMillis).toBe('function');
    expect((await profileOf(c.uid))?.targetsSetBy).toBe('trainer');
  });

  it('another coach of the org sets one too, as themselves', async () => {
    const t = await nutritionCoach();
    const second = await user(coachProfile(t.orgId, { orgRole: 'coach' }));
    const c = await user(nutritionClient(t.orgId));
    const r = await second.call('trainerSetTargets', { uid: c.uid, date: '2026-12-10', targetCalories: 2000 }) as { id: string };
    expect(await doc(`users/${c.uid}/targets/${r.id}`)).toMatchObject({ setBy: second.uid, setByRole: 'trainer' });
  });

  it('without history, maintenance is the target and the weight 0', async () => {
    const t = await nutritionCoach();
    const c = await user(nutritionClient(t.orgId));
    const r = await t.call('trainerSetTargets', { uid: c.uid, date: '2026-12-10', targetCalories: 2100 }) as { id: string };
    expect(await doc(`users/${c.uid}/targets/${r.id}`)).toMatchObject({ calculatedMaintenance: 2100, weightAtTime: 0, note: '' });
  });

  it('writes the gram targets given with the kcal target, and only those', async () => {
    const t = await nutritionCoach();
    const c = await user(nutritionClient(t.orgId));
    const r = await t.call('trainerSetTargets', {
      uid: c.uid, date: '2026-12-10', targetCalories: 2100, proteinG: 140, carbsG: 230, fiberG: 30,
    }) as { id: string };
    const written = await doc(`users/${c.uid}/targets/${r.id}`);
    expect(written).toMatchObject({ targetCalories: 2100, proteinG: 140, carbsG: 230, fiberG: 30 });
    expect(written && 'fatG' in written).toBe(false);
    const ok = { uid: c.uid, date: '2026-12-11', targetCalories: 2100 };
    await expectCode(t.call('trainerSetTargets', { ...ok, proteinG: 2001 }), 'invalid-argument', /proteinG/);
    await expectCode(t.call('trainerSetTargets', { ...ok, fatG: -5 }), 'invalid-argument', /fatG/);
    await expectCode(t.call('trainerSetTargets', { ...ok, carbsG: 200.5 }), 'invalid-argument', /carbsG/);
    await expectCode(t.call('trainerSetTargets', { ...ok, fiberG: '30' }), 'invalid-argument', /fiberG/);
  });

  it('writes a water goal given with the targets (docs/spec/nutrition.md §6)', async () => {
    const t = await nutritionCoach();
    const c = await user(nutritionClient(t.orgId));
    const r = await t.call('trainerSetTargets', { uid: c.uid, date: '2026-12-10', targetCalories: 2100, waterMl: 3000 }) as { id: string };
    expect(await doc(`users/${c.uid}/targets/${r.id}`)).toMatchObject({ waterMl: 3000 });
    const none = await t.call('trainerSetTargets', { uid: c.uid, date: '2026-12-11', targetCalories: 2100, waterMl: null }) as { id: string };
    const written = await doc(`users/${c.uid}/targets/${none.id}`);
    expect(written && 'waterMl' in written).toBe(false);
    const ok = { uid: c.uid, date: '2026-12-12', targetCalories: 2100 };
    await expectCode(t.call('trainerSetTargets', { ...ok, waterMl: 499 }), 'invalid-argument', /waterMl/);
    await expectCode(t.call('trainerSetTargets', { ...ok, waterMl: 8001 }), 'invalid-argument', /waterMl/);
    await expectCode(t.call('trainerSetTargets', { ...ok, waterMl: 2500.5 }), 'invalid-argument', /waterMl/);
  });

  it('only a coach of the client\'s open org, with Nutrition on, and with a valid target', async () => {
    const t = await nutritionCoach();
    const other = await nutritionCoach();
    const c = await user(nutritionClient(t.orgId));
    const ok = { uid: c.uid, date: '2026-12-10', targetCalories: 1800 };
    await expectCode(other.call('trainerSetTargets', ok), 'not-found');
    await expectCode(c.call('trainerSetTargets', ok), 'permission-denied');
    await expectCode(t.call('trainerSetTargets', { ...ok, targetCalories: 100 }), 'invalid-argument');
    await expectCode(t.call('trainerSetTargets', { ...ok, targetCalories: 1800.5 }), 'invalid-argument');
    await expectCode(t.call('trainerSetTargets', { ...ok, date: '10/12/2026' }), 'invalid-argument');
    await expectCode(t.call('trainerSetTargets', { ...ok, note: 'x'.repeat(301) }), 'invalid-argument');

    const ended = await nutritionCoach({ expiresAt: Timestamp.fromMillis(Date.now() - DAY) });
    const endedClient = await user(nutritionClient(ended.orgId));
    await expectCode(ended.call('trainerSetTargets', { ...ok, uid: endedClient.uid }), 'permission-denied');

    const workoutOnly = await user(clientProfile(t.orgId));
    await expectCode(t.call('trainerSetTargets', { ...ok, uid: workoutOnly.uid }), 'failed-precondition');
    const planOff = await coach();
    const planOffClient = await user(nutritionClient(planOff.orgId));
    await expectCode(planOff.call('trainerSetTargets', { ...ok, uid: planOffClient.uid }), 'failed-precondition');
    expect((await profileOf(c.uid))?.targetsSetBy).toBe('self');
  });
});

describe('leaveTrainer', () => {
  it('the client leaves the org: same result as being removed, targets theirs again', async () => {
    const t = await coach();
    const c = await user(clientProfile(t.orgId, { targetsSetBy: 'trainer', leadCoachId: t.uid }));
    await c.call('leaveTrainer');
    const p = await profileOf(c.uid);
    expect(p?.role).toBe('personal');
    expect(p?.status).toBe('pending');
    for (const f of ['orgId', 'leadCoachId', 'targetsSetBy', ...LEGACY_FIELDS]) expect(p).not.toHaveProperty(f);
  });

  it('only a client can leave', async () => {
    const t = await coach();
    await expectCode(t.call('leaveTrainer'), 'failed-precondition');
    expect((await profileOf(t.uid))?.role).toBe('trainer');
  });
});
