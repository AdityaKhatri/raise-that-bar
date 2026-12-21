// Adds a dummy client to a coach's organization (ADR 0005), with the coach as
// lead coach and six weeks of sample data, so the Clients tab can be tried
// without inviting a real person. It takes one of the org's client seats. Run locally, never
// in CI. The dummy cannot sign in: it has a profile and data, no Auth account.
//
//   npm run seed:dummy-client -- --trainer <email | uid | name> --key ./service-account.json
//   GOOGLE_APPLICATION_CREDENTIALS=<credentials.json> npm run seed:dummy-client -- --trainer Subina
//
// Production writes need --yes; without it the script only says what it would do.
// Remove the dummy and all its data again:
//
//   npm run seed:dummy-client -- --trainer Subina --remove --yes [--key ...]
//
// Against the emulator (no key needed):
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run seed:dummy-client -- --trainer <...>
//
// Re-running replaces the dummy's data (fixed ids), it does not add a second dummy.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { applicationDefault, cert, initializeApp } from 'firebase-admin/app';
import type { AppOptions } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { DocumentData, DocumentSnapshot, Firestore, Timestamp } from 'firebase-admin/firestore';
import { countDocs, sampleClientDocs, traineeProfile, writeClient } from './sample-client.ts';

function usage(msg?: string): never {
  if (msg) console.error(`Error: ${msg}\n`);
  console.error(
    'Usage: npm run seed:dummy-client -- --trainer <email|uid|name> [--name <client name>] [--remove] [--yes]\n'
    + '                                    [--key <service-account.json>] [--project <id>]',
  );
  process.exit(1);
}

const args = process.argv.slice(2);
let trainerArg: string | undefined;
let clientName = 'Test Client';
let keyPath: string | undefined;
let projectId: string | undefined;
let remove = false;
let yes = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--trainer') trainerArg = args[++i] ?? usage('--trainer needs a value');
  else if (a === '--name') clientName = args[++i] ?? usage('--name needs a value');
  else if (a === '--key') keyPath = args[++i] ?? usage('--key needs a path');
  else if (a === '--project') projectId = args[++i] ?? usage('--project needs an id');
  else if (a === '--remove') remove = true;
  else if (a === '--yes') yes = true;
  else if (a === '--help' || a === '-h') usage();
  else usage(`unknown argument ${a}`);
}
if (!trainerArg) usage('missing --trainer');

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const options: AppOptions = {};
if (emulator) {
  options.projectId = projectId ?? 'demo-raise-that-bar';
} else if (keyPath) {
  const key = JSON.parse(readFileSync(resolve(keyPath), 'utf8')) as { project_id: string };
  options.credential = cert(key as Parameters<typeof cert>[0]);
  options.projectId = projectId ?? key.project_id;
} else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  options.credential = applicationDefault();
  options.projectId = projectId ?? defaultProject();
} else {
  usage('pass --key or set GOOGLE_APPLICATION_CREDENTIALS (or FIRESTORE_EMULATOR_HOST)');
}

function defaultProject(): string {
  try {
    const rc = JSON.parse(readFileSync(resolve('.firebaserc'), 'utf8')) as { projects?: { default?: string } };
    if (rc.projects?.default) return rc.projects.default;
  } catch { /* fall through */ }
  return usage('pass --project');
}

const db = getFirestore(initializeApp(options));
const where = `${options.projectId}${emulator ? ' [emulator]' : ''}`;

// ─── Find the trainer ────────────────────────────────────────────────────────

async function findTrainer(fs: Firestore, q: string): Promise<DocumentSnapshot> {
  const byId = await fs.collection('users').doc(q).get();
  if (byId.exists) return byId;
  if (q.includes('@')) {
    const byEmail = await fs.collection('users').where('email', '==', q).get();
    if (byEmail.size === 1) return byEmail.docs[0];
    usage(`no single profile with email ${q} (found ${byEmail.size})`);
  }
  const trainers = await fs.collection('users').where('role', '==', 'trainer').get();
  const needle = q.toLowerCase();
  const hits = trainers.docs.filter(d => String(d.get('displayName') ?? '').toLowerCase().includes(needle));
  if (hits.length === 1) return hits[0];
  if (hits.length === 0) usage(`no trainer whose name contains "${q}"`);
  return usage(`several trainers match "${q}": ${hits.map(d => `${d.get('displayName')} <${d.get('email')}>`).join(', ')}; pass the email`);
}

const trainerSnap = await findTrainer(db, trainerArg);
const trainer = trainerSnap.data() as DocumentData;
const trainerUid = trainerSnap.id;
const trainerLabel = `${trainer.displayName || '(no name)'} <${trainer.email}>`;
if (trainer.role !== 'trainer') usage(`${trainerLabel} is not a trainer (role: ${trainer.role})`);

const uid = `dummy_${trainerUid.slice(0, 12)}`;
const userRef = db.collection('users').doc(uid);

// ─── Remove ──────────────────────────────────────────────────────────────────

if (remove) {
  const existing = await userRef.get();
  if (!existing.exists) {
    console.log(`No dummy client (${uid}) under ${trainerLabel} on ${where}. Nothing to remove.`);
    process.exit(0);
  }
  if (!emulator && !yes) {
    console.log(`Would delete users/${uid} ("${existing.get('displayName')}") and all its data on ${where}. Re-run with --yes.`);
    process.exit(0);
  }
  await db.recursiveDelete(userRef);
  console.log(`Removed dummy client ${uid} and its data from ${where}.`);
  process.exit(0);
}

// ─── Checks ──────────────────────────────────────────────────────────────────

if (trainer.status !== 'active') usage(`${trainerLabel} is not active (status: ${trainer.status})`);
const orgId = trainer.orgId as string | undefined;
if (!orgId) usage(`${trainerLabel} is not in an organization yet (run adminMigrateOrgs from the admin view first)`);
const org = (await db.collection('orgs').doc(orgId).get()).data();
if (!org) usage(`${trainerLabel}'s organization ${orgId} does not exist`);
const orgLabel = `"${org.name}"`;
if (org.status !== 'active') usage(`${orgLabel} is not active (status: ${org.status})`);
const orgExpiresAt = org.expiresAt as Timestamp;
if (orgExpiresAt.toMillis() <= Date.now()) usage(`${orgLabel}'s subscription has ended`);

const clients = await db.collection('users').where('orgId', '==', orgId).where('role', '==', 'trainee').get();
const others = clients.docs.filter(d => d.id !== uid).length;
const seatLimit = Number(org.seatLimit ?? 0);
if (others >= seatLimit) {
  usage(`${orgLabel} has no free client seat (${others} of ${seatLimit} used). Raise its seat limit in the admin view first.`);
}

const planModules = (org.planModules ?? { workout: false, nutrition: false }) as { workout: boolean; nutrition: boolean };
if (!planModules.workout && !planModules.nutrition) usage(`${orgLabel}'s plan has no modules on`);

if (!emulator && !yes) {
  console.log(`Would create dummy client "${clientName}" (users/${uid}) in ${orgLabel}, led by ${trainerLabel}, on ${where},`);
  console.log(`using seat ${others + 1} of ${seatLimit}, with six weeks of sample data. Re-run with --yes.`);
  process.exit(0);
}

// ─── Write ───────────────────────────────────────────────────────────────────

const modules = { ...planModules };
const lead = { uid: trainerUid, name: String(trainer.displayName || trainer.email) };
const docs = sampleClientDocs({ uid, name: clientName, modules, sex: 'female', bodyweight: 72, strength: 1, trainer: lead });
const existed = (await userRef.get()).exists;
await writeClient(db, userRef, traineeProfile(
  { email: `dummy+${uid}@example.com`, name: clientName, modules, expiresAt: orgExpiresAt },
  orgId, lead,
), docs);

console.log(`${existed ? 'Refreshed' : 'Created'} dummy client "${clientName}" (users/${uid}) in ${orgLabel}, led by ${trainerLabel}, on ${where}.`);
console.log(`Seat ${others + 1} of ${seatLimit}. Data: ${countDocs(docs)}.`);
console.log(`Remove it with: npm run seed:dummy-client -- --trainer ${trainerUid} --remove --yes`);
