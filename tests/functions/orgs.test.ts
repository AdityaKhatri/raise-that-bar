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

// Organization callables (ADR 0005, spec §2b and §3) against the emulators:
// the admin's (create, update, close, migrate), the manager's (update, coach
// roles, removing a coach) and a coach's own (leaveOrg).

const PROJECT = 'demo-raise-that-bar';
const HOST = '127.0.0.1';
const DAY = 24 * 60 * 60 * 1000;

let admin: AdminApp;
const apps: FirebaseApp[] = [];
let seq = 0;

const adb = () => getAdminDb(admin);

async function user(profile: Record<string, unknown> | null = null) {
  const email = `o${Date.now()}_${seq++}@example.com`;
  const password = 'password123';
  const name = `User ${seq}`;
  const u = await getAdminAuth(admin).createUser({ email, password, emailVerified: true, displayName: name });
  if (profile) {
    await adb().collection('users').doc(u.uid).set({ email, displayName: name, source: 'invite', createdAt: Timestamp.now(), ...profile });
  }
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, `org${seq++}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${HOST}:9099`, { disableWarnings: true });
  const functions = getFunctions(app, 'europe-west1');
  connectFunctionsEmulator(functions, HOST, 5001);
  await signInWithEmailAndPassword(auth, email, password);
  const call = <T = Record<string, unknown>>(fn: string, data: unknown = {}) =>
    httpsCallable<unknown, T>(functions, fn)(data).then(r => r.data);
  return { uid: u.uid, email, name, call };
}

const adminUser = () => user({ role: 'admin', status: 'active', expiresAt: null, modules: both });

/** A profile written straight (no sign-in), for members who only need to exist. */
async function seedProfile(profile: Record<string, unknown>) {
  const ref = adb().collection('users').doc();
  await ref.set({ email: `${ref.id}@example.com`, displayName: `Name ${ref.id}`, source: 'invite', createdAt: Timestamp.now(), ...profile });
  return ref.id;
}

async function expectCode(p: Promise<unknown>, code: string, message?: RegExp) {
  const err = await p.then(() => null, (e: { code?: string; message?: string }) => e);
  expect(err?.code).toBe(`functions/${code}`);
  if (message) expect(err?.message).toMatch(message);
}

const profileOf = (uid: string) => adb().collection('users').doc(uid).get().then(s => s.data());
const orgOf = (id: string) => adb().collection('orgs').doc(id).get().then(s => s.data());
const inviteOf = (id: string) => adb().collection('invites').doc(id).get().then(s => s.data());

async function seedInvite(fields: Record<string, unknown>) {
  const ref = adb().collection('invites').doc();
  await ref.set({
    status: 'open', tokenHash: 'x', modules: both, createdAt: Timestamp.now(),
    accessExpiresAt: Timestamp.fromMillis(inFuture(30)), linkExpiresAt: Timestamp.fromMillis(inFuture(1)),
    ...fields,
  });
  return ref.id;
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

beforeAll(() => {
  admin = initAdmin({ projectId: PROJECT }, 'orgs-test');
});

afterAll(async () => {
  await Promise.all(apps.map(a => deleteApp(a)));
  await deleteAdminApp(admin);
});

describe('adminCreateOrg', () => {
  it('creates an active org with the given plan and limits', async () => {
    const a = await adminUser();
    const expiresAt = inFuture(90);
    const { orgId } = await a.call<{ orgId: string }>('adminCreateOrg', {
      name: '  Lift Club ', expiresAt, planModules: both, seatLimit: 8, coachLimit: 2,
      contactName: 'Mina', contactEmail: 'mina@example.com', contactPhone: '+977 1', logo: PNG,
    });
    const o = await orgOf(orgId);
    expect(o).toMatchObject({
      name: 'Lift Club', status: 'active', planModules: both, seatLimit: 8, coachLimit: 2,
      contactName: 'Mina', contactEmail: 'mina@example.com', contactPhone: '+977 1', logo: PNG, createdBy: a.uid,
    });
    expect(o!.expiresAt.toMillis()).toBe(expiresAt);
  });

  it('is for admins only, and validates every field', async () => {
    const a = await adminUser();
    const base = { name: 'X', expiresAt: inFuture(30), planModules: both, seatLimit: 1, coachLimit: 1 };
    const orgId = await seedOrg(adb());
    const manager = await user(coachProfile(orgId));
    await expectCode(manager.call('adminCreateOrg', base), 'permission-denied');
    await expectCode(a.call('adminCreateOrg', { ...base, name: '' }), 'invalid-argument');
    await expectCode(a.call('adminCreateOrg', { ...base, coachLimit: 0 }), 'invalid-argument');
    await expectCode(a.call('adminCreateOrg', { ...base, planModules: { workout: false, nutrition: false } }), 'invalid-argument');
    await expectCode(a.call('adminCreateOrg', { ...base, contactEmail: 'not-an-email' }), 'invalid-argument');
    await expectCode(a.call('adminCreateOrg', { ...base, logo: 'data:image/svg+xml;base64,PHN2Zz4=' }), 'invalid-argument');
  });

  it('sets the nutrients its clients see by default, when given', async () => {
    const a = await adminUser();
    const base = { name: 'Macro Club', expiresAt: inFuture(30), planModules: both, seatLimit: 1, coachLimit: 1 };
    const nutrients = { protein: true, carbs: false, fiber: true, fat: true };
    const { orgId } = await a.call<{ orgId: string }>('adminCreateOrg', { ...base, nutrients });
    expect((await orgOf(orgId))!.nutrients).toEqual(nutrients);
    const { orgId: plain } = await a.call<{ orgId: string }>('adminCreateOrg', base);
    expect((await orgOf(plain))!.nutrients).toBeUndefined();
    await expectCode(a.call('adminCreateOrg', { ...base, nutrients: { protein: true } }), 'invalid-argument');
  });
});

describe('adminUpdateOrg', () => {
  it('turning a module off in the plan turns it off on every client of the org', async () => {
    const a = await adminUser();
    const orgId = await seedOrg(adb(), { planModules: both });
    const coachUid = await seedProfile(coachProfile(orgId));
    const c1 = await seedProfile(clientProfile(orgId, { modules: both }));
    const c2 = await seedProfile(clientProfile(orgId, { modules: { workout: false, nutrition: true } }));
    const other = await seedProfile(clientProfile(await seedOrg(adb(), { planModules: both }), { modules: both }));

    const res = await a.call<{ org: Record<string, unknown>; clientsUpdated: number }>('adminUpdateOrg', {
      orgId, planModules: { workout: true, nutrition: false }, seatLimit: 9,
    });
    expect(res.clientsUpdated).toBe(2);
    expect(res.org).toMatchObject({ id: orgId, planModules: { workout: true, nutrition: false }, seatLimit: 9 });
    expect((await profileOf(c1))!.modules).toEqual({ workout: true, nutrition: false });
    expect((await profileOf(c2))!.modules).toEqual({ workout: false, nutrition: false });
    expect((await profileOf(other))!.modules).toEqual(both);
    // A coach's own modules are not the plan's toggle.
    expect((await profileOf(coachUid))!.modules).toEqual(both);
  });

  it('turning a module on, or changing other fields, leaves clients alone', async () => {
    const a = await adminUser();
    const orgId = await seedOrg(adb());
    const c = await seedProfile(clientProfile(orgId));
    const until = inFuture(200);
    const res = await a.call<{ clientsUpdated: number }>('adminUpdateOrg', { orgId, planModules: both, expiresAt: until, name: 'Renamed' });
    expect(res.clientsUpdated).toBe(0);
    expect((await profileOf(c))!.modules).toEqual({ workout: true, nutrition: false });
    const o = await orgOf(orgId);
    expect(o).toMatchObject({ name: 'Renamed', planModules: both });
    expect(o!.expiresAt.toMillis()).toBe(until);
  });

  it('sets status active or disabled only, and refuses a closed or missing org', async () => {
    const a = await adminUser();
    const orgId = await seedOrg(adb());
    await a.call('adminUpdateOrg', { orgId, status: 'disabled' });
    expect((await orgOf(orgId))!.status).toBe('disabled');
    await a.call('adminUpdateOrg', { orgId, status: 'active' });
    expect((await orgOf(orgId))!.status).toBe('active');
    await expectCode(a.call('adminUpdateOrg', { orgId, status: 'closed' }), 'invalid-argument', /adminCloseOrg/);
    await expectCode(a.call('adminUpdateOrg', { orgId }), 'invalid-argument', /Nothing/);
    const closed = await seedOrg(adb(), { status: 'closed' });
    await expectCode(a.call('adminUpdateOrg', { orgId: closed, name: 'Y' }), 'failed-precondition');
    await expectCode(a.call('adminUpdateOrg', { orgId: 'missing', name: 'Y' }), 'not-found');
    const manager = await user(coachProfile(orgId));
    await expectCode(manager.call('adminUpdateOrg', { orgId, seatLimit: 50 }), 'permission-denied');
  });

  it('changes the org\'s default nutrients, leaving clients\' own alone', async () => {
    const a = await adminUser();
    const orgId = await seedOrg(adb());
    const own = { protein: true, carbs: true, fiber: false, fat: false };
    const c = await seedProfile(clientProfile(orgId, { nutrients: own }));
    const nutrients = { protein: true, carbs: true, fiber: true, fat: true };
    const res = await a.call<{ org: Record<string, unknown> }>('adminUpdateOrg', { orgId, nutrients });
    expect(res.org).toMatchObject({ nutrients });
    expect((await orgOf(orgId))!.nutrients).toEqual(nutrients);
    expect((await profileOf(c))!.nutrients).toEqual(own);
    await expectCode(a.call('adminUpdateOrg', { orgId, nutrients: { ...nutrients, fat: 1 } }), 'invalid-argument');
    const manager = await user(coachProfile(orgId));
    await expectCode(manager.call('orgUpdate', { nutrients }), 'invalid-argument');
  });
});

describe('adminCloseOrg', () => {
  it('coaches become personal users with the org\'s end date, clients start a 7-day trial, open invites are revoked', async () => {
    const a = await adminUser();
    const ends = inFuture(45);
    const orgId = await seedOrg(adb(), { expiresAt: Timestamp.fromMillis(ends) });
    const manager = await seedProfile(coachProfile(orgId));
    const second = await seedProfile(coachProfile(orgId, { orgRole: 'coach', status: 'disabled' }));
    const c = await seedProfile(clientProfile(orgId, { leadCoachId: manager, leadCoachName: 'M', targetsSetBy: 'trainer' }));
    const open = await seedInvite({ role: 'trainee', orgId, invitedBy: manager });
    const coachInvite = await seedInvite({ role: 'trainer', orgRole: 'coach', orgId, invitedBy: manager });
    const before = Date.now();

    const res = await a.call('adminCloseOrg', { orgId });
    expect(res).toEqual({ coachesConverted: 2, clientsConverted: 1, invitesRevoked: 2 });

    for (const [uid, status] of [[manager, 'active'], [second, 'disabled']] as const) {
      const p = await profileOf(uid);
      expect(p).toMatchObject({ role: 'personal', status });
      expect(p!.expiresAt.toMillis()).toBe(ends);
      expect(p!.orgId).toBeUndefined();
      expect(p!.orgRole).toBeUndefined();
    }
    const cp = await profileOf(c);
    expect(cp).toMatchObject({ role: 'personal', status: 'active', trial: true, modules: both });
    for (const f of ['orgId', 'leadCoachId', 'leadCoachName', 'targetsSetBy']) expect(cp![f]).toBeUndefined();
    expect(cp!.expiresAt.toMillis() - before).toBeGreaterThanOrEqual(7 * DAY - 5000);
    expect(cp!.expiresAt.toMillis() - before).toBeLessThanOrEqual(7 * DAY + 60000);
    expect((await inviteOf(open))!.status).toBe('revoked');
    expect((await inviteOf(coachInvite))!.status).toBe('revoked');
    expect((await orgOf(orgId))!.status).toBe('closed');

    await expectCode(a.call('adminCloseOrg', { orgId }), 'failed-precondition', /already closed/);
    await expectCode(a.call('adminCloseOrg', { orgId: 'missing' }), 'not-found');
  });

  it('is for admins only', async () => {
    const orgId = await seedOrg(adb());
    const manager = await user(coachProfile(orgId));
    await expectCode(manager.call('adminCloseOrg', { orgId }), 'permission-denied');
    expect((await orgOf(orgId))!.status).toBe('active');
  });
});

describe('adminMigrateOrgs', () => {
  it('moves each trainer from before organizations into an org of one, with clients and invites; a second run does nothing', async () => {
    const a = await adminUser();
    const tEnds = inFuture(80);
    const t = await seedProfile({
      role: 'trainer', status: 'active', displayName: 'Old Trainer', expiresAt: Timestamp.fromMillis(tEnds),
      modules: both, planModules: { workout: true, nutrition: false }, seatLimit: 5,
    });
    const c = await seedProfile({
      role: 'trainee', status: 'active', expiresAt: Timestamp.fromMillis(inFuture(20)), modules: { workout: true, nutrition: false },
      trainerId: t, trainerName: 'Old Trainer', trainerStatus: 'active', trainerExpiresAt: Timestamp.fromMillis(tEnds),
      trainerPlanModules: { workout: true, nutrition: false }, targetsSetBy: 'trainer',
    });
    const clientInvite = await seedInvite({ role: 'trainee', trainerId: t, invitedBy: t });
    const usedInvite = await seedInvite({ role: 'trainee', trainerId: t, invitedBy: t, status: 'accepted' });
    const orphan = await seedInvite({ role: 'trainer', invitedBy: a.uid, planModules: both, seatLimit: 2 });
    const already = await seedProfile(coachProfile(await seedOrg(adb())));

    const res = await a.call<Record<string, number>>('adminMigrateOrgs');
    // Other test files may leave trainers from before organizations behind: at least ours moved.
    expect(res.orgsCreated).toBeGreaterThanOrEqual(1);
    expect(res.coachesMoved).toBe(res.orgsCreated);
    expect(res.clientsMoved).toBeGreaterThanOrEqual(1);
    expect(res.invitesUpdated).toBeGreaterThanOrEqual(1);
    expect(res.invitesRevoked).toBeGreaterThanOrEqual(1);

    const tp = await profileOf(t);
    expect(tp).toMatchObject({ role: 'trainer', status: 'active', orgRole: 'manager', expiresAt: null, modules: both });
    expect(tp!.planModules).toBeUndefined();
    expect(tp!.seatLimit).toBeUndefined();
    const orgId = tp!.orgId as string;
    const o = await orgOf(orgId);
    expect(o).toMatchObject({
      name: 'Old Trainer', status: 'active', planModules: { workout: true, nutrition: false }, seatLimit: 5, coachLimit: 1, createdBy: a.uid,
    });
    expect(o!.expiresAt.toMillis()).toBe(tEnds);

    const cp = await profileOf(c);
    expect(cp).toMatchObject({ role: 'trainee', orgId, leadCoachId: t, leadCoachName: 'Old Trainer', targetsSetBy: 'trainer' });
    for (const f of LEGACY_FIELDS) expect(cp![f]).toBeUndefined();

    expect(await inviteOf(clientInvite)).toMatchObject({ status: 'open', orgId, invitedByName: 'Old Trainer' });
    expect((await inviteOf(usedInvite))!.orgId).toBeUndefined();
    expect((await inviteOf(orphan))!.status).toBe('revoked');
    expect((await profileOf(already))!.orgId).toBeTruthy();

    const again = await a.call<Record<string, number>>('adminMigrateOrgs');
    expect(again).toEqual({ orgsCreated: 0, coachesMoved: 0, clientsMoved: 0, invitesUpdated: 0, invitesRevoked: 0 });
    expect((await profileOf(t))!.orgId).toBe(orgId);
  });

  it('a disabled trainer\'s org starts disabled', async () => {
    const a = await adminUser();
    const t = await seedProfile({
      role: 'trainer', status: 'disabled', expiresAt: Timestamp.fromMillis(inFuture(10)), modules: both, planModules: both, seatLimit: 1,
    });
    await a.call('adminMigrateOrgs');
    const tp = await profileOf(t);
    expect(tp).toMatchObject({ status: 'disabled', orgRole: 'manager' });
    expect((await orgOf(tp!.orgId))!.status).toBe('disabled');
  });

  it('is for admins only', async () => {
    const u = await user({ role: 'personal', status: 'active', expiresAt: Timestamp.fromMillis(inFuture(5)), modules: both });
    await expectCode(u.call('adminMigrateOrgs'), 'permission-denied');
  });
});

describe('orgUpdate', () => {
  it('a manager changes their org\'s name, contact and logo', async () => {
    const orgId = await seedOrg(adb());
    const m = await user(coachProfile(orgId));
    const res = await m.call<{ org: Record<string, unknown> }>('orgUpdate', {
      name: 'New name', contactName: 'Mina', contactEmail: 'team@example.com', contactPhone: '123', logo: PNG,
    });
    expect(res.org).toMatchObject({ id: orgId, name: 'New name', logo: PNG });
    expect(await orgOf(orgId)).toMatchObject({ name: 'New name', contactName: 'Mina', contactEmail: 'team@example.com', contactPhone: '123', logo: PNG });
    await m.call('orgUpdate', { logo: null });
    expect((await orgOf(orgId))!.logo).toBeNull();
  });

  it('validates the logo: PNG, JPEG or WebP as a data URL, at most 150,000 characters', async () => {
    const orgId = await seedOrg(adb());
    const m = await user(coachProfile(orgId));
    await m.call('orgUpdate', { logo: 'data:image/jpeg;base64,/9j/4AAQ' });
    await m.call('orgUpdate', { logo: 'data:image/webp;base64,UklGRg==' });
    for (const logo of [
      'data:image/svg+xml;base64,PHN2Zz4=',
      'https://example.com/logo.png',
      'data:image/png;base64,<script>',
      `data:image/png;base64,${'A'.repeat(150_000)}`,
      42,
    ]) {
      await expectCode(m.call('orgUpdate', { logo }), 'invalid-argument', /logo/);
    }
    expect((await orgOf(orgId))!.logo).toBe('data:image/webp;base64,UklGRg==');
  });

  it('only a manager of the org, or the admin naming it; nothing for a closed org', async () => {
    const orgId = await seedOrg(adb());
    const coach = await user(coachProfile(orgId, { orgRole: 'coach' }));
    const client = await user(clientProfile(orgId));
    await expectCode(coach.call('orgUpdate', { name: 'X' }), 'permission-denied');
    await expectCode(client.call('orgUpdate', { name: 'X' }), 'permission-denied');
    const a = await adminUser();
    await a.call('orgUpdate', { orgId, name: 'By admin' });
    expect((await orgOf(orgId))!.name).toBe('By admin');
    await expectCode(a.call('orgUpdate', { name: 'X' }), 'invalid-argument');
    await expectCode(a.call('orgUpdate', { orgId }), 'invalid-argument', /Nothing/);
    const closed = await seedOrg(adb(), { status: 'closed' });
    await expectCode(a.call('orgUpdate', { orgId: closed, name: 'X' }), 'failed-precondition');
  });

  it('a manager can still edit while the subscription has ended, not once disabled themselves', async () => {
    const orgId = await seedOrg(adb(), { expiresAt: Timestamp.fromMillis(Date.now() - DAY) });
    const m = await user(coachProfile(orgId));
    await m.call('orgUpdate', { name: 'Still mine' });
    const off = await user(coachProfile(await seedOrg(adb()), { status: 'disabled' }));
    await expectCode(off.call('orgUpdate', { name: 'X' }), 'permission-denied');
  });
});

describe('orgSetCoachRole', () => {
  it('a manager makes a coach a manager and back, keeping at least one manager', async () => {
    const orgId = await seedOrg(adb());
    const m = await user(coachProfile(orgId));
    const c = await seedProfile(coachProfile(orgId, { orgRole: 'coach' }));
    await m.call('orgSetCoachRole', { uid: c, orgRole: 'manager' });
    expect((await profileOf(c))!.orgRole).toBe('manager');
    await m.call('orgSetCoachRole', { uid: m.uid, orgRole: 'coach' });
    expect((await profileOf(m.uid))!.orgRole).toBe('coach');
    // m is a coach now: no longer allowed.
    await expectCode(m.call('orgSetCoachRole', { uid: c, orgRole: 'coach' }), 'permission-denied');
  });

  it('refuses leaving the org without a manager, members of another org and bad input', async () => {
    const orgId = await seedOrg(adb());
    const m = await user(coachProfile(orgId));
    await expectCode(m.call('orgSetCoachRole', { uid: m.uid, orgRole: 'coach' }), 'failed-precondition', /another manager/);
    const elsewhere = await seedProfile(coachProfile(await seedOrg(adb()), { orgRole: 'coach' }));
    await expectCode(m.call('orgSetCoachRole', { uid: elsewhere, orgRole: 'manager' }), 'not-found');
    const client = await seedProfile(clientProfile(orgId));
    await expectCode(m.call('orgSetCoachRole', { uid: client, orgRole: 'manager' }), 'not-found');
    await expectCode(m.call('orgSetCoachRole', { uid: m.uid, orgRole: 'owner' }), 'invalid-argument');
    expect((await profileOf(elsewhere))!.orgRole).toBe('coach');
  });

  it('the admin may set roles in any org', async () => {
    const orgId = await seedOrg(adb());
    const c = await seedProfile(coachProfile(orgId, { orgRole: 'coach' }));
    const a = await adminUser();
    await a.call('orgSetCoachRole', { orgId, uid: c, orgRole: 'manager' });
    expect((await profileOf(c))!.orgRole).toBe('manager');
  });
});

describe('orgRemoveCoach and leaveOrg', () => {
  it('a manager removes a coach: a pending personal user with the org\'s end date; their clients lose them as lead coach', async () => {
    const ends = inFuture(70);
    const orgId = await seedOrg(adb(), { expiresAt: Timestamp.fromMillis(ends) });
    const m = await user(coachProfile(orgId));
    const c = await seedProfile(coachProfile(orgId, { orgRole: 'coach' }));
    const led = await seedProfile(clientProfile(orgId, { leadCoachId: c, leadCoachName: 'C' }));
    const ledByM = await seedProfile(clientProfile(orgId, { leadCoachId: m.uid, leadCoachName: m.name }));
    await m.call('orgRemoveCoach', { uid: c });
    const p = await profileOf(c);
    expect(p).toMatchObject({ role: 'personal', status: 'pending' });
    expect(p!.expiresAt.toMillis()).toBe(ends);
    expect(p!.orgId).toBeUndefined();
    expect(p!.orgRole).toBeUndefined();
    const lp = await profileOf(led);
    expect(lp).toMatchObject({ role: 'trainee', orgId });
    expect(lp!.leadCoachId).toBeUndefined();
    expect(lp!.leadCoachName).toBeUndefined();
    expect((await profileOf(ledByM))!.leadCoachId).toBe(m.uid);
  });

  it('refuses the last coach, the only manager with coaches left, a non-manager and another org\'s coach', async () => {
    const orgId = await seedOrg(adb());
    const m = await user(coachProfile(orgId));
    await expectCode(m.call('orgRemoveCoach', { uid: m.uid }), 'failed-precondition', /last coach/);
    const c = await user(coachProfile(orgId, { orgRole: 'coach' }));
    await expectCode(m.call('orgRemoveCoach', { uid: m.uid }), 'failed-precondition', /another manager/);
    await expectCode(c.call('orgRemoveCoach', { uid: m.uid }), 'permission-denied');
    const elsewhere = await seedProfile(coachProfile(await seedOrg(adb())));
    await expectCode(m.call('orgRemoveCoach', { uid: elsewhere }), 'not-found');
    expect((await profileOf(elsewhere))!.role).toBe('trainer');
  });

  it('a coach leaves on their own, with the same limits', async () => {
    const orgId = await seedOrg(adb());
    const m = await user(coachProfile(orgId));
    const c = await user(coachProfile(orgId, { orgRole: 'coach' }));
    await expectCode(m.call('leaveOrg'), 'failed-precondition', /another manager/);
    await c.call('leaveOrg');
    expect(await profileOf(c.uid)).toMatchObject({ role: 'personal', status: 'pending' });
    await expectCode(m.call('leaveOrg'), 'failed-precondition', /last coach/);
    await expectCode(c.call('leaveOrg'), 'permission-denied');
  });

  it('leaving works after the subscription ended, not from a closed org', async () => {
    const orgId = await seedOrg(adb(), { expiresAt: Timestamp.fromMillis(Date.now() - DAY) });
    await seedProfile(coachProfile(orgId));
    const c = await user(coachProfile(orgId, { orgRole: 'coach' }));
    await c.call('leaveOrg');
    expect((await profileOf(c.uid))!.role).toBe('personal');
    const closed = await seedOrg(adb(), { status: 'closed' });
    await seedProfile(coachProfile(closed));
    const d = await user(coachProfile(closed, { orgRole: 'coach' }));
    await expectCode(d.call('leaveOrg'), 'failed-precondition', /closed/);
  });
});
