// Fills the local emulators with accounts to try the app with: an admin, an
// organization "Subina's team" (ADR 0005) with Subina as its manager and Ravi
// as a second coach, two clients of the team (Subina their lead coach) that
// have six weeks of sample data and workouts Subina planned this week, a user
// waiting for approval and a user on the free trial. Every account can sign
// in: pick it in the emulator's Google sign-in popup.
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
import { countDocs, sampleClientDocs, teamTemplateDocs, trainerTemplateDocs, traineeProfile, writeClient } from './sample-client.ts';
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
const COACH: Account = { uid: 'local_ravi', email: 'ravi@example.com', name: 'Ravi' };
const ORG = { id: 'local_org_subina', name: 'Subina\'s team', seatLimit: 5, coachLimit: 3 };
const CLIENTS = [
  { uid: 'local_client_asha', email: 'asha@example.com', name: 'Asha', modules: both, expiresAt: inDays(300), sex: 'female' as const, bodyweight: 66, strength: 0.9,
    // Her coaches show her fat too (the default hides it).
    nutrients: { protein: true, carbs: true, fiber: true, fat: true } },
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
const accounts = [ADMIN, TRAINER, COACH, ...CLIENTS, PENDING, TRIAL];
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

// The organization: its plan, seats and end date are the coaches' and clients' (spec §2b).
const orgRef = db.collection('orgs').doc(ORG.id);
await db.recursiveDelete(orgRef);
await orgRef.set({
  name: ORG.name, contactName: TRAINER.name, contactEmail: TRAINER.email, contactPhone: '', logo: null,
  status: 'active', expiresAt: inDays(365), planModules: both, seatLimit: ORG.seatLimit, coachLimit: ORG.coachLimit,
  createdAt: now, createdBy: ADMIN.uid, updatedAt: now,
});

const coach = (a: Account, orgRole: 'manager' | 'coach') => ({
  ...base(a), role: 'trainer', status: 'active', modules: both, expiresAt: null,
  orgId: ORG.id, orgRole, approvedBy: ADMIN.uid,
});
for (const [a, orgRole] of [[TRAINER, 'manager'], [COACH, 'coach']] as const) {
  await resetProfile(a, coach(a, orgRole));
  // Any synced record lets a new device skip onboarding (adoptOnboarding in src/access/AccountSync.tsx).
  await db.doc(`users/${a.uid}/bodyProfile/profile`).set({
    id: 'profile', name: a.name, dateOfBirth: null, heightCm: null, sex: null,
    activityLevel: null, unit: 'kg', goalWeight: null, updatedAt: Date.now(), syncedAt: FieldValue.serverTimestamp(),
  });
}
// Subina's own templates (tagged), to plan from and to try the Workouts tab with.
for (const d of trainerTemplateDocs()) {
  await db.doc(`users/${TRAINER.uid}/${d.coll}/${d.id}`).set({ ...d.data, syncedAt: FieldValue.serverTimestamp() });
}
// The team's shared templates, last saved by Subina (read live, not synced: no syncedAt).
for (const d of teamTemplateDocs({ uid: TRAINER.uid, name: TRAINER.name })) {
  await orgRef.collection(d.coll).doc(d.id).set(d.data);
}

for (const c of CLIENTS) {
  const lead = { uid: TRAINER.uid, name: TRAINER.name };
  const docs = sampleClientDocs({ uid: c.uid, name: c.name, modules: c.modules, sex: c.sex, bodyweight: c.bodyweight, strength: c.strength,
    trainer: lead, coEditor: { uid: COACH.uid, name: COACH.name } });
  await writeClient(db, db.collection('users').doc(c.uid),
    traineeProfile({ email: c.email, name: c.name, modules: c.modules, expiresAt: c.expiresAt,
      nutrients: 'nutrients' in c ? c.nutrients : undefined }, ORG.id, lead), docs);
  console.log(`  ${c.name} <${c.email}>: ${countDocs(docs)}`);
}

// Only legacy claims (and former trainees) wait for approval; self-signups start a trial.
await resetProfile(PENDING, { email: PENDING.email, displayName: PENDING.name, role: 'personal', status: 'pending', modules: both, expiresAt: null, source: 'legacy-claim', createdAt: now });
await resetProfile(TRIAL, { email: TRIAL.email, displayName: TRIAL.name, role: 'personal', status: 'active', modules: both, expiresAt: inDays(3), trial: true, source: 'self-signup', createdAt: now });

console.log(`
Seeded the emulators (${PROJECT}). In the Google sign-in popup, pick:
  ${TRAINER.name.padEnd(14)} ${TRAINER.email.padEnd(22)} manager of ${ORG.name} (${ORG.seatLimit} client seats, ${ORG.coachLimit} coach seats): Clients tab with ${CLIENTS.map(c => c.name).join(' and ')}, manages the team
  ${COACH.name.padEnd(14)} ${COACH.email.padEnd(22)} coach in ${ORG.name}: the same clients, no team management
  ${CLIENTS.map(c => `${c.name.padEnd(14)} ${c.email.padEnd(22)} client of ${ORG.name}, lead coach ${TRAINER.name}`).join('\n  ')}
  ${ADMIN.name.padEnd(14)} ${ADMIN.email.padEnd(22)} admin: More > Admin
  ${PENDING.name.padEnd(14)} ${PENDING.email.padEnd(22)} waiting for approval (approve it in More > Admin)
  ${TRIAL.name.padEnd(14)} ${TRIAL.email.padEnd(22)} free trial, 3 days left (Trials tab in More > Admin)
Data is lost when the emulators stop; run this again after restarting them.`);
process.exit(0);
