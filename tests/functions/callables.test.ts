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
import { clientProfile, coachProfile, seedOrg, LEGACY_FIELDS } from './orgFixtures';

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

  it('approves a trainer as the manager of a new org', async () => {
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: true });
    const a = await client(await createUser({ admin: true }));
    const expiresAt = Date.now() + 30 * DAY;
    await a.call('adminApprove', {
      uid: u.uid, role: 'trainer',
      newOrg: { name: 'Lift Club', expiresAt: new Date(expiresAt).toISOString(), planModules: { workout: true, nutrition: false }, seatLimit: 10, coachLimit: 3 },
    });
    const p = await profileOf(u.uid);
    expect(p).toMatchObject({ role: 'trainer', status: 'active', orgRole: 'manager', expiresAt: null, modules: { workout: true, nutrition: false } });
    expect(p).not.toHaveProperty('planModules');
    expect(p).not.toHaveProperty('trial');
    const org = (await getAdminDb(admin).collection('orgs').doc(p!.orgId).get()).data();
    expect(org).toMatchObject({
      name: 'Lift Club', status: 'active', seatLimit: 10, coachLimit: 3, planModules: { workout: true, nutrition: false },
      contactEmail: u.email, logo: null,
    });
    expect(org!.expiresAt.toMillis()).toBe(expiresAt);
  });

  it('approves a trainer as a coach of an existing org, within its coach seats', async () => {
    const a = await client(await createUser({ admin: true }));
    const orgId = await seedOrg(getAdminDb(admin), { coachLimit: 1, planModules: { workout: true, nutrition: true } });
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: true });
    await a.call('adminApprove', { uid: u.uid, role: 'trainer', orgId, orgRole: 'coach' });
    expect(await profileOf(u.uid)).toMatchObject({ role: 'trainer', orgId, orgRole: 'coach', modules: { workout: true, nutrition: true } });
    const v = await createUser();
    await (await client(v)).call('requestAccess', { legacy: true });
    await expectCode(a.call('adminApprove', { uid: v.uid, role: 'trainer', orgId, orgRole: 'coach' }), 'resource-exhausted');
    await expectCode(a.call('adminApprove', { uid: v.uid, role: 'trainer', orgId: 'missing', orgRole: 'coach' }), 'not-found');
    await expectCode(a.call('adminApprove', { uid: v.uid, role: 'trainer', orgId, orgRole: 'owner' }), 'invalid-argument');
    expect((await profileOf(v.uid))!.status).toBe('pending');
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

  it('refuses plan and seat fields, and a coach\'s end date (they are the org\'s)', async () => {
    const a = await client(await createUser({ admin: true }));
    const orgId = await seedOrg(getAdminDb(admin));
    const coachUid = `coach_${seq++}`;
    await getAdminDb(admin).collection('users').doc(coachUid).set({
      email: 'c@example.com', displayName: 'Coach', source: 'invite', createdAt: AdminTimestamp.now(), ...coachProfile(orgId),
    });
    await expectCode(a.call('adminUpdate', { uid: coachUid, planModules: { workout: true, nutrition: true } }), 'invalid-argument');
    await expectCode(a.call('adminUpdate', { uid: coachUid, seatLimit: 4 }), 'invalid-argument');
    await expectCode(a.call('adminUpdate', { uid: coachUid, expiresAt: Date.now() + DAY }), 'invalid-argument');
    await a.call('adminUpdate', { uid: coachUid, status: 'disabled' });
    expect((await profileOf(coachUid))!.status).toBe('disabled');
  });

  it('sets a personal user\'s nutrients, and refuses them for a client or a coach', async () => {
    const a = await client(await createUser({ admin: true }));
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: false });
    const all = { protein: true, carbs: true, fiber: true, fat: true };
    await a.call('adminUpdate', { uid: u.uid, nutrients: all });
    expect((await profileOf(u.uid))!.nutrients).toEqual(all);
    await expectCode(a.call('adminUpdate', { uid: u.uid, nutrients: { protein: true, carbs: true, fiber: true } }), 'invalid-argument');
    await expectCode(a.call('adminUpdate', { uid: u.uid, nutrients: { ...all, sugar: true } }), 'invalid-argument');
    await expectCode(a.call('adminUpdate', { uid: u.uid, nutrients: { ...all, fat: 'yes' } }), 'invalid-argument');

    const orgId = await seedOrg(getAdminDb(admin));
    const clientUid = `client_${seq++}`;
    const coachUid = `coach_${seq++}`;
    await getAdminDb(admin).collection('users').doc(clientUid).set({
      email: 'cl@example.com', displayName: 'Client', source: 'invite', createdAt: AdminTimestamp.now(), ...clientProfile(orgId),
    });
    await getAdminDb(admin).collection('users').doc(coachUid).set({
      email: 'co@example.com', displayName: 'Coach', source: 'invite', createdAt: AdminTimestamp.now(), ...coachProfile(orgId),
    });
    await expectCode(a.call('adminUpdate', { uid: clientUid, nutrients: all }), 'failed-precondition');
    await expectCode(a.call('adminUpdate', { uid: coachUid, nutrients: all }), 'failed-precondition');
    expect((await profileOf(clientUid))!.nutrients).toBeUndefined();
  });
});

describe('adminChangeRole', () => {
  const both = { workout: true, nutrition: true };
  const db = () => getAdminDb(admin);

  async function seed(profile: Record<string, unknown>) {
    const uid = `u_${seq++}`;
    await db().collection('users').doc(uid).set({
      email: `${uid}@example.com`, displayName: `Name ${uid}`, source: 'invite', createdAt: AdminTimestamp.now(), ...profile,
    });
    return uid;
  }
  const seedClient = (orgId: string, over: Record<string, unknown> = {}) =>
    seed(clientProfile(orgId, { expiresAt: AdminTimestamp.fromMillis(Date.now() + 200 * DAY), targetsSetBy: 'trainer', ...over }));
  const orgOf = (id: string) => db().collection('orgs').doc(id).get().then(s => s.data());

  it('rejects non-admins', async () => {
    const u = await createUser();
    const c = await client(u);
    await c.call('requestAccess', { legacy: false });
    const orgId = await seedOrg(db());
    await expectCode(c.call('adminChangeRole', { uid: u.uid, role: 'trainer', orgId, orgRole: 'coach' }), 'permission-denied');
  });

  it('makes a personal user on a trial the manager of a new org, ending the trial', async () => {
    const u = await createUser();
    await (await client(u)).call('requestAccess', { legacy: false });
    const a = await client(await createUser({ admin: true }));
    const expiresAt = Date.now() + 90 * DAY;
    const res = await a.call<{ profile: Record<string, unknown> }>('adminChangeRole', {
      uid: u.uid, role: 'trainer', newOrg: { name: 'Solo', expiresAt, planModules: { workout: true, nutrition: false }, seatLimit: 4 },
    });
    expect(res.profile).toMatchObject({ role: 'trainer', status: 'active', orgRole: 'manager', expiresAt: null, modules: { workout: true, nutrition: false } });
    const p = await profileOf(u.uid);
    expect(p!.trial).toBeUndefined();
    const org = await orgOf(p!.orgId);
    expect(org).toMatchObject({ name: 'Solo', seatLimit: 4, coachLimit: 1, status: 'active' });
    expect(org!.expiresAt.toMillis()).toBe(expiresAt);
  });

  it('adds a personal user to an existing org as a coach, within its coach seats', async () => {
    const a = await client(await createUser({ admin: true }));
    const orgId = await seedOrg(db(), { coachLimit: 2, planModules: both });
    await seed(coachProfile(orgId));
    const u = await seed({ role: 'personal', status: 'active', expiresAt: AdminTimestamp.fromMillis(Date.now() + DAY), modules: { workout: true, nutrition: false } });
    await a.call('adminChangeRole', { uid: u, role: 'trainer', orgId, orgRole: 'coach' });
    expect(await profileOf(u)).toMatchObject({ role: 'trainer', orgId, orgRole: 'coach', expiresAt: null, modules: both });
    const v = await seed({ role: 'personal', status: 'active', expiresAt: AdminTimestamp.fromMillis(Date.now() + DAY), modules: both });
    await expectCode(a.call('adminChangeRole', { uid: v, role: 'trainer', orgId, orgRole: 'coach' }), 'resource-exhausted');
    const closed = await seedOrg(db(), { status: 'closed' });
    await expectCode(a.call('adminChangeRole', { uid: v, role: 'trainer', orgId: closed, orgRole: 'coach' }), 'failed-precondition');
  });

  it('makes a client a coach: they leave their org as a client', async () => {
    const a = await client(await createUser({ admin: true }));
    const from = await seedOrg(db());
    const to = await seedOrg(db());
    const clientUid = await seedClient(from, { leadCoachId: 'someone', leadCoachName: 'Someone', trainerId: 'old' });
    await a.call('adminChangeRole', { uid: clientUid, role: 'trainer', orgId: to, orgRole: 'coach' });
    const p = await profileOf(clientUid);
    expect(p).toMatchObject({ role: 'trainer', status: 'active', orgId: to, orgRole: 'coach' });
    for (const f of ['leadCoachId', 'leadCoachName', 'targetsSetBy', ...LEGACY_FIELDS]) expect(p![f]).toBeUndefined();
  });

  it('refuses pending users, admins and trainers, and validates input', async () => {
    const a = await client(await createUser({ admin: true }));
    const pending = await createUser();
    await (await client(pending)).call('requestAccess', { legacy: true });
    const orgId = await seedOrg(db());
    const args = { role: 'trainer', orgId, orgRole: 'coach' };
    await expectCode(a.call('adminChangeRole', { ...args, uid: pending.uid }), 'failed-precondition');
    const other = await createUser({ admin: true });
    await expectCode(a.call('adminChangeRole', { ...args, uid: other.uid }), 'failed-precondition');
    const coachUid = await seed(coachProfile(orgId));
    await expectCode(a.call('adminChangeRole', { ...args, uid: coachUid }), 'failed-precondition');
    await expectCode(a.call('adminChangeRole', { ...args, uid: 'nobody' }), 'not-found');
    await expectCode(a.call('adminChangeRole', { ...args, uid: 'x', role: 'trainee' }), 'invalid-argument');
    await expectCode(a.call('adminChangeRole', { ...args, uid: 'x', orgRole: 'chief' }), 'invalid-argument');
    await expectCode(a.call('adminChangeRole', { uid: 'x', role: 'trainer', newOrg: { name: 'A', expiresAt: Date.now() - DAY, planModules: both, seatLimit: 1 } }), 'invalid-argument');
    await expectCode(a.call('adminChangeRole', { uid: 'x', role: 'trainer', newOrg: { name: 'A', expiresAt: Date.now() + DAY, planModules: { workout: false, nutrition: false }, seatLimit: 1 } }), 'invalid-argument');
    await expectCode(a.call('adminChangeRole', { uid: other.uid, role: 'personal' }), 'failed-precondition');
  });

  it('a coach who is not the last becomes a personal user; clients stay with the org, losing them as lead coach', async () => {
    const a = await client(await createUser({ admin: true }));
    const orgEnds = Date.now() + 120 * DAY;
    const orgId = await seedOrg(db(), { expiresAt: AdminTimestamp.fromMillis(orgEnds) });
    await seed(coachProfile(orgId));
    const leaving = await seed(coachProfile(orgId, { orgRole: 'coach' }));
    const led = await seedClient(orgId, { leadCoachId: leaving, leadCoachName: 'Leaving' });
    const other = await seedClient(orgId, { leadCoachId: 'someone', leadCoachName: 'Someone' });
    const res = await a.call<Record<string, unknown>>('adminChangeRole', { uid: leaving, role: 'personal' });
    expect(res).toMatchObject({ clientsConverted: 0, invitesRevoked: 0, orgClosed: false });
    const p = await profileOf(leaving);
    expect(p).toMatchObject({ role: 'personal', status: 'active' });
    expect(p!.expiresAt.toMillis()).toBe(orgEnds);
    expect(p!.orgId).toBeUndefined();
    expect(p!.orgRole).toBeUndefined();
    const lp = await profileOf(led);
    expect(lp).toMatchObject({ role: 'trainee', orgId });
    expect(lp!.leadCoachId).toBeUndefined();
    expect((await profileOf(other))!.leadCoachId).toBe('someone');
    expect((await orgOf(orgId))!.status).toBe('active');
  });

  it('refuses the only manager while other coaches remain', async () => {
    const a = await client(await createUser({ admin: true }));
    const orgId = await seedOrg(db());
    const manager = await seed(coachProfile(orgId));
    await seed(coachProfile(orgId, { orgRole: 'coach' }));
    await expectCode(a.call('adminChangeRole', { uid: manager, role: 'personal' }), 'failed-precondition');
    expect((await profileOf(manager))!.role).toBe('trainer');
  });

  it('refuses a trainer from before organizations', async () => {
    const a = await client(await createUser({ admin: true }));
    const old = await seed({ role: 'trainer', status: 'active', expiresAt: AdminTimestamp.fromMillis(Date.now() + DAY), modules: both, planModules: both, seatLimit: 2 });
    await expectCode(a.call('adminChangeRole', { uid: old, role: 'personal' }), 'failed-precondition');
  });

  it('the last coach becomes a personal user: the org closes, clients start a 7-day trial, open invites are revoked', async () => {
    const a = await client(await createUser({ admin: true }));
    const orgEnds = Date.now() + 120 * DAY;
    const orgId = await seedOrg(db(), { expiresAt: AdminTimestamp.fromMillis(orgEnds) });
    const t = await seed(coachProfile(orgId));
    const active = await seedClient(orgId);
    const disabled = await seedClient(orgId, { status: 'disabled' });
    const bystander = await seedClient(await seedOrg(db()));
    const inv = (id: string, status: string) => db().collection('invites').doc(id).set({
      role: 'trainee', invitedBy: t, orgId, modules: both, status, tokenHash: 'x',
      accessExpiresAt: AdminTimestamp.fromMillis(Date.now() + 30 * DAY), linkExpiresAt: AdminTimestamp.fromMillis(Date.now() + DAY), createdAt: AdminTimestamp.now(),
    });
    const openId = `inv_open_${seq++}`, acceptedId = `inv_acc_${seq++}`;
    await inv(openId, 'open');
    await inv(acceptedId, 'accepted');

    const before = Date.now();
    const res = await a.call<Record<string, unknown>>('adminChangeRole', { uid: t, role: 'personal' });
    expect(res).toMatchObject({ clientsConverted: 2, invitesRevoked: 1, orgClosed: true });

    const tp = await profileOf(t);
    expect(tp).toMatchObject({ role: 'personal', status: 'active' });
    expect(tp!.expiresAt.toMillis()).toBe(orgEnds);
    expect(tp!.orgId).toBeUndefined();

    for (const [uid, status] of [[active, 'active'], [disabled, 'disabled']] as const) {
      const c = await profileOf(uid);
      expect(c).toMatchObject({ role: 'personal', status, trial: true, modules: both });
      expect(c!.orgId).toBeUndefined();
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
    expect((await orgOf(orgId))!.status).toBe('closed');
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
