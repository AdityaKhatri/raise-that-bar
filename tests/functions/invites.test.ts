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
import { coachProfile, clientProfile, seedOrg } from './orgFixtures';

// Invite callables (spec §3, Phase 4; organizations: ADR 0005), against the emulators.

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
/** An org (both modules, 2 client seats, 3 coach seats, 60 days) with these fields. */
const newOrg = (org: Record<string, unknown> = {}) => seedOrg(adb(), { planModules: both, seatLimit: 2, ...org });
/** A coach (manager by default) of a new org, or of `orgId`. */
async function coach(org: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, orgId?: string) {
  const id = orgId ?? await newOrg(org);
  return { ...(await user(coachProfile(id, extra))), orgId: id };
}
const orgOf = (id: string) => adb().collection('orgs').doc(id).get().then(s => s.data());
type Link = { inviteId: string; token: string };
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
    const t = await coach();
    await expectCode(t.call('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both }), 'permission-denied');
    await expectCode(t.call('adminInvite', { role: 'trainer', orgId: t.orgId, orgRole: 'coach' }), 'permission-denied');
  });

  it('creates a coach invite into an org and stores only the token hash', async () => {
    const a = await user(adminProfile);
    const orgId = await newOrg({ planModules: { workout: true, nutrition: false } });
    const r = await a.call<{ inviteId: string; token: string; linkExpiresAt: number }>('adminInvite', {
      role: 'trainer', orgId, orgRole: 'manager',
    });
    expect(r.token.length).toBeGreaterThanOrEqual(40);
    const inv = await inviteOf(r.inviteId);
    expect(inv).toMatchObject({
      role: 'trainer', status: 'open', invitedBy: a.uid, orgId, orgRole: 'manager', modules: { workout: true, nutrition: false },
    });
    expect(inv?.accessExpiresAt.toMillis()).toBe((await orgOf(orgId))?.expiresAt.toMillis());
    expect(inv?.tokenHash).toBe(sha256(r.token));
    expect(JSON.stringify(inv)).not.toContain(r.token);
    expect(r.linkExpiresAt).toBeGreaterThan(inFuture(6.9));
    expect(r.linkExpiresAt).toBeLessThan(inFuture(7.1));
  });

  it('a coach invite needs an org, an org role, and a free coach seat (open invites count)', async () => {
    const a = await user(adminProfile);
    await expectCode(a.call('adminInvite', { role: 'trainer', orgRole: 'coach' }), 'invalid-argument');
    await expectCode(a.call('adminInvite', { role: 'trainer', orgId: 'nope', orgRole: 'coach' }), 'not-found');
    const orgId = await newOrg({ coachLimit: 2 });
    await expectCode(a.call('adminInvite', { role: 'trainer', orgId, orgRole: 'boss' }), 'invalid-argument');
    await user(coachProfile(orgId));
    await a.call('adminInvite', { role: 'trainer', orgId, orgRole: 'coach' });
    await expectCode(a.call('adminInvite', { role: 'trainer', orgId, orgRole: 'coach' }), 'resource-exhausted');
    const ended = await newOrg({ expiresAt: Timestamp.fromMillis(Date.now() - DAY) });
    await expectCode(a.call('adminInvite', { role: 'trainer', orgId: ended, orgRole: 'coach' }), 'failed-precondition');
  });

  it('validates input', async () => {
    const a = await user(adminProfile);
    await expectCode(a.call('adminInvite', { role: 'trainee', accessExpiresAt: inFuture(30), modules: both }), 'invalid-argument');
    await expectCode(a.call('adminInvite', { role: 'personal', accessExpiresAt: Date.now() - DAY, modules: both }), 'invalid-argument');
    await expectCode(a.call('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both, linkDays: 99 }), 'invalid-argument');
  });
});

describe('orgInviteCoach', () => {
  it('a manager invites a coach; a coach of the org cannot', async () => {
    const m = await coach();
    const r = await m.call<Link>('orgInviteCoach', { orgRole: 'coach', emailHint: 'Ravi@Example.com' });
    expect(await inviteOf(r.inviteId)).toMatchObject({
      role: 'trainer', orgId: m.orgId, orgRole: 'coach', invitedBy: m.uid, emailHint: 'ravi@example.com',
      invitedByName: expect.stringMatching(/^User/),
    });
    const c = await coach({}, { orgRole: 'coach' }, m.orgId);
    await expectCode(c.call('orgInviteCoach', { orgRole: 'coach' }), 'permission-denied');
    await expectCode((await user(personal())).call('orgInviteCoach', { orgRole: 'coach' }), 'permission-denied');
  });

  it('keeps within the coach limit', async () => {
    const m = await coach({ coachLimit: 2 });
    await m.call('orgInviteCoach', { orgRole: 'coach' });
    await expectCode(m.call('orgInviteCoach', { orgRole: 'manager' }), 'resource-exhausted');
  });

  it('the admin invites a coach into a named org', async () => {
    const a = await user(adminProfile);
    const orgId = await newOrg();
    const r = await a.call<Link>('orgInviteCoach', { orgId, orgRole: 'manager' });
    expect(await inviteOf(r.inviteId)).toMatchObject({ orgId, orgRole: 'manager', invitedBy: a.uid });
  });
});

type Sent = Link & { emailed?: boolean; emailError?: string };

describe('emailing the invite (docs/spec/invite-email.md)', () => {
  it('emails it when asked and an address is given (the emulators only log it)', async () => {
    const t = await coach();
    const r = await t.call<Sent>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30), emailHint: 'asha@example.com', sendEmail: true });
    expect(r).toMatchObject({ emailed: true });
    expect(r.emailError).toBeUndefined();
    const m = await t.call<Sent>('orgInviteCoach', { orgRole: 'coach', emailHint: 'ravi@example.com', sendEmail: true });
    expect(m.emailed).toBe(true);
    const a = await user(adminProfile);
    const p = await a.call<Sent>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both, emailHint: 'p@example.com', sendEmail: true });
    expect(p.emailed).toBe(true);
  });

  it("emails a team's invite with its logo", async () => {
    const t = await coach({ logo: 'data:image/png;base64,iVBORw0KGgo=' });
    const r = await t.call<Sent>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30), emailHint: 'asha@example.com', sendEmail: true });
    expect(r.emailed).toBe(true);
  });

  it('sends nothing unless asked, and says so without an address; the invite stands', async () => {
    const t = await coach();
    const quiet = await t.call<Sent>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30), emailHint: 'asha@example.com' });
    expect(quiet.emailed).toBeUndefined();
    const none = await t.call<Sent>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30), sendEmail: true });
    expect(none).toMatchObject({ emailed: false, emailError: expect.stringMatching(/email address/) });
    expect(await inviteOf(none.inviteId)).toMatchObject({ status: 'open' });
    expect((await adb().collection('mailQuota').doc(t.uid).get()).get('count')).toBe(undefined);
  });

  it('keeps to the daily limit per inviter; admins have none', async () => {
    const t = await coach({ seatLimit: 50 });
    const today = new Date().toISOString().slice(0, 10);
    await adb().collection('mailQuota').doc(t.uid).set({ date: today, count: 29 });
    const last = await t.call<Sent>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30), emailHint: 'a@example.com', sendEmail: true });
    expect(last.emailed).toBe(true);
    const over = await t.call<Sent>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30), emailHint: 'b@example.com', sendEmail: true });
    expect(over).toMatchObject({ emailed: false, emailError: expect.stringMatching(/most invite emails/) });
    expect(await inviteOf(over.inviteId)).toMatchObject({ status: 'open' });
    // Yesterday's count does not carry over.
    await adb().collection('mailQuota').doc(t.uid).set({ date: '2000-01-01', count: 30 });
    expect((await t.call<Sent>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30), emailHint: 'c@example.com', sendEmail: true })).emailed).toBe(true);
    expect((await adb().collection('mailQuota').doc(t.uid).get()).data()).toEqual({ date: today, count: 1 });

    const a = await user(adminProfile);
    await adb().collection('mailQuota').doc(a.uid).set({ date: today, count: 99 });
    const orgId = await newOrg();
    expect((await a.call<Sent>('adminInvite', { role: 'trainer', orgId, orgRole: 'manager', emailHint: 'm@example.com', sendEmail: true })).emailed).toBe(true);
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
  it('a new user accepts a coach invite and becomes an active coach of the org', async () => {
    const a = await user(adminProfile);
    const orgId = await newOrg({ planModules: { workout: true, nutrition: false } });
    const r = await a.call<Link>('adminInvite', { role: 'trainer', orgId, orgRole: 'manager' });
    const u = await user();
    expect((await u.call('previewInvite', r))).toMatchObject({ role: 'trainer', orgName: 'Team', orgRole: 'manager', inviterName: 'Raise That Bar' });
    expect(await u.call('acceptInvite', r)).toEqual({ role: 'trainer' });
    const p = await profileOf(u.uid);
    expect(p).toMatchObject({
      role: 'trainer', status: 'active', orgId, orgRole: 'manager', expiresAt: null,
      modules: { workout: true, nutrition: false }, source: 'invite', approvedBy: a.uid, email: u.email,
    });
    expect(p).not.toHaveProperty('planModules');
    expect(p).not.toHaveProperty('seatLimit');
    expect(await inviteOf(r.inviteId)).toMatchObject({ status: 'accepted', acceptedBy: u.uid, acceptedEmail: u.email });
  });

  it('a personal user on a trial accepts a coach invite from a manager', async () => {
    const m = await coach();
    const r = await m.call<Link>('orgInviteCoach', { orgRole: 'coach' });
    const u = await user(personal({ trial: true }));
    await u.call('acceptInvite', r);
    const p = await profileOf(u.uid);
    expect(p).toMatchObject({ role: 'trainer', orgId: m.orgId, orgRole: 'coach', expiresAt: null, modules: both });
    expect(p?.trial).toBeUndefined();
  });

  it('a coach invite is refused when the coach seats filled up, to a client, and to a coach of another org', async () => {
    const m = await coach({ coachLimit: 2 });
    const r = await m.call<Link>('orgInviteCoach', { orgRole: 'coach' });
    await adb().collection('orgs').doc(m.orgId).update({ coachLimit: 1 });
    await expectCode((await user()).call('acceptInvite', r), 'resource-exhausted');
    await adb().collection('orgs').doc(m.orgId).update({ coachLimit: 5 });

    const other = await coach();
    await expectCode(other.call('acceptInvite', await m.call<Link>('orgInviteCoach', { orgRole: 'coach' })), 'failed-precondition', /already a coach/);
    const client = await user(clientProfile(m.orgId));
    await expectCode(client.call('acceptInvite', await m.call<Link>('orgInviteCoach', { orgRole: 'coach' })), 'failed-precondition', /Leave it/);
  });

  it('an invite from before organizations (no orgId) is refused', async () => {
    const a = await user(adminProfile);
    const r = await a.call<Link>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both });
    await adb().collection('invites').doc(r.inviteId).update({ role: 'trainee', trainerId: 'old_trainer' });
    await expectCode((await user()).call('acceptInvite', r), 'failed-precondition', /before teams/);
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

  it('admins, coaches and disabled accounts cannot accept', async () => {
    const a = await user(adminProfile);
    const mk = () => a.call<{ inviteId: string; token: string }>('adminInvite', { role: 'personal', accessExpiresAt: inFuture(30), modules: both });
    await expectCode((await user(adminProfile)).call('acceptInvite', await mk()), 'failed-precondition');
    await expectCode((await coach()).call('acceptInvite', await mk()), 'failed-precondition');
    await expectCode((await user(personal({ status: 'disabled' }))).call('acceptInvite', await mk()), 'failed-precondition');
  });
});

describe('client invites (trainerInvite)', () => {
  it('only a coach of an open org can invite', async () => {
    await expectCode((await user(personal())).call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }), 'permission-denied');
    const expired = await coach({ expiresAt: Timestamp.fromMillis(Date.now() - DAY) });
    await expectCode(expired.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }), 'permission-denied');
    const disabled = await coach({ status: 'disabled' });
    await expectCode(disabled.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }), 'permission-denied');
    const noOrg = await user({ role: 'trainer', status: 'active', expiresAt: Timestamp.fromMillis(inFuture(30)), modules: both, planModules: both, seatLimit: 3 });
    await expectCode(noOrg.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }), 'permission-denied');
  });

  it('modules must be in the org\'s plan, and access may not outrun the org', async () => {
    const t = await coach({ planModules: { workout: true, nutrition: false } });
    await expectCode(t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }), 'invalid-argument', /plan/);
    await expectCode(t.call('trainerInvite', { modules: { workout: true, nutrition: false }, accessExpiresAt: inFuture(120) }), 'invalid-argument', /subscription/);
  });

  it('seats are the org\'s: clients and open invites from every coach count', async () => {
    const t = await coach({ seatLimit: 3 });
    const second = await coach({}, { orgRole: 'coach' }, t.orgId);
    await user(clientProfile(t.orgId));
    await t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await second.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await expectCode(t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }), 'resource-exhausted');
    // Coach invites do not use client seats.
    await t.call('orgInviteCoach', { orgRole: 'coach' });
  });

  it('accepting an invite ends a free trial', async () => {
    const t = await coach();
    const r = await t.call<Link>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    const u = await user(personal({ trial: true, expiresAt: Timestamp.fromMillis(inFuture(10)) }));
    await u.call('acceptInvite', r);
    const p = await profileOf(u.uid);
    expect(p).toMatchObject({ role: 'trainee', orgId: t.orgId });
    expect(p?.trial).toBeUndefined();
  });

  it('a personal user accepts and becomes a client of the org, the inviting coach their lead coach', async () => {
    const t = await coach();
    const r = await t.call<Link>('trainerInvite', { modules: { workout: true, nutrition: false }, accessExpiresAt: inFuture(30) });
    expect(await inviteOf(r.inviteId)).toMatchObject({ role: 'trainee', orgId: t.orgId, invitedBy: t.uid });
    const u = await user(personal());
    expect(await u.call('previewInvite', r)).toMatchObject({ inviterRole: 'trainer', orgName: 'Team', orgLogo: null });
    await u.call('acceptInvite', r);
    const p = await profileOf(u.uid);
    const tp = await profileOf(t.uid);
    expect(p).toMatchObject({
      role: 'trainee', status: 'active', orgId: t.orgId, leadCoachId: t.uid, leadCoachName: tp?.displayName,
      modules: { workout: true, nutrition: false }, targetsSetBy: 'self',
    });
    for (const f of ['trainerId', 'trainerName', 'trainerStatus', 'trainerExpiresAt', 'trainerPlanModules', 'orgRole']) {
      expect(p).not.toHaveProperty(f);
    }
  });

  it('no lead coach when the inviter has since left the org', async () => {
    const t = await coach();
    const r = await t.call<Link>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await adb().collection('users').doc(t.uid).update({ orgId: 'elsewhere' });
    const u = await user(personal());
    await u.call('acceptInvite', r);
    const p = await profileOf(u.uid);
    expect(p?.orgId).toBe(t.orgId);
    expect(p).not.toHaveProperty('leadCoachId');
  });

  it('a client cannot accept a second org\'s invite', async () => {
    const t1 = await coach();
    const t2 = await coach();
    const u = await user(personal());
    await u.call('acceptInvite', await t1.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) }));
    const r2 = await t2.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await expectCode(u.call('acceptInvite', r2), 'failed-precondition', /Leave it/);
  });

  it('accepting re-checks the org: an ended or disabled org\'s invite is refused', async () => {
    const t = await coach();
    const r = await t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await adb().collection('orgs').doc(t.orgId).update({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await expectCode((await user()).call('acceptInvite', r), 'failed-precondition', /not active/);
    const d = await coach();
    const r2 = await d.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await adb().collection('orgs').doc(d.orgId).update({ status: 'disabled' });
    await expectCode((await user()).call('acceptInvite', r2), 'failed-precondition', /not active/);
  });

  it('accepting re-checks seats against the org\'s clients', async () => {
    const t = await coach({ seatLimit: 2 });
    const r1 = await t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    const r2 = await t.call('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await adb().collection('orgs').doc(t.orgId).update({ seatLimit: 1 });
    await (await user()).call('acceptInvite', r1);
    await expectCode((await user()).call('acceptInvite', r2), 'resource-exhausted');
  });
});

describe('revoking and declining', () => {
  it('a coach revokes their own open invite, which then cannot be used', async () => {
    const t = await coach();
    const r = await t.call<{ inviteId: string; token: string }>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await t.call('trainerRevokeInvite', { inviteId: r.inviteId });
    expect((await inviteOf(r.inviteId))?.status).toBe('revoked');
    await expectCode((await user()).call('acceptInvite', r), 'failed-precondition', /revoked/);
  });

  it('a coach cannot revoke another org\'s invite', async () => {
    const t1 = await coach();
    const t2 = await coach();
    const r = await t1.call<{ inviteId: string }>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await expectCode(t2.call('trainerRevokeInvite', { inviteId: r.inviteId }), 'not-found');
  });

  it('any coach revokes the org\'s client invites; only a manager its coach invites', async () => {
    const m = await coach();
    const c = await coach({}, { orgRole: 'coach' }, m.orgId);
    const clientInv = await m.call<Link>('trainerInvite', { modules: both, accessExpiresAt: inFuture(30) });
    await c.call('trainerRevokeInvite', { inviteId: clientInv.inviteId });
    expect((await inviteOf(clientInv.inviteId))?.status).toBe('revoked');
    const coachInv = await m.call<Link>('orgInviteCoach', { orgRole: 'coach' });
    await expectCode(c.call('trainerRevokeInvite', { inviteId: coachInv.inviteId }), 'not-found');
    const second = await coach({}, {}, m.orgId);
    await second.call('trainerRevokeInvite', { inviteId: coachInv.inviteId });
    expect((await inviteOf(coachInv.inviteId))?.status).toBe('revoked');
  });

  it('an admin revokes any open invite, but not a used one', async () => {
    const a = await user(adminProfile);
    const t = await coach();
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
  type Listed = { invites: { inviteId: string; role: string; orgName: string | null; inviterName: string; modules: unknown }[] };
  const traineeInvite = (t: { call: <T>(n: string, d?: unknown) => Promise<T> }, emailHint?: string) =>
    t.call<{ inviteId: string; token: string }>('trainerInvite', {
      modules: { workout: true, nutrition: false }, accessExpiresAt: inFuture(30), ...(emailHint ? { emailHint } : {}),
    });

  it('lists the open invites addressed to the caller, who accepts one without the token', async () => {
    const t = await coach({ seatLimit: 5 });
    const u = await user({ role: 'personal', status: 'pending', expiresAt: null, modules: both });
    const mine = await traineeInvite(t, u.email.toUpperCase());
    await traineeInvite(t, 'someone-else@example.com');
    await traineeInvite(t);

    const listed = await u.call<Listed>('listMyInvites');
    expect(listed.invites.map(i => i.inviteId)).toEqual([mine.inviteId]);
    expect(listed.invites[0]).toMatchObject({ role: 'trainee', orgName: 'Team', modules: { workout: true, nutrition: false } });

    expect((await u.call('previewInvite', { inviteId: mine.inviteId })).role).toBe('trainee');
    await u.call('acceptInvite', { inviteId: mine.inviteId });
    expect(await profileOf(u.uid)).toMatchObject({ role: 'trainee', status: 'active', orgId: t.orgId, leadCoachId: t.uid });
    expect(await inviteOf(mine.inviteId)).toMatchObject({ status: 'accepted', acceptedBy: u.uid });
    expect((await u.call<Listed>('listMyInvites')).invites).toEqual([]);
  });

  it('without the token, only the addressee can use an invite, and only one with an email', async () => {
    const t = await coach({ seatLimit: 5 });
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
    const t = await coach({ seatLimit: 5 });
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
