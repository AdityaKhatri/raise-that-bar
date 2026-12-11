// Adds a dummy client under a trainer, with six weeks of sample data, so the
// Clients tab can be tried without inviting a real person. Run locally, never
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
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import type { DocumentData, DocumentSnapshot, Firestore } from 'firebase-admin/firestore';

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
const SUBCOLLECTIONS = ['sessions', 'workouts', 'plan', 'exercises', 'bodyweight', 'bodyProfile', 'foodLogs', 'targets', 'assignedWorkouts'];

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
const trainerExpiresAt = trainer.expiresAt as Timestamp | null;
if (trainerExpiresAt && trainerExpiresAt.toMillis() <= Date.now()) usage(`${trainerLabel}'s subscription has ended`);

const trainees = await db.collection('users').where('trainerId', '==', trainerUid).where('role', '==', 'trainee').get();
const others = trainees.docs.filter(d => d.id !== uid).length;
const seatLimit = Number(trainer.seatLimit ?? 0);
if (others >= seatLimit) {
  usage(`${trainerLabel} has no free seat (${others} of ${seatLimit} used). Raise the seat limit in /admin/ first.`);
}

const planModules = (trainer.planModules ?? { workout: false, nutrition: false }) as { workout: boolean; nutrition: boolean };
if (!planModules.workout && !planModules.nutrition) usage(`${trainerLabel}'s plan has no modules on`);

if (!emulator && !yes) {
  console.log(`Would create dummy client "${clientName}" (users/${uid}) under ${trainerLabel} on ${where},`);
  console.log(`using seat ${others + 1} of ${seatLimit}, with six weeks of sample data. Re-run with --yes.`);
  process.exit(0);
}

// ─── Sample data ─────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
const today = new Date(); today.setHours(0, 0, 0, 0);

function dayAt(offset: number, hour = 0, minute = 0): Date {
  const d = new Date(today);
  d.setDate(d.getDate() + offset);
  d.setHours(hour, minute, 0, 0);
  return d;
}
function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const round = (n: number, step: number) => Math.round(n / step) * step;

type Block = { id: string; exerciseId: string; name: string; sets: number; reps: number | null; time: number | null; start: number | null; step: number };
const UPPER: Block[] = [
  { id: 'b1', exerciseId: 'ex_flat_bench_bb_press', name: 'Flat Bench Barbell Press', sets: 4, reps: 8, time: null, start: 40, step: 2.5 },
  { id: 'b2', exerciseId: 'ex_wide_lat_pulldown', name: 'Wide Grip Lat Pull Down', sets: 3, reps: 10, time: null, start: 35, step: 2.5 },
  { id: 'b3', exerciseId: 'ex_seated_db_shoulder_press', name: 'Seated DB Shoulder Press', sets: 3, reps: 10, time: null, start: 10, step: 1 },
  { id: 'b4', exerciseId: 'ex_seated_cable_row', name: 'Seated Cable Row', sets: 3, reps: 12, time: null, start: 35, step: 2.5 },
  { id: 'b5', exerciseId: 'ex_db_bicep_curl', name: 'DB Bicep Curl', sets: 3, reps: 12, time: null, start: 8, step: 1 },
];
const LOWER: Block[] = [
  { id: 'b1', exerciseId: 'ex_high_bar_squat', name: 'High Bar Back Squat', sets: 4, reps: 6, time: null, start: 50, step: 2.5 },
  { id: 'b2', exerciseId: 'ex_romanian_deadlift_bb', name: 'Romanian Deadlift', sets: 3, reps: 8, time: null, start: 45, step: 2.5 },
  { id: 'b3', exerciseId: 'ex_leg_press', name: 'Leg Press', sets: 3, reps: 12, time: null, start: 80, step: 5 },
  { id: 'b4', exerciseId: 'ex_hip_thrust_bb', name: 'Barbell Hip Thrust', sets: 3, reps: 10, time: null, start: 50, step: 5 },
  { id: 'b5', exerciseId: 'ex_plank', name: 'Plank', sets: 3, reps: null, time: 45, start: null, step: 0 },
];
const WARMUP = { id: 'b0', exerciseId: 'ex_joint_rotations', name: 'Joint Rotations' };
const TEMPLATES = [
  { id: 'w_dummy_upper', name: 'Upper Body A', blocks: UPPER },
  { id: 'w_dummy_lower', name: 'Lower Body A', blocks: LOWER },
];

const docs: { path: string; data: DocumentData }[] = [];
const put = (coll: string, id: string, data: DocumentData) => docs.push({ path: `${coll}/${id}`, data });

// Templates the client made themselves.
for (const t of TEMPLATES) {
  put('workouts', t.id, {
    id: t.id, name: t.name, notes: '', archived: false, updatedAt: now - 43 * DAY,
    groups: [
      { id: 'g1', name: 'Warm-up', groupType: 'warmup', blocks: [
        { id: WARMUP.id, exerciseId: WARMUP.exerciseId, targetSets: 1, targetReps: null, targetWeight: null, targetTime: 300, targetDistance: null, restSec: null, notes: '' },
      ] },
      { id: 'g2', name: 'Main', groupType: 'main', blocks: t.blocks.map(b => ({
        id: b.id, exerciseId: b.exerciseId, targetSets: b.sets, targetReps: b.reps === null ? null : String(b.reps),
        targetWeight: null, targetTime: b.time, targetDistance: null, restSec: 90, notes: '',
      })) },
    ],
  });
}

// Sessions: Mon/Wed/Fri for six weeks, alternating upper and lower, slowly getting stronger.
let n = 0;
for (let offset = -42; offset < 0; offset++) {
  const weekday = dayAt(offset).getDay();
  if (![1, 3, 5].includes(weekday)) continue;
  if (offset === -17) continue; // one missed day
  const t = TEMPLATES[n % 2];
  const week = Math.floor((offset + 42) / 7);
  const start = dayAt(offset, 18, 10);
  const durationMs = (55 + (n % 4) * 5) * 60 * 1000;
  const date = iso(start);
  put('sessions', `s_dummy_${date}`, {
    id: `s_dummy_${date}`, date, startedAt: start.getTime(), finishedAt: start.getTime() + durationMs, durationMs,
    workoutId: t.id, workoutName: t.name, unplanned: false, notes: n % 5 === 2 ? 'Felt strong today.' : '',
    updatedAt: start.getTime() + durationMs,
    groups: [
      { id: 'g1', name: 'Warm-up', groupType: 'warmup', blocks: [
        { id: WARMUP.id, exerciseId: WARMUP.exerciseId, exerciseName: WARMUP.name, skipped: false, skipReason: '',
          sets: [{ completed: true, weight: null, reps: null, time: 300, distance: null, rpe: null, notes: '' }] },
      ] },
      { id: 'g2', name: 'Main', groupType: 'main', blocks: t.blocks.map(b => {
        const weight = b.start === null ? null : round(b.start + week * b.step * 1.5, b.step);
        return {
          id: b.id, exerciseId: b.exerciseId, exerciseName: b.name, skipped: false, skipReason: '',
          sets: Array.from({ length: b.sets }, (_, i) => ({
            completed: true, weight,
            reps: b.reps === null ? null : Math.max(1, b.reps - (i === b.sets - 1 && n % 3 === 0 ? 1 : 0)),
            time: b.time === null ? null : b.time + week * 5,
            distance: null, rpe: i === b.sets - 1 ? 8 : null, notes: '',
          })),
        };
      }) },
    ],
  });
  n++;
}

// The client's own plan for the next week, so the calendar shows both kinds.
let p = n;
for (let offset = 1; offset <= 7; offset++) {
  const weekday = dayAt(offset).getDay();
  if (![1, 3, 5].includes(weekday)) continue;
  const date = iso(dayAt(offset));
  put('plan', date, { date, workouts: [{ workoutId: TEMPLATES[p % 2].id, note: '' }], notes: '', updatedAt: now });
  p++;
}

// Bodyweight every other day, drifting down.
for (let offset = -42; offset <= 0; offset += 2) {
  const date = iso(dayAt(offset));
  const weight = Math.round((72 + offset * 0.04 + Math.sin(offset) * 0.3) * 10) / 10;
  put('bodyweight', date, { date, weight, unit: 'kg', notes: '', updatedAt: dayAt(offset, 7).getTime() });
}

put('bodyProfile', 'profile', {
  id: 'profile', name: clientName, dateOfBirth: '1996-04-12', heightCm: 168, sex: 'female',
  activityLevel: 1.55, unit: 'kg', goalWeight: 68, updatedAt: now - 43 * DAY,
});

// Calorie target and three weeks of meals.
const goalAt = dayAt(-42, 9);
put('targets', `cg_${goalAt.getTime()}`, {
  id: `cg_${goalAt.getTime()}`, date: iso(goalAt), targetCalories: 1900, calculatedMaintenance: 2350,
  weightAtTime: 72, note: 'Slow cut', setBy: uid, setByRole: 'self', updatedAt: goalAt.getTime(),
});
const MEALS = [
  { category: 'breakfast', time: '08:00', options: [['Oats with banana and peanut butter', 480, 16, 70], ['Eggs and toast', 420, 24, 35], ['Greek yogurt with granola', 380, 22, 48]] },
  { category: 'lunch', time: '13:00', options: [['Dal bhat with chicken curry', 720, 38, 95], ['Chicken rice bowl', 650, 42, 80], ['Veg momo (10)', 560, 18, 82]] },
  { category: 'snack', time: '16:30', options: [['Protein shake', 180, 30, 6], ['Apple and almonds', 240, 6, 25], ['Roasted chana', 210, 11, 30]] },
  { category: 'dinner', time: '20:00', options: [['Grilled fish with vegetables', 520, 40, 30], ['Chicken thukpa', 560, 34, 60], ['Paneer with roti', 610, 28, 55]] },
] as const;
for (let offset = -20; offset <= 0; offset++) {
  const date = iso(dayAt(offset));
  MEALS.forEach((m, i) => {
    if (m.category === 'snack' && offset % 3 === 0) return;
    if (offset === 0 && i >= 2) return; // today is still going
    const [name, kcal, protein, carbs] = m.options[(offset + 21 + i) % m.options.length];
    const [h, min] = m.time.split(':').map(Number);
    const at = dayAt(offset, h, min);
    put('foodLogs', `nl_dummy_${date}_${i}`, {
      id: `nl_dummy_${date}_${i}`, date, name, category: m.category, kcal, protein, carbs, time: m.time,
      notes: '', estimateState: 'user-updated', createdAt: at.toISOString(), updatedAt: at.getTime(),
    });
  });
}

// ─── Write ───────────────────────────────────────────────────────────────────

const existing = await userRef.get();
if (existing.exists) {
  // Start from a clean slate so data from an older run (other dates) does not linger.
  await Promise.all(SUBCOLLECTIONS.map(c => db.recursiveDelete(userRef.collection(c))));
}

const ts = Timestamp.now();
await userRef.set({
  email: `dummy+${uid}@example.com`,
  displayName: clientName,
  role: 'trainee',
  status: 'active',
  modules: { ...planModules },
  expiresAt: trainerExpiresAt ?? null,
  source: 'invite',
  createdAt: existing.exists ? existing.get('createdAt') : ts,
  approvedAt: ts,
  approvedBy: trainerUid,
  trainerId: trainerUid,
  trainerName: trainer.displayName || trainer.email,
  trainerStatus: 'active',
  ...(trainerExpiresAt ? { trainerExpiresAt } : {}),
  trainerPlanModules: { ...planModules },
  targetsSetBy: 'self',
});

for (let i = 0; i < docs.length; i += 400) {
  const batch = db.batch();
  for (const d of docs.slice(i, i + 400)) batch.set(userRef.collection(d.path.split('/')[0]).doc(d.path.split('/')[1]), d.data);
  await batch.commit();
}

const counts = docs.reduce<Record<string, number>>((a, d) => { const c = d.path.split('/')[0]; a[c] = (a[c] ?? 0) + 1; return a; }, {});
console.log(`${existing.exists ? 'Refreshed' : 'Created'} dummy client "${clientName}" (users/${uid}) under ${trainerLabel} on ${where}.`);
console.log(`Seat ${others + 1} of ${seatLimit}. Data: ${Object.entries(counts).map(([c, k]) => `${k} ${c}`).join(', ')}.`);
console.log(`Remove it with: npm run seed:dummy-client -- --trainer ${trainerUid} --remove --yes`);
