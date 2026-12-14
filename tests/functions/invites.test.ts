import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initializeApp as initAdmin, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import type { App as AdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminDb, Timestamp } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';

// Invite callables (spec §3, Phase 4), against the emulators.

const PROJECT = 'demo-raise-that-bar';
const HOST = '127.0.0.1';
const DAY = 24 * 60 * 60 * 1000;
const both = { workout: true, nutrition: true };

let admin: AdminApp;
const apps: FirebaseApp[] = [];
let seq = 0;

const adb = () => getAdminDb(admin);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const inFuture = (days: number) => Date.now() + days * DAY;

type ProfileSeed = Record<string, unknown> | null;

async function user(profile: ProfileSeed = null, verified = true) {
  const email = `i${Date.now()}_${seq++}@example.com`;
  const password = 'password123';
  const u = await getAdminAuth(admin).createUser({ email, password, emailVerified: verified, displayName: `User ${seq}` });
  if (profile) {
    await adb().collection('users').doc(u.uid).set({
      email, displayName: `User ${seq}`, source: 'self-signup', createdAt: Timestamp.now(), ...profile,
    });
  }
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, `inv${seq++}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${HOST}:9099`, { disableWarnings: true });
  const functions = getFunctions(app, 'europe-west1');
  connectFunctionsEmulator(functions, HOST, 5001);
  await signInWithEmailAndPassword(auth, email, password);
  const call = <T = Record<string, unknown>>(name: string, data: unknown = {}) =>
    httpsCallable<unknown, T>(functions, name)(data).then(r => r.data);
  return { uid: u.uid, email, call };
}

const adminProfile = { role: 'admin', status: 'active', expiresAt: null, modules: both };
const trainerProfile = (extra: Record<string, unknown> = {}) => ({
  role: 'trainer', status: 'active', expiresAt: Timestamp.fromMillis(inFuture(60)), modules: both,
  planModules: both, seatLimit: 2, ...extra,
});
const personal = (extra: Record<string, unknown> = {}) => ({
  role: 'personal', status: 'active', expiresAt: Timestamp.fromMillis(inFuture(10)), modules: both, ...extra,
});

async function expectCode(p: Promise<unknown>, code: string, message?: RegExp) {
  const err = await p.then(() => null, (e: { code?: string; message?: string }) => e);
  expect(err?.code).toBe(`functions/${code}`);
  if (message) expect(err?.message).toMatch(message);
}

const profileOf = (uid: string) => adb().collection('users').doc(uid).get().then(s => s.data());
const inviteOf = (id: string) => adb().collection('invites').doc(id).get().then(s => s.data());

beforeAll(() => {
  admin = initAdmin({ projectId: PROJECT }, 'invites-test');
});

afterAll(async () => {
  await Promise.all(apps.map(a => deleteApp(a)));
  await deleteAdminApp(admin);
});

describe('adminInvite', () => {
  it('rejects non-admins', async () => {
    const t = await user(trainerProfile());
    await expectCode(t.call('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both }), 'permission-denied');
  });

  it('creates a trainer invite and stores only the token hash', async () => {
    const a = await user(adminProfile);
    const r = await a.call<{ inviteId: string; token: string; linkExpiresAt: number }>('adminInvite', {
      role: 'trainer', accessExpiresAt: inFuture(90), planModules: both, seatLimit: 5,
    });
    expect(r.token.length).toBeGreaterThanOrEqual(40);
    const inv = await inviteOf(r.inviteId);
    expect(inv).toMatchObject({ role: 'trainer', status: 'open', invitedBy: a.uid, planModules: both, modules: both, seatLimit: 5 });
    expect(inv?.tokenHash).toBe(sha256(r.token));
    expect(JSON.stringify(inv)).not.toContain(r.token);
    expect(r.linkExpiresAt).toBeGreaterThan(inFuture(6.9));
    expect(r.linkExpiresAt).toBeLessThan(inFuture(7.1));
  });

  it('validates input', async () => {
    const a = await user(adminProfile);
    await expectCode(a.call('adminInvite', { role: 'trainee', accessExpiresAt: inFuture(30), modules: both }), 'invalid-argument');
    await expectCode(a.call('adminInvite', { role: 'personal', accessExpiresAt: Date.now() - DAY, modules: both }), 'invalid-argument');
    await expectCode(a.call('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both, seatLimit: 3 }), 'invalid-argument');
    await expectCode(a.call('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both, linkDays: 99 }), 'invalid-argument');
  });
});

describe('previewInvite', () => {
  it('shows the inviter, role, modules and expiry', async () => {
    const a = await user(adminProfile);
    const r = await a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: { workout: true, nutrition: false } });
    const u = await user();
    const p = await u.call('previewInvite', { inviteId: r.inviteId, token: r.token });
    expect(p).toMatchObject({ role: 'personal', inviterRole: 'admin', modules: { workout: true, nutrition: false } });
    expect(p.inviterName).toBeTruthy();
  });

  it('a wrong token and an unknown id look the same', async () => {
    const a = await user(adminProfile);
    const r = await a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both });
    const u = await user();
    await expectCode(u.call('previewInvite', { inviteId: r.inviteId, token: 'x'.repeat(43) }), 'not-found');
    await expectCode(u.call('previewInvite', { inviteId: 'Nope0000000000000000', token: r.token }), 'not-found');
  });

  it('needs a signed-in user with a verified email', async () => {
    const a = await user(adminProfile);
    const r = await a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both });
    const u = await user(null, false);
    await expectCode(u.call('previewInvite', r), 'permission-denied');
  });
});

describe('acceptInvite', () => {
  it('a new user accepts a trainer invite and becomes an active trainer', async () => {
    const a = await user(adminProfile);
    const r = await a.call<{ inviteId: string; token: string }>('adminInvite', {
      role: 'trainer', accessExpiresAt: inFuture(90), planModules: both, seatLimit: 4,
    });
    const u = await user();
    expect(await u.call('acceptInvite', r)).toEqual({ role: 'trainer' });
    expect(await profileOf(u.uid)).toMatchObject({
      role: 'trainer', status: 'active', planModules: both, seatLimit: 4, source: 'invite', approvedBy: a.uid, email: u.email,
    });
    expect(await inviteOf(r.inviteId)).toMatchObject({ status: 'accepted', acceptedBy: u.uid, acceptedEmail: u.email });
  });

  it('an invite works once', async () => {
    const a = await user(adminProfile);
    const r = await a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both });
    await (await user()).call('acceptInvite', r);
    await expectCode((await user()).call('acceptInvite', r), 'failed-precondition', /already been used/);
  });

  it('an expired link is refused', async () => {
    const a = await user(adminProfile);
    const r = await a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both });
    await adb().collection('invites').doc(r.inviteId).update({ linkExpiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await expectCode((await user()).call('acceptInvite', r), 'failed-precondition', /expired/);
  });

  it('a pending self-signup accepts a personal invite and becomes active', async () => {
    const a = await user(adminProfile);
    const r = await a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both });
    const u = await user({ role: 'personal', status: 'pending', expiresAt: null, modules: { workout: false, nutrition: false } });
    await u.call('acceptInvite', r);
    expect(await profileOf(u.uid)).toMatchObject({ role: 'personal', status: 'active', modules: both, source: 'self-signup' });
  });

  it('a personal invite never shortens access the user already has', async () => {
    const a = await user(adminProfile);
    const r = await a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(5), modules: both });
    const long = Timestamp.fromMillis(inFuture(100));
    const u = await user(personal({ expiresAt: long }));
    await u.call('acceptInvite', r);
    expect((await profileOf(u.uid))?.expiresAt.toMillis()).toBe(long.toMillis());
  });

  it('admins, trainers and disabled accounts cannot accept', async () => {
    const a = await user(adminProfile);
    const mk = () => a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both });
    await expectCode((await user(adminProfile)).call('acceptInvite', await mk()), 'failed-precondition');
    await expectCode((await user(trainerProfile())).call('acceptInvite', await mk()), 'failed-precondition');
    await expectCode((await user(personal({ status: 'disabled' }))).call('acceptInvite', await mk()), 'failed-precondition');
  });
});

describe('trainer invites', () => {
  it('only an active trainer can invite', async () => {
    await expectCode((await user(personal())).call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }), 'permission-denied');
    const expired = await user(trainerProfile({ expiresAt: Timestamp.fromMillis(Date.now() - DAY) }));
    await expectCode(expired.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }), 'permission-denied');
  });

  it('modules must be in the trainer\'s plan, and access may not outrun the trainer', async () => {
    const t = await user(trainerProfile({ planModules: { workout: true, nutrition: false } }));
    await expectCode(t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }), 'invalid-argument', /plan/);
    await expectCode(t.call('trainerInvite', { modules: { workout: true, nutrition: false }, accessExpiresAt: inFuture(120) }), 'invalid-argument', /past your own/);
  });

  it('open invites count against the seat limit', async () => {
    const t = await user(trainerProfile({ seatLimit: 1 }));
    await t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await expectCode(t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }), 'resource-exhausted');
  });

  it('accepting an invite ends a free trial', async () => {
    const t = await user(trainerProfile());
    const r = await t.call<{ inviteId: string; token: string }>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    const u = await user(personal({ trial: true, expiresAt: Timestamp.fromMillis(inFuture(10)) }));
    await u.call('acceptInvite', r);
    const p = await profileOf(u.uid);
    expect(p).toMatchObject({ role: 'trainee', trainerId: t.uid });
    expect(p?.trial).toBeUndefined();
  });

  it('a personal user accepts and becomes the trainer\'s trainee', async () => {
    const t = await user(trainerProfile());
    const r = await t.call<{ inviteId: string; token: string }>('trainerInvite', { modules: { workout: true, nutrition: false }, accessExpiresAt: inFuture(30) });
    expect(await inviteOf(r.inviteId)).toMatchObject({ role: 'trainee', trainerId: t.uid, invitedBy: t.uid });
    const u = await user(personal());
    expect((await u.call('previewInvite', r)).inviterRole).toBe('trainer');
    await u.call('acceptInvite', r);
    const p = await profileOf(u.uid);
    const tp = await profileOf(t.uid);
    expect(p).toMatchObject({
      role: 'trainee', status: 'active', trainerId: t.uid, trainerStatus: 'active', trainerName: tp?.displayName,
      trainerPlanModules: both, modules: { workout: true, nutrition: false }, targetsSetBy: 'self',
    });
    expect(p?.trainerExpiresAt.toMillis()).toBe(tp?.expiresAt.toMillis());
  });

  it('a trainee cannot accept a second trainer\'s invite', async () => {
    const t1 = await user(trainerProfile());
    const t2 = await user(trainerProfile());
    const u = await user(personal());
    await u.call('acceptInvite', await t1.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }));
    const r2 = await t2.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await expectCode(u.call('acceptInvite', r2), 'failed-precondition', /already train/);
  });

  it('accepting re-checks the trainer: an expired trainer\'s invite is refused', async () => {
    const t = await user(trainerProfile());
    const r = await t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await adb().collection('users').doc(t.uid).update({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await expectCode((await user()).call('acceptInvite', r), 'failed-precondition', /not active/);
  });

  it('accepting re-checks seats against active trainees', async () => {
    const t = await user(trainerProfile({ seatLimit: 2 }));
    const r1 = await t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    const r2 = await t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await adb().collection('users').doc(t.uid).update({ seatLimit: 1 });
    await (await user()).call('acceptInvite', r1);
    await expectCode((await user()).call('acceptInvite', r2), 'resource-exhausted');
  });
});

describe('revoking and declining', () => {
  it('a trainer revokes their own open invite, which then cannot be used', async () => {
    const t = await user(trainerProfile());
    const r = await t.call<{ inviteId: string; token: string }>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await t.call('trainerRevokeInvite', { inviteId: r.inviteId });
    expect((await inviteOf(r.inviteId))?.status).toBe('revoked');
    await expectCode((await user()).call('acceptInvite', r), 'failed-precondition', /revoked/);
  });

  it('a trainer cannot revoke another trainer\'s invite', async () => {
    const t1 = await user(trainerProfile());
    const t2 = await user(trainerProfile());
    const r = await t1.call<{ inviteId: string }>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await expectCode(t2.call('trainerRevokeInvite', { inviteId: r.inviteId }), 'not-found');
  });

  it('an admin revokes any open invite, but not a used one', async () => {
    const a = await user(adminProfile);
    const t = await user(trainerProfile());
    const r = await t.call<{ inviteId: string; token: string }>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await a.call('adminRevokeInvite', { inviteId: r.inviteId });
    expect((await inviteOf(r.inviteId))?.status).toBe('revoked');
    const r2 = await a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both });
    await (await user()).call('acceptInvite', r2);
    await expectCode(a.call('adminRevokeInvite', { inviteId: r2.inviteId }), 'failed-precondition');
  });

  it('declining closes the invite without touching the profile', async () => {
    const a = await user(adminProfile);
    const r = await a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both });
    const u = await user();
    await u.call('declineInvite', r);
    expect((await inviteOf(r.inviteId))?.status).toBe('declined');
    expect(await profileOf(u.uid)).toBeUndefined();
  });
});

describe('invites by email (listMyInvites)', () => {
  type Listed = { invites: { inviteId: string; role: string; inviterName: string; modules: unknown }[] };
  const traineeInvite = (t: { call: <T>(n: string, d?: unknown) => Promise<T> }, emailHint?: string) =>
    t.call<{ inviteId: string; token: string }>('trainerInvite', {
      modules: { workout: true, nutrition: false }, accessExpiresAt: inFuture(30), ...(emailHint ? { emailHint } : {}),
    });

  it('lists the open invites addressed to the caller, who accepts one without the token', async () => {
    const t = await user(trainerProfile({ seatLimit: 5 }));
    const u = await user({ role: 'personal', status: 'pending', expiresAt: null, modules: both });
    const mine = await traineeInvite(t, u.email.toUpperCase());
    await traineeInvite(t, 'someone-else@example.com');
    await traineeInvite(t);

    const listed = await u.call<Listed>('listMyInvites');
    expect(listed.invites.map(i => i.inviteId)).toEqual([mine.inviteId]);
    expect(listed.invites[0]).toMatchObject({ role: 'trainee', modules: { workout: true, nutrition: false } });

    expect((await u.call('previewInvite', { inviteId: mine.inviteId })).role).toBe('trainee');
    await u.call('acceptInvite', { inviteId: mine.inviteId });
    expect(await profileOf(u.uid)).toMatchObject({ role: 'trainee', status: 'active', trainerId: t.uid });
    expect(await inviteOf(mine.inviteId)).toMatchObject({ status: 'accepted', acceptedBy: u.uid });
    expect((await u.call<Listed>('listMyInvites')).invites).toEqual([]);
  });

  it('without the token, only the addressee can use an invite, and only one with an email', async () => {
    const t = await user(trainerProfile({ seatLimit: 5 }));
    const u = await user(personal());
    const stranger = await user(personal());
    const addressed = await traineeInvite(t, u.email);
    for (const fn of ['previewInvite', 'acceptInvite', 'declineInvite']) {
      await expectCode(stranger.call(fn, { inviteId: addressed.inviteId }), 'not-found');
    }
    expect((await stranger.call<Listed>('listMyInvites')).invites).toEqual([]);
    const linkOnly = await traineeInvite(t);
    await expectCode(u.call('acceptInvite', { inviteId: linkOnly.inviteId }), 'not-found');
    expect((await inviteOf(addressed.inviteId))?.status).toBe('open');
    expect((await inviteOf(linkOnly.inviteId))?.status).toBe('open');
  });

  it('declining by email closes the invite; expired and revoked ones are not listed', async () => {
    const t = await user(trainerProfile({ seatLimit: 5 }));
    const u = await user(personal());
    const declined = await traineeInvite(t, u.email);
    const expired = await traineeInvite(t, u.email);
    const revoked = await traineeInvite(t, u.email);
    await adb().collection('invites').doc(expired.inviteId).update({ linkExpiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await t.call('trainerRevokeInvite', { inviteId: revoked.inviteId });
    expect((await u.call<Listed>('listMyInvites')).invites.map(i => i.inviteId)).toEqual([declined.inviteId]);
    await u.call('declineInvite', { inviteId: declined.inviteId });
    expect((await inviteOf(declined.inviteId))?.status).toBe('declined');
    expect((await profileOf(u.uid))?.role).toBe('personal');
    expect((await u.call<Listed>('listMyInvites')).invites).toEqual([]);
  });
});
