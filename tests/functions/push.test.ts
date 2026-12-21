import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initializeApp as initAdmin, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import type { App as AdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminDb } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';

// Runs under `firebase emulators:exec` (auth, firestore, functions).
// Push tokens and switches (docs/spec/notifications.md §2). The emulators have
// no FCM, so sends are logged and counted, not delivered.

const PROJECT = 'demo-raise-that-bar';
const HOST = '127.0.0.1';
const TOKEN_A = 'tokenA-' + 'x'.repeat(40);
const TOKEN_B = 'tokenB-' + 'y'.repeat(40);

let admin: AdminApp;
const clientApps: FirebaseApp[] = [];
let seq = 0;

async function signedIn() {
  const email = `push${Date.now()}_${seq++}@example.com`;
  const password = 'password123';
  const user = await getAdminAuth(admin).createUser({ email, password, emailVerified: true });
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, `push${seq++}`);
  clientApps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${HOST}:9099`, { disableWarnings: true });
  const functions = getFunctions(app, 'europe-west1');
  connectFunctionsEmulator(functions, HOST, 5001);
  await signInWithEmailAndPassword(auth, email, password);
  const call = <T = unknown>(name: string, data: unknown = {}) =>
    httpsCallable<unknown, T>(functions, name)(data).then(r => r.data);
  return { uid: user.uid, call };
}

const target = (uid: string) =>
  getAdminDb(admin).collection('pushTargets').doc(uid).get().then(s => s.data());

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code: `functions/${code}` });
}

beforeAll(() => {
  admin = initAdmin({ projectId: PROJECT }, 'push-admin');
});

afterAll(async () => {
  await Promise.all(clientApps.map(a => deleteApp(a)));
  await deleteAdminApp(admin);
});

describe('registerPushToken', () => {
  it('creates the doc with every switch on and the next reminder', async () => {
    const u = await signedIn();
    await u.call('registerPushToken', { token: TOKEN_A, timeZone: 'Asia/Kathmandu', platform: 'android' });
    const t = await target(u.uid);
    expect(t).toMatchObject({ timeZone: 'Asia/Kathmandu', enabled: true, water: true, food: true, comments: true, sent: {} });
    expect(Object.values(t!.tokens)).toEqual([expect.objectContaining({ token: TOKEN_A, platform: 'android' })]);
    expect(t!.nextDueAt).toBeGreaterThan(Date.now() - 60 * 60 * 1000);
  });

  it('adds a second device and keeps the switches', async () => {
    const u = await signedIn();
    await u.call('registerPushToken', { token: TOKEN_A, timeZone: 'Asia/Kathmandu' });
    await u.call('setPushSettings', { water: false });
    await u.call('registerPushToken', { token: TOKEN_B, timeZone: 'Europe/London', platform: 'ios' });
    const t = await target(u.uid);
    expect(Object.keys(t!.tokens)).toHaveLength(2);
    expect(t).toMatchObject({ water: false, timeZone: 'Europe/London' });
  });

  it('rejects bad input', async () => {
    const u = await signedIn();
    await expectCode(u.call('registerPushToken', { token: 'short', timeZone: 'Asia/Kathmandu' }), 'invalid-argument');
    await expectCode(u.call('registerPushToken', { token: TOKEN_A, timeZone: 'Mars/Olympus' }), 'invalid-argument');
  });

  it('needs a signed-in user', async () => {
    const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, `push-anon${seq++}`);
    clientApps.push(app);
    const functions = getFunctions(app, 'europe-west1');
    connectFunctionsEmulator(functions, HOST, 5001);
    await expectCode(httpsCallable(functions, 'registerPushToken')({ token: TOKEN_A, timeZone: 'Asia/Kathmandu' }), 'unauthenticated');
  });
});

describe('setPushSettings', () => {
  it('needs a registered device first', async () => {
    const u = await signedIn();
    await expectCode(u.call('setPushSettings', { food: false }), 'failed-precondition');
  });

  it('"All notifications" off clears the next reminder, on brings it back', async () => {
    const u = await signedIn();
    await u.call('registerPushToken', { token: TOKEN_A, timeZone: 'Asia/Kathmandu' });
    await u.call('setPushSettings', { enabled: false });
    expect(await target(u.uid)).toMatchObject({ enabled: false, water: true, food: true, nextDueAt: null });
    await u.call('setPushSettings', { enabled: true });
    expect((await target(u.uid))!.nextDueAt).toEqual(expect.any(Number));
  });

  it('with water and food off there is no next reminder', async () => {
    const u = await signedIn();
    await u.call('registerPushToken', { token: TOKEN_A, timeZone: 'Asia/Kathmandu' });
    await u.call('setPushSettings', { water: false, food: false });
    expect(await target(u.uid)).toMatchObject({ comments: true, nextDueAt: null });
  });

  it('rejects values that are not true or false', async () => {
    const u = await signedIn();
    await u.call('registerPushToken', { token: TOKEN_A, timeZone: 'Asia/Kathmandu' });
    await expectCode(u.call('setPushSettings', { water: 'no' }), 'invalid-argument');
  });
});

describe('unregisterPushToken and sendTestPush', () => {
  it('forgets one device and keeps the others', async () => {
    const u = await signedIn();
    await u.call('registerPushToken', { token: TOKEN_A, timeZone: 'Asia/Kathmandu' });
    await u.call('registerPushToken', { token: TOKEN_B, timeZone: 'Asia/Kathmandu' });
    await u.call('unregisterPushToken', { token: TOKEN_A });
    const t = await target(u.uid);
    expect(Object.values(t!.tokens)).toEqual([expect.objectContaining({ token: TOKEN_B })]);
  });

  it('sends a test to each device, and refuses with none', async () => {
    const u = await signedIn();
    await expectCode(u.call('sendTestPush'), 'failed-precondition');
    await u.call('registerPushToken', { token: TOKEN_A, timeZone: 'Asia/Kathmandu' });
    await u.call('registerPushToken', { token: TOKEN_B, timeZone: 'Asia/Kathmandu' });
    expect(await u.call('sendTestPush')).toEqual({ sent: 2 });
  });
});
