import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initializeApp as initAdmin, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import type { App as AdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminDb, Timestamp as AdminTimestamp } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import {
  connectFirestoreEmulator, doc, getFirestore, onSnapshot, setDoc,
} from 'firebase/firestore';
import { computeAccess } from '../../src/access/computeAccess';
import type { AccessProfile } from '../../src/access/types';

// Runs under `firebase emulators:exec` (auth, firestore, functions).
// Covers handoff acceptance: pending profile on first sign-in, adminApprove
// moves the user to active live, client profile writes are rejected.

const PROJECT = 'demo-raise-that-bar';
const HOST = '127.0.0.1';
const DAY = 24 * 60 * 60 * 1000;

let admin: AdminApp;
const clientApps: FirebaseApp[] = [];
let seq = 0;

async function createUser(opts: { verified?: boolean; admin?: boolean; adminClaimOnly?: boolean } = {}) {
  const email = `u${Date.now()}_${seq++}@example.com`;
  const password = 'password123';
  const user = await getAdminAuth(admin).createUser({ email, password, emailVerified: opts.verified ?? true, displayName: 'Test User' });
  // Admin rights come from an active profile with role 'admin' (spec §3, "Admin role").
  if (opts.admin) {
    await getAdminDb(admin).collection('users').doc(user.uid).set({
      email, displayName: 'Admin', role: 'admin', status: 'active', expiresAt: null,
      modules: { workout: true, nutrition: true }, source: 'self-signup', createdAt: AdminTimestamp.now(),
    });
  }
  if (opts.adminClaimOnly) await getAdminAuth(admin).setCustomUserClaims(user.uid, { admin: true });
  return { uid: user.uid, email, password };
}

async function client(user?: { email: string; password: string }) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, `c${seq++}`);
  clientApps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${HOST}:9099`, { disableWarnings: true });
  const functions = getFunctions(app, 'europe-west1'); // functions/src/index.ts region
  connectFunctionsEmulator(functions, HOST, 5001);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, HOST, 8080);
  if (user) await signInWithEmailAndPassword(auth, user.email, user.password);
  const call = <T = unknown>(name: string, data: unknown = {}) =>
    httpsCallable<unknown, T>(functions, name)(data).then(r => r.data);
  return { app, auth, db, call };
}

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code: `functions/${code}` });
}

function profileOf(uid: string) {
  return getAdminDb(admin).collection('users').doc(uid).get().then(s => s.data());
}

beforeAll(() => {
  admin = initAdmin({ projectId: PROJECT }, 'admin-test');
});

afterAll(async () => {
  await Promise.all(clientApps.map(a => deleteApp(a)));
  await deleteAdminApp(admin);
});

describe('requestAccess', () => {
  it('rejects unauthenticated callers', async () => {
    const c = await client();
    await expectCode(c.call('requestAccess', { legacy: false }), 'unauthenticated');
  });

  it('rejects tokens without email_verified', async () => {
    const c = await client(await createUser({ verified: false }));
    await expectCode(c.call('requestAccess', { legacy: false }), 'permission-denied');
  });

  it('starts a 14-day free trial for a self-signup, keyed by the caller uid', async () => {
    const u = await createUser();
    const c = await client(u);
    const before = Date.now();
    await c.call('requestAccess', { legacy: false, uid: 'someone-else' });
    const p = await profileOf(u.uid);
    expect(p).toMatchObject({
      status: 'active', role: 'personal', source: 'self-signup', email: u.email, trial: true,
      modules: { workout: true, nutrition: true },
    });
    const ends = p!.expiresAt.toMillis() as number;
    expect(ends).toBeGreaterThanOrEqual(before + 14 * DAY - 5000);
    expect(ends).toBeLessThanOrEqual(Date.now() + 14 * DAY + 5000);
    expect(await profileOf('someone-else')).toBeUndefined();
  });

  it('a second call never restarts the trial', async () => {
    const u = await createUser();
    const c = await client(u);
    await c.call('requestAccess', { legacy: false });
    const first = (await profileOf(u.uid))!.expiresAt.toMillis();
    await new Promise(r => setTimeout(r, 20));
    await c.call('requestAccess', { legacy: false });
    expect((await profileOf(u.uid))!.expiresAt.toMillis()).toBe(first);
  });

  it('is a no-op once a profile exists', async () => {
    const u = await createUser();
    const c = await client(u);
    const first = await c.call<{ profile: { createdAt: number } }>('requestAccess', { legacy: false });
    const second = await c.call<{ profile: { createdAt: number; source: string } }>('requestAccess', { legacy: true });
    expect(second.profile.createdAt).toBe(first.profile.createdAt);
    expect(second.profile.source).toBe('self-signup');
  });

  it('marks legacy claims', async () => {
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: true });
    const p = await profileOf(u.uid);
    expect(p).toMatchObject({ source: 'legacy-claim', status: 'pending', expiresAt: null });
    expect(p!.trial).toBeUndefined();
  });
});

describe('adminApprove', () => {
  it('rejects non-admins', async () => {
    const u = await createUser();
    const c = await client(u);
    await c.call('requestAccess', { legacy: true });
    await expectCode(c.call('adminApprove', { uid: u.uid, role: 'personal', expiresAt: Date.now() + DAY, modules: { workout: true, nutrition: true } }), 'permission-denied');
  });

  it('rejects a caller with only the admin custom claim', async () => {
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: true });
    const c = await client(await createUser({ adminClaimOnly: true }));
    await expectCode(c.call('adminApprove', { uid: u.uid, role: 'personal', expiresAt: Date.now() + DAY, modules: { workout: true, nutrition: true } }), 'permission-denied');
  });

  it('turns a pending user active, and their live profile listener sees it without a reload', async () => {
    const u = await createUser();
    const user = await client(u);
    await user.call('requestAccess', { legacy: true });

    const states: string[] = [];
    const becameActive = new Promise<void>((resolve, reject) => {
      const unsub = onSnapshot(doc(user.db, 'users', u.uid), s => {
        const data = s.data();
        if (!data) return;
        const p = { ...data, expiresAt: data.expiresAt?.toMillis?.() ?? null } as AccessProfile;
        const state = computeAccess(p, null, Date.now()).state;
        states.push(state);
        if (state === 'active') { unsub(); resolve(); }
      }, reject);
    });

    const a = await client(await createUser({ admin: true }));
    const expiresAt = Date.now() + 30 * DAY;
    await a.call('adminApprove', { uid: u.uid, role: 'personal', expiresAt, modules: { workout: true, nutrition: false } });

    await becameActive;
    expect(states[0]).toBe('pending');
    const p = await profileOf(u.uid);
    expect(p).toMatchObject({ status: 'active', role: 'personal', modules: { workout: true, nutrition: false } });
    expect(p!.expiresAt.toMillis()).toBe(expiresAt);
    expect(p!.approvedBy).toBeTruthy();
  });

  it('approves a trainer with plan modules and seat limit', async () => {
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: true });
    const a = await client(await createUser({ admin: true }));
    await a.call('adminApprove', { uid: u.uid, role: 'trainer', expiresAt: new Date(Date.now() + DAY).toISOString(), planModules: { workout: true, nutrition: true }, seatLimit: 10 });
    expect(await profileOf(u.uid)).toMatchObject({ role: 'trainer', status: 'active', planModules: { workout: true, nutrition: true }, modules: { workout: true, nutrition: true }, seatLimit: 10 });
  });

  it('refuses trainee and admin roles, and non-pending profiles', async () => {
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: true });
    const a = await client(await createUser({ admin: true }));
    const args = { uid: u.uid, expiresAt: Date.now() + DAY, modules: { workout: true, nutrition: true } };
    await expectCode(a.call('adminApprove', { ...args, role: 'trainee' }), 'invalid-argument');
    await expectCode(a.call('adminApprove', { ...args, role: 'admin' }), 'invalid-argument');
    await a.call('adminApprove', { ...args, role: 'personal' });
    await expectCode(a.call('adminApprove', { ...args, role: 'personal' }), 'failed-precondition');
  });

  it('validates input', async () => {
    const a = await client(await createUser({ admin: true }));
    await expectCode(a.call('adminApprove', { uid: 'nobody', role: 'personal', expiresAt: Date.now() + DAY, modules: { workout: true, nutrition: true } }), 'not-found');
    await expectCode(a.call('adminApprove', { uid: 'x', role: 'personal', expiresAt: 'not a date', modules: { workout: true, nutrition: true } }), 'invalid-argument');
    await expectCode(a.call('adminApprove', { uid: 'x', role: 'personal', expiresAt: Date.now(), modules: { workout: 'yes' } }), 'invalid-argument');
  });
});

describe('adminUpdate', () => {
  it('rejects non-admins', async () => {
    const u = await createUser();
    const c = await client(u);
    await c.call('requestAccess', { legacy: false });
    await expectCode(c.call('adminUpdate', { uid: u.uid, status: 'active' }), 'permission-denied');
  });

  it('updates a personal user, and refuses trainer-only fields', async () => {
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: false });
    const a = await client(await createUser({ admin: true }));
    await a.call('adminUpdate', { uid: u.uid, status: 'disabled', modules: { workout: false, nutrition: true } });
    expect(await profileOf(u.uid)).toMatchObject({ status: 'disabled', modules: { workout: false, nutrition: true } });
    await expectCode(a.call('adminUpdate', { uid: u.uid, seatLimit: 3 }), 'invalid-argument');
    await expectCode(a.call('adminUpdate', { uid: u.uid }), 'invalid-argument');
  });

  it('setting an end date on a free trial ends the trial (the grace applies again)', async () => {
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: false });
    const a = await client(await createUser({ admin: true }));
    await a.call('adminUpdate', { uid: u.uid, modules: { workout: true, nutrition: false } });
    expect((await profileOf(u.uid))!.trial).toBe(true);
    const expiresAt = Date.now() + 60 * DAY;
    await a.call('adminUpdate', { uid: u.uid, expiresAt });
    const p = await profileOf(u.uid);
    expect(p!.trial).toBeUndefined();
    expect(p!.expiresAt.toMillis()).toBe(expiresAt);
  });

  it('cascades trainer changes onto trainees and turns off modules the plan drops', async () => {
    const t = await createUser();
    await (await client(t)).call('requestAccess', { legacy: true });
    const a = await client(await createUser({ admin: true }));
    await a.call('adminApprove', { uid: t.uid, role: 'trainer', expiresAt: Date.now() + 30 * DAY, planModules: { workout: true, nutrition: true }, seatLimit: 5 });

    // Trainee links come from acceptInvite (Phase 4); seed one directly.
    const traineeUid = `trainee_${seq++}`;
    await getAdminDb(admin).collection('users').doc(traineeUid).set({
      email: 'trainee@example.com', displayName: 'Trainee', role: 'trainee', status: 'active',
      expiresAt: AdminTimestamp.fromMillis(Date.now() + 20 * DAY), modules: { workout: true, nutrition: true },
      trainerId: t.uid, trainerStatus: 'active', trainerExpiresAt: AdminTimestamp.fromMillis(Date.now() + 30 * DAY),
      trainerPlanModules: { workout: true, nutrition: true }, source: 'invite', createdAt: AdminTimestamp.now(),
    });

    const newExpiry = Date.now() + 90 * DAY;
    const res = await a.call<{ traineesUpdated: number }>('adminUpdate', { uid: t.uid, expiresAt: newExpiry, planModules: { workout: true, nutrition: false } });
    expect(res.traineesUpdated).toBe(1);
    let tp = await profileOf(traineeUid);
    expect(tp).toMatchObject({ trainerStatus: 'active', trainerPlanModules: { workout: true, nutrition: false }, modules: { workout: true, nutrition: false } });
    expect(tp!.trainerExpiresAt.toMillis()).toBe(newExpiry);

    await a.call('adminUpdate', { uid: t.uid, status: 'disabled' });
    tp = await profileOf(traineeUid);
    expect(tp!.trainerStatus).toBe('disabled');
  });
});

describe('adminChangeRole', () => {
  const both = { workout: true, nutrition: true };
  const db = () => getAdminDb(admin);

  async function seedTrainee(trainerUid: string, over: Record<string, unknown> = {}) {
    const uid = `trainee_${seq++}`;
    await db().collection('users').doc(uid).set({
      email: `${uid}@example.com`, displayName: 'Trainee', role: 'trainee', status: 'active',
      expiresAt: AdminTimestamp.fromMillis(Date.now() + 200 * DAY), modules: { workout: true, nutrition: false },
      trainerId: trainerUid, trainerName: 'Coach', trainerStatus: 'active', trainerExpiresAt: AdminTimestamp.fromMillis(Date.now() + 300 * DAY),
      trainerPlanModules: both, targetsSetBy: 'trainer', source: 'invite', createdAt: AdminTimestamp.now(), ...over,
    });
    return uid;
  }

  it('rejects non-admins', async () => {
    const u = await createUser();
    const c = await client(u);
    await c.call('requestAccess', { legacy: false });
    await expectCode(c.call('adminChangeRole', { uid: u.uid, role: 'trainer', expiresAt: Date.now() + DAY, planModules: both, seatLimit: 3 }), 'permission-denied');
  });

  it('makes a personal user on a trial a trainer, ending the trial', async () => {
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: false });
    const a = await client(await createUser({ admin: true }));
    const expiresAt = Date.now() + 90 * DAY;
    const res = await a.call<{ profile: Record<string, unknown> }>('adminChangeRole', { uid: u.uid, role: 'trainer', expiresAt, planModules: { workout: true, nutrition: false }, seatLimit: 4 });
    expect(res.profile).toMatchObject({ role: 'trainer', status: 'active', expiresAt, seatLimit: 4, planModules: { workout: true, nutrition: false }, modules: { workout: true, nutrition: false } });
    expect((await profileOf(u.uid))!.trial).toBeUndefined();
  });

  it('makes a trainee a trainer: they leave their trainer', async () => {
    const a = await client(await createUser({ admin: true }));
    const traineeUid = await seedTrainee('someone_else');
    await a.call('adminChangeRole', { uid: traineeUid, role: 'trainer', expiresAt: Date.now() + 30 * DAY, planModules: both, seatLimit: 2 });
    const p = await profileOf(traineeUid);
    expect(p).toMatchObject({ role: 'trainer', status: 'active' });
    for (const f of ['trainerId', 'trainerName', 'trainerStatus', 'trainerExpiresAt', 'trainerPlanModules', 'targetsSetBy']) expect(p![f]).toBeUndefined();
  });

  it('refuses pending users, admins and trainers, and validates input', async () => {
    const a = await client(await createUser({ admin: true }));
    const pending = await createUser();
    await (await client(pending)).call('requestAccess', { legacy: true });
    const args = { role: 'trainer', expiresAt: Date.now() + DAY, planModules: both, seatLimit: 1 };
    await expectCode(a.call('adminChangeRole', { ...args, uid: pending.uid }), 'failed-precondition');
    const other = await createUser({ admin: true });
    await expectCode(a.call('adminChangeRole', { ...args, uid: other.uid }), 'failed-precondition');
    await expectCode(a.call('adminChangeRole', { ...args, uid: 'nobody' }), 'not-found');
    await expectCode(a.call('adminChangeRole', { ...args, uid: 'x', role: 'trainee' }), 'invalid-argument');
    await expectCode(a.call('adminChangeRole', { ...args, uid: 'x', expiresAt: Date.now() - DAY }), 'invalid-argument');
    await expectCode(a.call('adminChangeRole', { ...args, uid: 'x', planModules: { workout: false, nutrition: false } }), 'invalid-argument');
    await expectCode(a.call('adminChangeRole', { uid: other.uid, role: 'personal' }), 'failed-precondition');
  });

  it('makes a trainer a personal user: clients start a 7-day trial, open invites are revoked', async () => {
    const t = await createUser();
    await (await client(t)).call('requestAccess', { legacy: true });
    const a = await client(await createUser({ admin: true }));
    const trainerExpiry = Date.now() + 120 * DAY;
    await a.call('adminApprove', { uid: t.uid, role: 'trainer', expiresAt: trainerExpiry, planModules: both, seatLimit: 5 });
    const active = await seedTrainee(t.uid);
    const disabled = await seedTrainee(t.uid, { status: 'disabled' });
    const bystander = await seedTrainee('another_trainer');
    const inv = (id: string, status: string) => db().collection('invites').doc(id).set({
      role: 'trainee', invitedBy: t.uid, trainerId: t.uid, modules: both, status, tokenHash: 'x',
      accessExpiresAt: AdminTimestamp.fromMillis(Date.now() + 30 * DAY), linkExpiresAt: AdminTimestamp.fromMillis(Date.now() + DAY), createdAt: AdminTimestamp.now(),
    });
    const openId = `inv_open_${seq++}`, acceptedId = `inv_acc_${seq++}`;
    await inv(openId, 'open');
    await inv(acceptedId, 'accepted');

    const before = Date.now();
    const res = await a.call<{ profile: Record<string, unknown>; clientsConverted: number; invitesRevoked: number }>('adminChangeRole', { uid: t.uid, role: 'personal' });
    expect(res).toMatchObject({ clientsConverted: 2, invitesRevoked: 1 });

    const tp = await profileOf(t.uid);
    expect(tp).toMatchObject({ role: 'personal', status: 'active' });
    expect(tp!.expiresAt.toMillis()).toBe(trainerExpiry);
    expect(tp!.planModules).toBeUndefined();
    expect(tp!.seatLimit).toBeUndefined();

    for (const [uid, status] of [[active, 'active'], [disabled, 'disabled']] as const) {
      const c = await profileOf(uid);
      expect(c).toMatchObject({ role: 'personal', status, trial: true, modules: both });
      expect(c!.trainerId).toBeUndefined();
      expect(c!.targetsSetBy).toBeUndefined();
      const ends = c!.expiresAt.toMillis() - before;
      expect(ends).toBeGreaterThanOrEqual(7 * DAY - 5000);
      expect(ends).toBeLessThanOrEqual(7 * DAY + 60000);
    }
    // The 7-day trial: writing now, read-only after it, with no grace.
    const c = await profileOf(active);
    const asAccess = { ...c, expiresAt: c!.expiresAt.toMillis() } as unknown as AccessProfile;
    expect(computeAccess(asAccess, null, Date.now()).state).toBe('active');
    expect(computeAccess(asAccess, null, Date.now() + 8 * DAY).state).toBe('read-only');

    expect((await profileOf(bystander))!.role).toBe('trainee');
    expect((await db().collection('invites').doc(openId).get()).data()!.status).toBe('revoked');
    expect((await db().collection('invites').doc(acceptedId).get()).data()!.status).toBe('accepted');
  });
});

describe('client writes to profiles', () => {
  it('are rejected by rules', async () => {
    const u = await createUser();
    const c = await client(u);
    await c.call('requestAccess', { legacy: false });
    await expect(setDoc(doc(c.db, 'users', u.uid), { status: 'active' }, { merge: true })).rejects.toMatchObject({ code: 'permission-denied' });
  });
});
