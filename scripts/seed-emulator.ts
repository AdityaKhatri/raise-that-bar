// Fills the local emulators with accounts to try the app with: an admin, a
// trainer (Subina) with two clients that have six weeks of sample data (and
// workouts Subina planned this week), and a
// user waiting for approval. Every account can sign in: pick it in the
// emulator's Google sign-in popup.
//
//   npm run emulators          (in one terminal)
//   npm run seed:emulator      (in another; re-run any time to reset these accounts)
//   npm run dev:emulator       (then open the app in a fresh browser profile or private window)
//
// Emulator only: it always uses the demo project, which cannot reach a real one.

import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import type { DocumentData } from 'firebase-admin/firestore';
import { countDocs, sampleClientDocs, trainerTemplateDocs, traineeProfile, writeClient } from './sample-client.ts';
import type { Modules } from './sample-client.ts';

// firebase-admin reads these when the app is initialized below.
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';

const PROJECT = 'demo-raise-that-bar';
const app = initializeApp({ projectId: PROJECT });
const db = getFirestore(app);
const auth = getAuth(app);

const DAY = 24 * 60 * 60 * 1000;
const both: Modules = { workout: true, nutrition: true };
const inDays = (d: number) => Timestamp.fromMillis(Date.now() + d * DAY);

interface Account { uid: string; email: string; name: string }
const ADMIN: Account = { uid: 'local_admin', email: 'admin@example.com', name: 'Admin (local)' };
const TRAINER: Account = { uid: 'local_subina', email: 'subina@example.com', name: 'Subina' };
const CLIENTS = [
  { uid: 'local_client_asha', email: 'asha@example.com', name: 'Asha', modules: both, expiresAt: inDays(300), sex: 'female' as const, bodyweight: 66, strength: 0.9 },
  // Workouts only, and access ending soon, to see the module gating and the warning badge.
  { uid: 'local_client_bikash', email: 'bikash@example.com', name: 'Bikash', modules: { workout: true, nutrition: false }, expiresAt: inDays(10), sex: 'male' as const, bodyweight: 80, strength: 1.4 },
];
const PENDING: Account = { uid: 'local_pending', email: 'pending@example.com', name: 'Pending User' };
// Self-signup on the 14-day free trial (ADR 0003), 3 days left: shows the trial banner.
const TRIAL: Account = { uid: 'local_trial', email: 'trial@example.com', name: 'Trial User' };

try {
  await db.listCollections();
} catch {
  console.error(`Cannot reach the Firestore emulator at ${process.env.FIRESTORE_EMULATOR_HOST}. Start it with: npm run emulators`);
  process.exit(1);
}

// Auth accounts with a Google provider, so they are listed in the emulator's sign-in popup.
const accounts = [ADMIN, TRAINER, ...CLIENTS, PENDING, TRIAL];
// importUsers cannot overwrite in the emulator: remove these accounts first (missing ones are ignored).
await auth.deleteUsers(accounts.map(a => a.uid));
const result = await auth.importUsers(accounts.map(a => ({
  uid: a.uid, email: a.email, displayName: a.name, emailVerified: true,
  providerData: [{ uid: `google-${a.uid}`, providerId: 'google.com', email: a.email, displayName: a.name }],
})));
if (result.failureCount) {
  console.error('Could not create some accounts:', result.errors.map(e => e.error.message).join('; '));
  process.exit(1);
}

const now = Timestamp.now();
const base = (a: Account): DocumentData => ({ email: a.email, displayName: a.name, source: 'invite', createdAt: now, approvedAt: now });

async function resetProfile(a: Account, profile: DocumentData) {
  const ref = db.collection('users').doc(a.uid);
  await db.recursiveDelete(ref);
  await ref.set(profile);
}

await resetProfile(ADMIN, { ...base(ADMIN), role: 'admin', status: 'active', modules: both, expiresAt: null });

const trainer = {
  ...base(TRAINER), role: 'trainer', status: 'active', modules: both, expiresAt: inDays(365),
  planModules: both, seatLimit: 5, approvedBy: ADMIN.uid,
};
await resetProfile(TRAINER, trainer);
// Any synced record lets a new device skip onboarding (adoptOnboarding in src/access/AccountSync.tsx).
await db.doc(`users/${TRAINER.uid}/bodyProfile/profile`).set({
  id: 'profile', name: TRAINER.name, dateOfBirth: null, heightCm: null, sex: null,
  activityLevel: null, unit: 'kg', goalWeight: null, updatedAt: Date.now(), syncedAt: FieldValue.serverTimestamp(),
});
// Subina's own templates (tagged), to plan from and to try the Workouts tab with.
for (const d of trainerTemplateDocs()) {
  await db.doc(`users/${TRAINER.uid}/${d.coll}/${d.id}`).set({ ...d.data, syncedAt: FieldValue.serverTimestamp() });
}

for (const c of CLIENTS) {
  const docs = sampleClientDocs({ uid: c.uid, name: c.name, modules: c.modules, sex: c.sex, bodyweight: c.bodyweight, strength: c.strength,
    trainer: { uid: TRAINER.uid, name: TRAINER.name } });
  await writeClient(db, db.collection('users').doc(c.uid),
    traineeProfile({ email: c.email, name: c.name, modules: c.modules, expiresAt: c.expiresAt }, TRAINER.uid, trainer), docs);
  console.log(`  ${c.name} <${c.email}>: ${countDocs(docs)}`);
}

// Only legacy claims (and former trainees) wait for approval; self-signups start a trial.
await resetProfile(PENDING, { email: PENDING.email, displayName: PENDING.name, role: 'personal', status: 'pending', modules: both, expiresAt: null, source: 'legacy-claim', createdAt: now });
await resetProfile(TRIAL, { email: TRIAL.email, displayName: TRIAL.name, role: 'personal', status: 'active', modules: both, expiresAt: inDays(3), trial: true, source: 'self-signup', createdAt: now });

console.log(`
Seeded the emulators (${PROJECT}). In the Google sign-in popup, pick:
  ${TRAINER.name.padEnd(14)} ${TRAINER.email.padEnd(22)} trainer, 5 seats: Clients tab with ${CLIENTS.map(c => c.name).join(' and ')}
  ${CLIENTS.map(c => `${c.name.padEnd(14)} ${c.email.padEnd(22)} client of ${TRAINER.name}`).join('\n  ')}
  ${ADMIN.name.padEnd(14)} ${ADMIN.email.padEnd(22)} admin: /admin/
  ${PENDING.name.padEnd(14)} ${PENDING.email.padEnd(22)} waiting for approval (approve it in /admin/)
  ${TRIAL.name.padEnd(14)} ${TRIAL.email.padEnd(22)} free trial, 3 days left (Trials tab in /admin/)
Data is lost when the emulators stop; run this again after restarting them.`);
process.exit(0);
