import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, it } from 'vitest';
import {
  assertFails, assertSucceeds, initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp,
} from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';

// Data-subcollection rows of the rules test matrix (docs/spec/subscriptions.md §4a),
// plus the FirestoreSync contract: validation, tombstones and server-side LWW.

let env: RulesTestEnvironment;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const ts = (ms: number) => Timestamp.fromMillis(ms);
const future = ts(NOW + 30 * DAY);
const both = { workout: true, nutrition: true };
const workoutOnly = { workout: true, nutrition: false };

function base(role: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    email: `${role}@example.com`, displayName: role, role, status,
    expiresAt: future, modules: both, source: 'self-signup', createdAt: Timestamp.now(), ...extra,
  };
}
// Organizations (ADR 0005): each trainer below is the manager of their own org,
// and orgX also has a second coach (trainerX2). A client belongs to an org.
function org(extra: Record<string, unknown> = {}) {
  return {
    name: 'Team', contactName: '', contactEmail: '', contactPhone: '', logo: null, status: 'active',
    expiresAt: future, planModules: both, seatLimit: 5, coachLimit: 3,
    createdAt: Timestamp.now(), createdBy: 'adminUser', updatedAt: Timestamp.now(), ...extra,
  };
}
const ORGS: Record<string, Record<string, unknown>> = {
  orgX: org(),
  orgY: org(),
  orgZ: org({ planModules: workoutOnly }),
  orgOld: org({ expiresAt: ts(NOW - DAY) }),          // ended a day ago (clients in grace)
  orgLapsed: org({ expiresAt: ts(NOW - 8 * DAY) }),   // ended past the grace
  orgBanned: org({ status: 'disabled' }),
};
function coach(orgId: string, extra: Record<string, unknown> = {}) {
  return base('trainer', 'active', { expiresAt: null, orgId, orgRole: 'manager', ...extra });
}
function trainee(orgId: string, extra: Record<string, unknown> = {}) {
  return base('trainee', 'active', { orgId, ...extra });
}

const PROFILES: Record<string, Record<string, unknown>> = {
  alice: base('personal', 'active'),
  bob: base('personal', 'pending', { expiresAt: null }),
  grace: base('personal', 'active', { expiresAt: ts(NOW - 2 * DAY) }),     // in the 7-day grace
  expired: base('personal', 'active', { expiresAt: ts(NOW - 8 * DAY) }),   // past grace
  trialUser: base('personal', 'active', { trial: true, expiresAt: ts(NOW + 3 * DAY) }),
  trialEnded: base('personal', 'active', { trial: true, expiresAt: ts(NOW - DAY) }), // no grace after a trial
  disabled: base('personal', 'disabled'),
  noNutrition: base('personal', 'active', { modules: workoutOnly }),
  adminUser: base('admin', 'active', { expiresAt: null }),
  trainerX: coach('orgX'),
  trainerX2: coach('orgX', { orgRole: 'coach' }), // second coach of orgX
  trainerXOff: coach('orgX', { status: 'disabled', orgRole: 'coach' }), // a disabled coach profile in an active org
  trainerY: coach('orgY'),
  trainerZ: coach('orgZ'),
  trainerOld: coach('orgOld'),
  trainerLapsed: coach('orgLapsed'),
  trainerBanned: coach('orgBanned', { status: 'disabled' }),
  trainerBannedOrg: coach('orgBanned'),          // an active coach of a disabled org
  traineeT1: trainee('orgX', { leadCoachId: 'trainerX', leadCoachName: 'trainerX' }),
  traineeT2: trainee('orgY'),
  traineeZ: trainee('orgZ'),                     // nutrition off in the org's plan
  traineeOld: trainee('orgOld'),                 // own access fine, org ended a day ago (grace)
  traineeLapsed: trainee('orgLapsed'),           // own access fine, org ended past the grace
  traineeGrace: trainee('orgX', { expiresAt: ts(NOW - 2 * DAY) }),   // own access ended 2 days ago
  traineeEnded: trainee('orgX', { expiresAt: ts(NOW - 8 * DAY) }),   // past the grace
  traineeBanned: trainee('orgBanned'),
  traineeLocked: trainee('orgX', { targetsSetBy: 'trainer' }),
  traineeNoOrg: trainee('orgGone'),              // org doc missing: never writable
  carol: base('personal', 'active'),             // open, unaccepted invite from trainerX
  dave: base('personal', 'pending'),             // former client of orgX
  traineeNoWorkout: trainee('orgX', { modules: { workout: false, nutrition: true } }),
  traineeNoNutrition: trainee('orgX', { modules: workoutOnly }),
};

const db = (uid: string | null): Firestore =>
  (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore() as unknown as Firestore;
const ref = (as: string | null, owner: string, coll: string, id: string) => doc(db(as), 'users', owner, coll, id);

// ----- Valid documents -----
// Every client write stamps syncedAt with the server's time (change-only sync).
const stamp = () => serverTimestamp();

const session = (id: string, updatedAt = NOW) => ({
  id, date: '2026-12-10', startedAt: NOW - 3600_000, finishedAt: null, durationMs: null,
  workoutId: null, workoutName: 'Freestyle', unplanned: true,
  groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: [] }], notes: '', updatedAt, syncedAt: stamp(),
});
const workout = (id: string) => ({ id, name: 'Upper A', notes: '', groups: [], archived: false, updatedAt: NOW, syncedAt: stamp() });
const planDay = (date: string) => ({ date, workouts: [{ workoutId: 'w1', note: '' }], notes: '', updatedAt: NOW, syncedAt: stamp() });
const exercise = (id: string) => ({
  id, name: 'Landmine Press', muscleGroup: 'shoulders', secondaryMuscles: ['triceps'], equipment: 'barbell',
  category: 'muscle', videoUrl: null, defaultUnit: 'kg', source: 'custom', archived: false, updatedAt: NOW, syncedAt: stamp(),
});
const bodyweight = (date: string) => ({ date, weight: 81.4, unit: 'kg', notes: '', updatedAt: NOW, syncedAt: stamp() });
const bodyProfile = () => ({
  id: 'profile', name: 'Al', dateOfBirth: '1990-01-31', heightCm: 180, sex: 'male', activityLevel: 1.55,
  unit: 'kg', goalWeight: null, updatedAt: NOW, syncedAt: stamp(),
});
const foodLog = (id: string) => ({
  id, date: '2026-12-10', name: 'Dal Bhat', category: 'lunch', kcal: 650, protein: 22, carbs: 95,
  notes: '', estimateState: 'ai-triggered', createdAt: new Date(NOW).toISOString(), updatedAt: NOW, syncedAt: stamp(),
});
const target = (id: string, setBy: string) => ({
  id, date: '2026-12-10', targetCalories: 2400, calculatedMaintenance: 2700, weightAtTime: 81,
  note: '', setBy, setByRole: 'self', updatedAt: NOW, syncedAt: stamp(),
});
const assigned = (id: string, assignedBy: string, updatedAt = NOW) => ({
  id, date: '2026-12-14', sourceWorkoutId: 'w1', note: 'Go easy on the last set', assignedBy,
  assignedByName: 'Coach X', exercises: [],
  workout: { name: 'Upper A', notes: '', groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: [] }] },
  updatedAt, syncedAt: stamp(),
});
const comment = (id: string, authorId: string, updatedAt = NOW) => ({
  id, sessionId: 's1', text: 'Great depth on the squats.', authorId, authorName: 'Coach X',
  createdAt: NOW, updatedAt, syncedAt: stamp(),
});
const dayComment = (id: string, authorId: string, updatedAt = NOW) => ({
  id, date: '2026-12-10', text: 'Good protein today, add some veg at dinner.', authorId, authorName: 'Coach X',
  createdAt: NOW, updatedAt, syncedAt: stamp(),
});
const bottle = (id: string, updatedAt = NOW) => ({
  id, name: 'Gym tumbler', ml: 750, kind: 'tumbler', color: 'coral', order: 3, archived: false, updatedAt, syncedAt: stamp(),
});
const waterLog = (id: string, updatedAt = NOW) => ({
  id, date: '2026-12-10', ml: 500, bottleId: 'bt_default_500', time: '09:10',
  createdAt: new Date(NOW).toISOString(), updatedAt, syncedAt: stamp(),
});
const tomb = (updatedAt = NOW) => ({ deleted: true, updatedAt, syncedAt: stamp() });
const omit = (d: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== key));
const orgWorkout = (id: string, updatedBy: string) => ({
  id, name: 'Team Upper A', notes: '', groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: [] }],
  archived: false, tags: ['strength'], exercises: [], updatedBy, updatedByName: 'Coach', updatedAt: NOW,
});

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-raise-that-bar',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const fs = ctx.firestore() as unknown as Firestore;
    for (const [uid, p] of Object.entries(PROFILES)) await setDoc(doc(fs, 'users', uid), p);
    for (const [id, o] of Object.entries(ORGS)) await setDoc(doc(fs, 'orgs', id), o);
    await setDoc(doc(fs, 'orgs', 'orgX', 'workouts', 'ow1'), orgWorkout('ow1', 'trainerX'));
    for (const uid of ['alice', 'traineeT1', 'traineeT2', 'traineeBanned', 'carol', 'dave']) {
      await setDoc(doc(fs, 'users', uid, 'sessions', 's1'), session('s1'));
      await setDoc(doc(fs, 'users', uid, 'bodyweight', '2026-12-10'), bodyweight('2026-12-10'));
    }
    await setDoc(doc(fs, 'users', 'alice', 'sessions', 'newer'), session('newer', NOW));
    await setDoc(doc(fs, 'users', 'traineeT1', 'targets', 'cg_trainer'), { ...target('cg_trainer', 'trainerX'), setByRole: 'trainer' });
    await setDoc(doc(fs, 'users', 'traineeT1', 'programs', 'p1'), { assignedBy: 'trainerX', updatedAt: NOW });
    await setDoc(doc(fs, 'users', 'traineeT1', 'assignedWorkouts', 'aw1'), assigned('aw1', 'trainerX'));
    // Planned by trainerY back when traineeT1 was a client of orgY.
    await setDoc(doc(fs, 'users', 'traineeT1', 'assignedWorkouts', 'awOld'), assigned('awOld', 'trainerY'));
    await setDoc(doc(fs, 'users', 'traineeT1', 'sessionComments', 'c1'), comment('c1', 'trainerX'));
    // Written by trainerY back when traineeT1 was a client of orgY.
    await setDoc(doc(fs, 'users', 'traineeT1', 'sessionComments', 'cOld'), comment('cOld', 'trainerY'));
    await setDoc(doc(fs, 'users', 'traineeT1', 'nutritionComments', 'nc1'), dayComment('nc1', 'trainerX'));
    await setDoc(doc(fs, 'users', 'traineeT1', 'nutritionComments', 'ncOld'), dayComment('ncOld', 'trainerY'));
    await setDoc(doc(fs, 'users', 'traineeT1', 'bottles', 'bt_1'), bottle('bt_1'));
    await setDoc(doc(fs, 'users', 'traineeT1', 'waterLogs', 'wl_1'), waterLog('wl_1'));
    await setDoc(doc(fs, 'users', 'traineeT1', 'stats', 'training_2026'), {
      id: 'training_2026', year: 2026, sessions: {}, updatedAt: NOW, syncedAt: stamp(),
    });
  });
});

afterAll(async () => {
  await env?.cleanup();
});

describe('reads', () => {
  it('unauthenticated cannot read user data', async () => {
    await assertFails(getDoc(ref(null, 'alice', 'sessions', 's1')));
  });
  it('owner reads own data and lists a collection', async () => {
    await assertSucceeds(getDoc(ref('alice', 'alice', 'sessions', 's1')));
    await assertSucceeds(getDocs(collection(db('alice'), 'users', 'alice', 'sessions')));
  });
  it('user A cannot read user B data', async () => {
    await assertFails(getDoc(ref('bob', 'alice', 'sessions', 's1')));
    await assertFails(getDocs(collection(db('bob'), 'users', 'alice', 'bodyweight')));
  });
  it('coach reads a client of their org, including a list', async () => {
    await assertSucceeds(getDoc(ref('trainerX', 'traineeT1', 'sessions', 's1')));
    await assertSucceeds(getDoc(ref('trainerX', 'traineeT1', 'bodyweight', '2026-12-10')));
    await assertSucceeds(getDocs(collection(db('trainerX'), 'users', 'traineeT1', 'sessions')));
  });
  it('every coach of the org reads its clients, not just the lead coach', async () => {
    await assertSucceeds(getDoc(ref('trainerX2', 'traineeT1', 'sessions', 's1')));
    await assertSucceeds(getDocs(collection(db('trainerX2'), 'users', 'traineeT1', 'bodyweight')));
  });
  it('a disabled coach profile in an active org reads nothing', async () => {
    await assertFails(getDoc(ref('trainerXOff', 'traineeT1', 'sessions', 's1')));
  });
  it('a coach cannot read a fellow coach\'s own data', async () => {
    await assertFails(getDoc(ref('trainerX2', 'trainerX', 'sessions', 's1')));
  });
  it('coach cannot read a client of another org', async () => {
    await assertFails(getDoc(ref('trainerX', 'traineeT2', 'sessions', 's1')));
    await assertFails(getDocs(collection(db('trainerX'), 'users', 'traineeT2', 'sessions')));
  });
  it('trainer cannot read a personal user with an open, unaccepted invite', async () => {
    await assertFails(getDoc(ref('trainerX', 'carol', 'sessions', 's1')));
  });
  it('former trainer cannot read an ex-trainee after removal', async () => {
    await assertFails(getDoc(ref('trainerX', 'dave', 'sessions', 's1')));
  });
  it('a disabled trainer cannot read their trainee', async () => {
    await assertFails(getDoc(ref('trainerBanned', 'traineeBanned', 'sessions', 's1')));
  });
  it('an expired trainer still reads their trainee (read-only dashboard)', async () => {
    await assertSucceeds(getDocs(collection(db('trainerOld'), 'users', 'traineeOld', 'sessions')));
  });
  it('a client cannot read their coach\'s data or another client\'s', async () => {
    await assertFails(getDoc(ref('traineeT1', 'trainerX', 'sessions', 's1')));
    await assertFails(getDoc(ref('traineeT1', 'traineeLocked', 'sessions', 's1')));
  });
  it('admin cannot read any user data subcollection', async () => {
    await assertFails(getDoc(ref('adminUser', 'alice', 'sessions', 's1')));
    await assertFails(getDocs(collection(db('adminUser'), 'users', 'alice', 'bodyweight')));
  });
  it('collections without rules stay denied (programs)', async () => {
    await assertFails(getDoc(ref('traineeT1', 'traineeT1', 'programs', 'p1')));
    await assertFails(getDoc(ref('trainerX', 'traineeT1', 'programs', 'p1')));
  });
});

describe('owner writes by access state', () => {
  it('active personal user writes every collection', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'sessions', 'a1'), session('a1')));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'workouts', 'w1'), workout('w1')));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'plan', '2026-12-11'), planDay('2026-12-11')));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'exercises', 'ex_custom_1'), exercise('ex_custom_1')));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'bodyweight', '2026-12-11'), bodyweight('2026-12-11')));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'bodyProfile', 'profile'), bodyProfile()));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'foodLogs', 'nl_1'), foodLog('nl_1')));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'targets', 'cg_1'), target('cg_1', 'alice')));
  });
  it('personal user in the 7-day grace can still write', async () => {
    await assertSucceeds(setDoc(ref('grace', 'grace', 'sessions', 'g1'), session('g1')));
  });
  it('personal user past the grace is read-only', async () => {
    await assertFails(setDoc(ref('expired', 'expired', 'sessions', 'e1'), session('e1')));
    await assertFails(setDoc(ref('expired', 'expired', 'bodyweight', '2026-12-11'), bodyweight('2026-12-11')));
    await assertSucceeds(getDocs(collection(db('expired'), 'users', 'expired', 'sessions')));
  });
  it('pending and disabled users cannot write their data', async () => {
    await assertFails(setDoc(ref('bob', 'bob', 'sessions', 'b1'), session('b1')));
    await assertFails(setDoc(ref('disabled', 'disabled', 'bodyweight', '2026-12-11'), bodyweight('2026-12-11')));
  });
  it('admin writes own data (no expiry)', async () => {
    await assertSucceeds(setDoc(ref('adminUser', 'adminUser', 'sessions', 'ad1'), session('ad1')));
  });
  it('active trainee with an active trainer writes', async () => {
    await assertSucceeds(setDoc(ref('traineeT1', 'traineeT1', 'sessions', 't1'), session('t1')));
  });
  it('trainee in the 7-day grace after their access ends can still write', async () => {
    await assertSucceeds(setDoc(ref('traineeGrace', 'traineeGrace', 'sessions', 'tg1'), session('tg1')));
  });
  it('trainee past the grace is read-only', async () => {
    await assertFails(setDoc(ref('traineeEnded', 'traineeEnded', 'sessions', 'te1'), session('te1')));
    await assertSucceeds(getDocs(collection(db('traineeEnded'), 'users', 'traineeEnded', 'sessions')));
  });
  it('trainee whose trainer expired keeps the grace, then is read-only even with own access unexpired', async () => {
    await assertSucceeds(setDoc(ref('traineeOld', 'traineeOld', 'sessions', 'o1'), session('o1')));
    await assertFails(setDoc(ref('traineeLapsed', 'traineeLapsed', 'sessions', 'l1'), session('l1')));
    await assertFails(setDoc(ref('traineeLapsed', 'traineeLapsed', 'bodyweight', '2026-12-11'), bodyweight('2026-12-11')));
  });
  it('a free trial writes until it ends, with no grace after', async () => {
    await assertSucceeds(setDoc(ref('trialUser', 'trialUser', 'sessions', 'tr1'), session('tr1')));
    await assertFails(setDoc(ref('trialEnded', 'trialEnded', 'sessions', 'tr2'), session('tr2')));
    await assertSucceeds(getDocs(collection(db('trialEnded'), 'users', 'trialEnded', 'sessions')));
  });
  it('trainee of a disabled org is read-only', async () => {
    await assertFails(setDoc(ref('traineeBanned', 'traineeBanned', 'sessions', 'x1'), session('x1')));
  });
  it('a client whose org doc is missing cannot write', async () => {
    await assertFails(setDoc(ref('traineeNoOrg', 'traineeNoOrg', 'sessions', 'x1'), session('x1')));
  });
  it('a coach writes their own data while the org is open, not after', async () => {
    await assertSucceeds(setDoc(ref('trainerX2', 'trainerX2', 'sessions', 'c1'), session('c1')));
    await assertFails(setDoc(ref('trainerOld', 'trainerOld', 'sessions', 'c1'), session('c1')));
    await assertFails(setDoc(ref('trainerBannedOrg', 'trainerBannedOrg', 'sessions', 'c1'), session('c1')));
  });
  it('a user with no profile cannot write', async () => {
    await assertFails(setDoc(ref('ghost', 'ghost', 'sessions', 'g1'), session('g1')));
  });
});

describe('modules', () => {
  it('nutrition off on own profile blocks foodLogs and targets, not workouts or body data', async () => {
    await assertFails(setDoc(ref('noNutrition', 'noNutrition', 'foodLogs', 'nl_1'), foodLog('nl_1')));
    await assertFails(setDoc(ref('noNutrition', 'noNutrition', 'targets', 'cg_1'), target('cg_1', 'noNutrition')));
    await assertSucceeds(setDoc(ref('noNutrition', 'noNutrition', 'sessions', 'n1'), session('n1')));
    await assertSucceeds(setDoc(ref('noNutrition', 'noNutrition', 'bodyweight', '2026-12-11'), bodyweight('2026-12-11')));
  });
  it('nutrition off in the trainer\'s plan blocks a trainee\'s foodLogs', async () => {
    await assertFails(setDoc(ref('traineeZ', 'traineeZ', 'foodLogs', 'nl_1'), foodLog('nl_1')));
    await assertSucceeds(setDoc(ref('traineeZ', 'traineeZ', 'sessions', 'z1'), session('z1')));
  });
});

describe('trainer writes to trainee data: denied', () => {
  it('cannot write the trainee\'s bodyweight or body profile', async () => {
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'bodyweight', '2026-12-11'), bodyweight('2026-12-11')));
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'bodyProfile', 'profile'), bodyProfile()));
  });
  it('cannot write the trainee\'s targets from the client', async () => {
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'targets', 'cg_x'), target('cg_x', 'trainerX')));
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'targets', 'cg_x'),
      { ...target('cg_x', 'trainerX'), setByRole: 'trainer' }));
  });
  it('cannot write the trainee\'s sessions or food logs', async () => {
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'sessions', 's9'), session('s9')));
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'foodLogs', 'nl_9'), foodLog('nl_9')));
  });
});

describe('targets', () => {
  it('trainee cannot write targets once targetsSetBy == trainer', async () => {
    await assertFails(setDoc(ref('traineeLocked', 'traineeLocked', 'targets', 'cg_1'), target('cg_1', 'traineeLocked')));
  });
  it('owner cannot claim a target was set by the trainer or by someone else', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'targets', 'cg_2'), { ...target('cg_2', 'alice'), setByRole: 'trainer' }));
    await assertFails(setDoc(ref('alice', 'alice', 'targets', 'cg_3'), target('cg_3', 'trainerX')));
  });
  it('owner cannot change or tombstone a trainer-set target', async () => {
    await assertFails(setDoc(ref('traineeT1', 'traineeT1', 'targets', 'cg_trainer'), target('cg_trainer', 'traineeT1')));
    await assertFails(setDoc(ref('traineeT1', 'traineeT1', 'targets', 'cg_trainer'), tomb()));
  });
  it('owner sets daily gram targets with the kcal target: whole grams 0..2000', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'targets', 'cg_g1'),
      { ...target('cg_g1', 'alice'), proteinG: 150, carbsG: 250, fatG: 70, fiberG: 35 }));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'targets', 'cg_g2'), { ...target('cg_g2', 'alice'), proteinG: 0 }));
    await assertFails(setDoc(ref('alice', 'alice', 'targets', 'cg_g3'), { ...target('cg_g3', 'alice'), proteinG: 2001 }));
    await assertFails(setDoc(ref('alice', 'alice', 'targets', 'cg_g4'), { ...target('cg_g4', 'alice'), fatG: -1 }));
    await assertFails(setDoc(ref('alice', 'alice', 'targets', 'cg_g5'), { ...target('cg_g5', 'alice'), fiberG: 30.5 }));
    await assertFails(setDoc(ref('alice', 'alice', 'targets', 'cg_g6'), { ...target('cg_g6', 'alice'), carbsG: '200' }));
    await assertFails(setDoc(ref('alice', 'alice', 'targets', 'cg_g7'), { ...target('cg_g7', 'alice'), sugarG: 50 }));
  });
});

describe('validation', () => {
  it('rejects unknown fields (schema pollution)', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'v1'), { ...session('v1'), extra: 'x' }));
    await assertFails(setDoc(ref('alice', 'alice', 'bodyweight', '2026-12-12'), { ...bodyweight('2026-12-12'), isAdmin: true }));
  });
  it('rejects missing required fields', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'v2'), omit(session('v2'), 'groups')));
    await assertFails(setDoc(ref('alice', 'alice', 'bodyweight', '2026-12-12'), omit(bodyweight('2026-12-12'), 'updatedAt')));
  });
  it('rejects wrong types', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'bodyweight', '2026-12-12'), { ...bodyweight('2026-12-12'), weight: '81' }));
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'v3'), { ...session('v3'), groups: 'none' }));
    await assertFails(setDoc(ref('alice', 'alice', 'foodLogs', 'nl_v'), { ...foodLog('nl_v'), estimateState: 'guess' }));
  });
  it('rejects oversized strings and lists', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'v4'), { ...session('v4'), notes: 'x'.repeat(5001) }));
    await assertFails(setDoc(ref('alice', 'alice', 'workouts', 'w9'), { ...workout('w9'), groups: Array(51).fill({}) }));
  });
  it('rejects out-of-range numbers', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'bodyweight', '2026-12-12'), { ...bodyweight('2026-12-12'), weight: -5 }));
    await assertFails(setDoc(ref('alice', 'alice', 'foodLogs', 'nl_n'), { ...foodLog('nl_n'), kcal: -1 }));
  });
  it('food logs carry fat and fiber grams (0..5000)', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'foodLogs', 'nl_f1'), { ...foodLog('nl_f1'), fat: 18.5, fiber: 9 }));
    await assertFails(setDoc(ref('alice', 'alice', 'foodLogs', 'nl_f2'), { ...foodLog('nl_f2'), fat: -1 }));
    await assertFails(setDoc(ref('alice', 'alice', 'foodLogs', 'nl_f3'), { ...foodLog('nl_f3'), fiber: 5001 }));
    await assertFails(setDoc(ref('alice', 'alice', 'foodLogs', 'nl_f4'), { ...foodLog('nl_f4'), fiber: '9' }));
  });
  it('the doc id must match the record key', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'other'), session('v5')));
    await assertFails(setDoc(ref('alice', 'alice', 'bodyweight', '2026-12-13'), bodyweight('2026-12-12')));
    await assertFails(setDoc(ref('alice', 'alice', 'bodyProfile', 'other'), bodyProfile()));
  });
  it('dates must be YYYY-MM-DD', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'v6'), { ...session('v6'), date: '10/12/2026' }));
  });
  it('only custom exercises sync', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'exercises', 'ex_pullup'), { ...exercise('ex_pullup'), source: 'library' }));
  });
  it('updatedAt may not be far in the future', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'v7'), session('v7', NOW + 2 * DAY)));
  });
  it('an update is validated too (create valid, then corrupt)', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'sessions', 'v8'), session('v8')));
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'v8'), { ...session('v8', NOW + 1), notes: 'x'.repeat(6000) }));
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'v8'), { id: 'v8', updatedAt: NOW + 1, syncedAt: stamp() }));
  });
});

describe('hydration (bottles, waterLogs; docs/spec/nutrition.md §6)', () => {
  it('owner writes a bottle and a water log, and tombstones them', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'bottles', 'bt_a'), bottle('bt_a', NOW - 10)));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'bottles', 'bt_default_500'),
      { id: 'bt_default_500', name: '', ml: 500, kind: 'bottle', color: 'ocean', order: 1, archived: true, updatedAt: NOW, syncedAt: stamp() }));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'bottles', 'bt_a'), tomb(NOW)));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_a'), waterLog('wl_a', NOW - 10)));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_b'), { ...waterLog('wl_b'), bottleId: null, ml: 120 }));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_a'), tomb(NOW)));
    await assertFails(deleteDoc(ref('alice', 'alice', 'waterLogs', 'wl_b')));
  });
  it('bottles are validated: size, kind, colour, name, no extra fields', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'bottles', 'bt_v1'), { ...bottle('bt_v1'), ml: 49 }));
    await assertFails(setDoc(ref('alice', 'alice', 'bottles', 'bt_v2'), { ...bottle('bt_v2'), ml: 3001 }));
    await assertFails(setDoc(ref('alice', 'alice', 'bottles', 'bt_v3'), { ...bottle('bt_v3'), kind: 'bucket' }));
    await assertFails(setDoc(ref('alice', 'alice', 'bottles', 'bt_v4'), { ...bottle('bt_v4'), color: '#ff0000' }));
    await assertFails(setDoc(ref('alice', 'alice', 'bottles', 'bt_v5'), { ...bottle('bt_v5'), name: 'x'.repeat(41) }));
    await assertFails(setDoc(ref('alice', 'alice', 'bottles', 'bt_v6'), { ...bottle('bt_v6'), sticker: 'star' }));
    await assertFails(setDoc(ref('alice', 'alice', 'bottles', 'bt_v7'), { ...bottle('bt_v7'), id: 'other' }));
    await assertFails(setDoc(ref('alice', 'alice', 'bottles', 'bt_v8'), omit(bottle('bt_v8'), 'kind')));
  });
  it('water logs are validated: amount, date, bottle, no extra fields', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_v1'), { ...waterLog('wl_v1'), ml: 0 }));
    await assertFails(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_v2'), { ...waterLog('wl_v2'), ml: 3001 }));
    await assertFails(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_v3'), { ...waterLog('wl_v3'), date: '10/12/2026' }));
    await assertFails(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_v4'), { ...waterLog('wl_v4'), bottleId: 5 }));
    await assertFails(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_v5'), { ...waterLog('wl_v5'), kcal: 0 }));
    await assertFails(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_v6'), omit(waterLog('wl_v6'), 'date')));
  });
  it('an older write cannot overwrite a newer water log', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_n'), waterLog('wl_n', NOW)));
    await assertFails(setDoc(ref('alice', 'alice', 'waterLogs', 'wl_n'), tomb(NOW - 1000)));
  });
  it('the org\'s coaches read a client\'s bottles and water; others do not', async () => {
    await assertSucceeds(getDoc(ref('trainerX', 'traineeT1', 'bottles', 'bt_1')));
    await assertSucceeds(getDocs(collection(db('trainerX2'), 'users', 'traineeT1', 'waterLogs')));
    await assertFails(getDoc(ref('trainerY', 'traineeT1', 'waterLogs', 'wl_1')));
    await assertFails(getDoc(ref('bob', 'traineeT1', 'bottles', 'bt_1')));
  });
  it('coaches cannot write a client\'s bottles or water', async () => {
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'bottles', 'bt_x'), bottle('bt_x')));
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'waterLogs', 'wl_x'), waterLog('wl_x')));
  });
  it('the nutrition module gates them', async () => {
    await assertFails(setDoc(ref('noNutrition', 'noNutrition', 'bottles', 'bt_1'), bottle('bt_1')));
    await assertFails(setDoc(ref('noNutrition', 'noNutrition', 'waterLogs', 'wl_1'), waterLog('wl_1')));
    await assertFails(setDoc(ref('traineeZ', 'traineeZ', 'waterLogs', 'wl_1'), waterLog('wl_1')));
    await assertFails(setDoc(ref('expired', 'expired', 'waterLogs', 'wl_1'), waterLog('wl_1')));
  });
  it('the body profile takes a water goal of 500..8000 ml, or null', async () => {
    await assertSucceeds(setDoc(ref('carol', 'carol', 'bodyProfile', 'profile'), { ...bodyProfile(), waterGoalMl: 2500 }));
    await assertSucceeds(setDoc(ref('carol', 'carol', 'bodyProfile', 'profile'), { ...bodyProfile(), waterGoalMl: null, updatedAt: NOW + 1 }));
    await assertFails(setDoc(ref('carol', 'carol', 'bodyProfile', 'profile'), { ...bodyProfile(), waterGoalMl: 499, updatedAt: NOW + 2 }));
    await assertFails(setDoc(ref('carol', 'carol', 'bodyProfile', 'profile'), { ...bodyProfile(), waterGoalMl: 8001, updatedAt: NOW + 2 }));
  });
  it('the body profile takes a diet for protein ideas', async () => {
    await assertSucceeds(setDoc(ref('carol', 'carol', 'bodyProfile', 'profile'), { ...bodyProfile(), diet: 'veg', updatedAt: NOW + 10 }));
    await assertSucceeds(setDoc(ref('carol', 'carol', 'bodyProfile', 'profile'), { ...bodyProfile(), diet: null, updatedAt: NOW + 11 }));
    await assertFails(setDoc(ref('carol', 'carol', 'bodyProfile', 'profile'), { ...bodyProfile(), diet: 'vegan', updatedAt: NOW + 12 }));
  });
  it('the body profile takes the nutrients the user sees: all four as booleans, or null', async () => {
    const bp = (nutrients: unknown, n: number) => setDoc(ref('carol', 'carol', 'bodyProfile', 'profile'), { ...bodyProfile(), nutrients, updatedAt: NOW + n });
    await assertSucceeds(bp({ protein: true, carbs: true, fiber: false, fat: true }, 20));
    await assertSucceeds(bp(null, 21));
    await assertFails(bp({ protein: true, carbs: true, fiber: true }, 22));
    await assertFails(bp({ protein: true, carbs: true, fiber: true, fat: true, sugar: true }, 22));
    await assertFails(bp({ protein: true, carbs: true, fiber: true, fat: 'yes' }, 22));
  });
  it('an own target may carry a whole-ml water goal', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'targets', 'cg_w1'), { ...target('cg_w1', 'alice'), waterMl: 3000 }));
    await assertFails(setDoc(ref('alice', 'alice', 'targets', 'cg_w2'), { ...target('cg_w2', 'alice'), waterMl: 400 }));
    await assertFails(setDoc(ref('alice', 'alice', 'targets', 'cg_w3'), { ...target('cg_w3', 'alice'), waterMl: 2500.5 }));
  });
});

describe('tombstones and last-write-wins', () => {
  it('owner replaces a record with a tombstone', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'sessions', 't1'), session('t1', NOW - 10)));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'sessions', 't1'), tomb(NOW)));
  });
  it('a tombstone carries nothing but deleted, updatedAt and syncedAt', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 't2'), { ...tomb(), notes: 'x' }));
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 't2'), { deleted: false, updatedAt: NOW, syncedAt: stamp() }));
  });
  it('hard deletes are denied, even for the owner', async () => {
    await assertFails(deleteDoc(ref('alice', 'alice', 'sessions', 's1')));
  });
  it('an older write cannot overwrite a newer doc', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'newer'), session('newer', NOW - 1000)));
    await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'newer'), tomb(NOW - 1000)));
  });
  it('the same or a newer updatedAt is accepted', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'sessions', 'newer'), session('newer', NOW)));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'sessions', 'newer'), session('newer', NOW + 5)));
  });
  it('a newer write can bring a tombstoned record back', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'workouts', 'wt'), workout('wt')));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'workouts', 'wt'), tomb(NOW + 1)));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'workouts', 'wt'), { ...workout('wt'), updatedAt: NOW + 2 }));
  });
  it('the body profile cannot be tombstoned', async () => {
    await assertFails(setDoc(ref('alice', 'alice', 'bodyProfile', 'profile'), tomb(NOW + 10)));
  });
});

describe('trainer-planned workouts (assignedWorkouts)', () => {
  it('the client and their trainer read them; nobody else does', async () => {
    await assertSucceeds(getDoc(ref('traineeT1', 'traineeT1', 'assignedWorkouts', 'aw1')));
    await assertSucceeds(getDocs(collection(db('trainerX'), 'users', 'traineeT1', 'assignedWorkouts')));
    await assertFails(getDoc(ref('trainerY', 'traineeT1', 'assignedWorkouts', 'aw1')));
    await assertFails(getDoc(ref('alice', 'traineeT1', 'assignedWorkouts', 'aw1')));
    await assertFails(getDoc(ref('adminUser', 'traineeT1', 'assignedWorkouts', 'aw1')));
  });
  it('a coach plans, moves and removes workouts', async () => {
    await assertSucceeds(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'awNew'), assigned('awNew', 'trainerX')));
    // Every update names the coach saving it (updatedBy), the creator included.
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'awNew'),
      { ...assigned('awNew', 'trainerX', NOW + 4), date: '2026-12-15' }));
    await assertSucceeds(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'awNew'),
      { ...assigned('awNew', 'trainerX', NOW + 5), date: '2026-12-15', updatedBy: 'trainerX' }));
    await assertSucceeds(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'awNew'), tomb(NOW + 10)));
  });
  it('the client cannot write them, not even to remove one', async () => {
    await assertFails(setDoc(ref('traineeT1', 'traineeT1', 'assignedWorkouts', 'aw1'), assigned('aw1', 'trainerX', NOW + 5)));
    await assertFails(setDoc(ref('traineeT1', 'traineeT1', 'assignedWorkouts', 'aw1'), tomb(NOW + 5)));
    await assertFails(setDoc(ref('traineeT1', 'traineeT1', 'assignedWorkouts', 'mine'), assigned('mine', 'traineeT1')));
    await assertFails(deleteDoc(ref('traineeT1', 'traineeT1', 'assignedWorkouts', 'aw1')));
  });
  it('a trainer writes only as themselves, only for their own clients', async () => {
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'forged'), assigned('forged', 'trainerY')));
    await assertFails(setDoc(ref('trainerY', 'traineeT1', 'assignedWorkouts', 'x1'), assigned('x1', 'trainerY')));
    await assertFails(setDoc(ref('trainerX', 'alice', 'assignedWorkouts', 'x2'), assigned('x2', 'trainerX')));
    await assertFails(setDoc(ref('alice', 'alice', 'assignedWorkouts', 'x3'), assigned('x3', 'alice')));
  });
  it('another coach of the org edits what a fellow coach planned, keeping assignedBy, as updatedBy', async () => {
    const r = ref('trainerX2', 'traineeT1', 'assignedWorkouts', 'shared');
    await assertSucceeds(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'shared'), assigned('shared', 'trainerX')));
    await assertSucceeds(setDoc(r, { ...assigned('shared', 'trainerX', NOW + 5), updatedBy: 'trainerX2', updatedByName: 'Coach X2' }));
    // Without updatedBy, or as someone else, or claiming to be the creator: denied.
    await assertFails(setDoc(r, assigned('shared', 'trainerX', NOW + 6)));
    await assertFails(setDoc(r, { ...assigned('shared', 'trainerX', NOW + 6), updatedBy: 'trainerX' }));
    await assertFails(setDoc(r, { ...assigned('shared', 'trainerX2', NOW + 6), updatedBy: 'trainerX2' }));
    await assertSucceeds(setDoc(r, tomb(NOW + 7)));
  });
  it('a coach creates only as themselves (assignedBy == caller)', async () => {
    await assertFails(setDoc(ref('trainerX2', 'traineeT1', 'assignedWorkouts', 'as1'), assigned('as1', 'trainerX')));
    await assertSucceeds(setDoc(ref('trainerX2', 'traineeT1', 'assignedWorkouts', 'as1'), assigned('as1', 'trainerX2')));
  });
  it('a coach may edit or remove what a former coach planned, keeping who planned it', async () => {
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'awOld'), assigned('awOld', 'trainerX', NOW + 5)));
    await assertFails(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'awOld'),
      { ...assigned('awOld', 'trainerX', NOW + 5), updatedBy: 'trainerX' }));
    await assertSucceeds(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'awOld'),
      { ...assigned('awOld', 'trainerY', NOW + 5), updatedBy: 'trainerX' }));
    await assertSucceeds(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'awOld'), tomb(NOW + 6)));
  });
  it('a coach of an ended or disabled org cannot plan, nor a disabled coach; nor with the client\'s workout module off', async () => {
    await assertFails(setDoc(ref('trainerOld', 'traineeOld', 'assignedWorkouts', 'o1'), assigned('o1', 'trainerOld')));
    await assertFails(setDoc(ref('trainerBanned', 'traineeBanned', 'assignedWorkouts', 'b1'), assigned('b1', 'trainerBanned')));
    await assertFails(setDoc(ref('trainerBannedOrg', 'traineeBanned', 'assignedWorkouts', 'b2'), assigned('b2', 'trainerBannedOrg')));
    await assertFails(setDoc(ref('trainerXOff', 'traineeT1', 'assignedWorkouts', 'd1'), assigned('d1', 'trainerXOff')));
    await assertFails(setDoc(ref('trainerX', 'traineeNoWorkout', 'assignedWorkouts', 'n1'), assigned('n1', 'trainerX')));
  });
  it('validates the doc and keeps last-write-wins', async () => {
    const w = (d: Record<string, unknown>) => setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'v1'), d);
    await assertFails(w({ ...assigned('v1', 'trainerX'), extra: 1 }));
    await assertFails(w(omit(assigned('v1', 'trainerX'), 'workout')));
    await assertFails(w({ ...assigned('v1', 'trainerX'), workout: { name: '', groups: [] } }));
    await assertFails(w({ ...assigned('v1', 'trainerX'), workout: { name: 'A', groups: [], secret: 1 } }));
    await assertFails(w({ ...assigned('v1', 'trainerX'), date: '14/12/2026' }));
    await assertFails(w({ ...assigned('v1', 'trainerX'), id: 'other' }));
    await assertSucceeds(w(assigned('v1', 'trainerX', NOW + 20)));
    await assertFails(w({ ...assigned('v1', 'trainerX', NOW + 10), updatedBy: 'trainerX' }));
    await assertSucceeds(w({ ...assigned('v1', 'trainerX', NOW + 30), updatedBy: 'trainerX' }));
  });
  it('a session may record which planned workout it came from', async () => {
    await assertSucceeds(setDoc(ref('traineeT1', 'traineeT1', 'sessions', 'fromPlan'), { ...session('fromPlan'), assignedId: 'aw1' }));
    await assertFails(setDoc(ref('traineeT1', 'traineeT1', 'sessions', 'badRef'), { ...session('badRef'), assignedId: 42 }));
  });
});

describe('trainer comments on sessions (sessionComments)', () => {
  const c = (as: string, id: string, uid = 'traineeT1') => ref(as, uid, 'sessionComments', id);

  it('the client and their trainer read them; nobody else does', async () => {
    await assertSucceeds(getDoc(c('traineeT1', 'c1')));
    await assertSucceeds(getDocs(collection(db('traineeT1'), 'users', 'traineeT1', 'sessionComments')));
    await assertSucceeds(getDocs(collection(db('trainerX'), 'users', 'traineeT1', 'sessionComments')));
    await assertFails(getDoc(c('trainerY', 'c1')));
    await assertFails(getDoc(c('alice', 'c1')));
    await assertFails(getDoc(c('adminUser', 'c1')));
  });
  it('the current trainer adds, edits and removes their comments', async () => {
    await assertSucceeds(setDoc(c('trainerX', 'cNew'), comment('cNew', 'trainerX')));
    await assertSucceeds(setDoc(c('trainerX', 'cNew'), { ...comment('cNew', 'trainerX', NOW + 5), text: 'Edited.' }));
    await assertSucceeds(setDoc(c('trainerX', 'cNew'), tomb(NOW + 10)));
    await assertFails(deleteDoc(c('trainerX', 'c1')));
  });
  it('the client cannot write them', async () => {
    await assertFails(setDoc(c('traineeT1', 'c1'), { ...comment('c1', 'trainerX', NOW + 5), text: 'Changed.' }));
    await assertFails(setDoc(c('traineeT1', 'c1'), tomb(NOW + 5)));
    await assertFails(setDoc(c('traineeT1', 'mine'), comment('mine', 'traineeT1')));
    await assertFails(deleteDoc(c('traineeT1', 'c1')));
  });
  it('a trainer writes only as themselves, only for their own clients, only over their own comments', async () => {
    await assertFails(setDoc(c('trainerX', 'forged'), comment('forged', 'trainerY')));
    await assertFails(setDoc(c('trainerY', 'y1'), comment('y1', 'trainerY')));
    await assertFails(setDoc(c('trainerX', 'x2', 'alice'), comment('x2', 'trainerX')));
    await assertFails(setDoc(c('trainerX', 'cOld'), comment('cOld', 'trainerX', NOW + 5)));
    await assertFails(setDoc(c('trainerX', 'cOld'), tomb(NOW + 5)));
  });
  it('an expired or disabled trainer cannot comment; nor with the client\'s workout module off', async () => {
    await assertFails(setDoc(c('trainerOld', 'o1', 'traineeOld'), comment('o1', 'trainerOld')));
    await assertFails(setDoc(c('trainerBanned', 'b1', 'traineeBanned'), comment('b1', 'trainerBanned')));
    await assertFails(setDoc(c('trainerX', 'n1', 'traineeNoWorkout'), comment('n1', 'trainerX')));
  });
  it('validates the comment', async () => {
    const w = (d: Record<string, unknown>) => setDoc(c('trainerX', 'v1'), d);
    await assertFails(w({ ...comment('v1', 'trainerX'), extra: 1 }));
    await assertFails(w(omit(comment('v1', 'trainerX'), 'authorName')));
    await assertFails(w({ ...comment('v1', 'trainerX'), text: '' }));
    await assertFails(w({ ...comment('v1', 'trainerX'), text: 'x'.repeat(2001) }));
    await assertFails(w({ ...comment('v1', 'trainerX'), sessionId: '' }));
    await assertFails(w({ ...comment('v1', 'trainerX'), id: 'other' }));
    await assertFails(w({ ...comment('v1', 'trainerX'), createdAt: NOW + 2 * 86400000 }));
    await assertFails(w({ ...comment('v1', 'trainerX'), createdAt: 'yesterday' }));
    await assertSucceeds(w(comment('v1', 'trainerX')));
  });
  it('keeps last-write-wins, the session and the creation time', async () => {
    const w = (d: Record<string, unknown>) => setDoc(c('trainerX', 'v2'), d);
    await assertSucceeds(w(comment('v2', 'trainerX', NOW + 20)));
    await assertFails(w(comment('v2', 'trainerX', NOW + 10)));
    await assertFails(w({ ...comment('v2', 'trainerX', NOW + 30), sessionId: 'other' }));
    await assertFails(w({ ...comment('v2', 'trainerX', NOW + 30), createdAt: NOW - 1000 }));
    await assertSucceeds(w({ ...comment('v2', 'trainerX', NOW + 30), text: 'Still the same comment.' }));
  });
});

describe('trainer comments on days of eating (nutritionComments)', () => {
  const c = (as: string, id: string, uid = 'traineeT1') => ref(as, uid, 'nutritionComments', id);

  it('the client and their trainer read them; nobody else does', async () => {
    await assertSucceeds(getDoc(c('traineeT1', 'nc1')));
    await assertSucceeds(getDocs(collection(db('traineeT1'), 'users', 'traineeT1', 'nutritionComments')));
    await assertSucceeds(getDocs(collection(db('trainerX'), 'users', 'traineeT1', 'nutritionComments')));
    await assertFails(getDoc(c('trainerY', 'nc1')));
    await assertFails(getDoc(c('alice', 'nc1')));
    await assertFails(getDoc(c('adminUser', 'nc1')));
  });
  it('the current trainer adds, edits and removes their comments', async () => {
    await assertSucceeds(setDoc(c('trainerX', 'ncNew'), dayComment('ncNew', 'trainerX')));
    await assertSucceeds(setDoc(c('trainerX', 'ncNew'), { ...dayComment('ncNew', 'trainerX', NOW + 5), text: 'Edited.' }));
    await assertSucceeds(setDoc(c('trainerX', 'ncNew'), tomb(NOW + 10)));
    await assertFails(deleteDoc(c('trainerX', 'nc1')));
  });
  it('the client cannot write them', async () => {
    await assertFails(setDoc(c('traineeT1', 'nc1'), { ...dayComment('nc1', 'trainerX', NOW + 5), text: 'Changed.' }));
    await assertFails(setDoc(c('traineeT1', 'nc1'), tomb(NOW + 5)));
    await assertFails(setDoc(c('traineeT1', 'mine'), dayComment('mine', 'traineeT1')));
    await assertFails(setDoc(c('alice', 'own', 'alice'), dayComment('own', 'alice')));
    await assertFails(deleteDoc(c('traineeT1', 'nc1')));
  });
  it('a trainer writes only as themselves, only for their own clients, only over their own comments', async () => {
    await assertFails(setDoc(c('trainerX', 'forged'), dayComment('forged', 'trainerY')));
    await assertFails(setDoc(c('trainerY', 'y1'), dayComment('y1', 'trainerY')));
    await assertFails(setDoc(c('trainerX', 'x2', 'alice'), dayComment('x2', 'trainerX')));
    await assertFails(setDoc(c('trainerX', 'ncOld'), dayComment('ncOld', 'trainerX', NOW + 5)));
    await assertFails(setDoc(c('trainerX', 'ncOld'), tomb(NOW + 5)));
  });
  it('needs the client\'s nutrition module, not the workout one, and a trainer who may write', async () => {
    await assertFails(setDoc(c('trainerX', 'n1', 'traineeNoNutrition'), dayComment('n1', 'trainerX')));
    await assertSucceeds(setDoc(c('trainerX', 'n2', 'traineeNoWorkout'), dayComment('n2', 'trainerX')));
    await assertFails(setDoc(c('trainerOld', 'o1', 'traineeOld'), dayComment('o1', 'trainerOld')));
    await assertFails(setDoc(c('trainerBanned', 'b1', 'traineeBanned'), dayComment('b1', 'trainerBanned')));
  });
  it('validates the comment', async () => {
    const w = (d: Record<string, unknown>) => setDoc(c('trainerX', 'v1'), d);
    await assertFails(w({ ...dayComment('v1', 'trainerX'), extra: 1 }));
    await assertFails(w({ ...dayComment('v1', 'trainerX'), sessionId: 's1' }));
    await assertFails(w(omit(dayComment('v1', 'trainerX'), 'authorName')));
    await assertFails(w(omit(dayComment('v1', 'trainerX'), 'date')));
    await assertFails(w({ ...dayComment('v1', 'trainerX'), date: '10/12/2026' }));
    await assertFails(w({ ...dayComment('v1', 'trainerX'), text: '' }));
    await assertFails(w({ ...dayComment('v1', 'trainerX'), text: 'x'.repeat(2001) }));
    await assertFails(w({ ...dayComment('v1', 'trainerX'), id: 'other' }));
    await assertFails(w({ ...dayComment('v1', 'trainerX'), createdAt: NOW + 2 * 86400000 }));
    await assertFails(w({ ...dayComment('v1', 'trainerX'), createdAt: 'yesterday' }));
    await assertSucceeds(w(dayComment('v1', 'trainerX')));
  });
  it('keeps last-write-wins, the day and the creation time', async () => {
    const w = (d: Record<string, unknown>) => setDoc(c('trainerX', 'v2'), d);
    await assertSucceeds(w(dayComment('v2', 'trainerX', NOW + 20)));
    await assertFails(w(dayComment('v2', 'trainerX', NOW + 10)));
    await assertFails(w({ ...dayComment('v2', 'trainerX', NOW + 30), date: '2026-12-11' }));
    await assertFails(w({ ...dayComment('v2', 'trainerX', NOW + 30), createdAt: NOW - 1000 }));
    await assertSucceeds(w({ ...dayComment('v2', 'trainerX', NOW + 30), text: 'Still the same comment.' }));
  });
  it('needs syncedAt == request.time', async () => {
    const d = dayComment('st5', 'trainerX');
    for (const bad of [omit(d, 'syncedAt'), { ...d, syncedAt: Timestamp.now() }, { ...d, syncedAt: NOW }]) {
      await assertFails(setDoc(c('trainerX', 'st5'), bad));
    }
    await assertSucceeds(setDoc(c('trainerX', 'st5'), d));
  });
});

describe('workout tags', () => {
  const w = (d: Record<string, unknown>) => setDoc(ref('alice', 'alice', 'workouts', 'tagged'), { ...workout('tagged'), ...d, updatedAt: Date.now() });
  it('accepts up to 10 short tags, or none', async () => {
    await assertSucceeds(w({ tags: ['push', 'week 1'] }));
    await assertSucceeds(w({ tags: [] }));
    await assertSucceeds(w({ tags: Array.from({ length: 10 }, (_, i) => `tag ${i} ${'x'.repeat(34)}`) }));
    await assertSucceeds(w({}));
  });
  it('refuses more than 10, empty or non-string tags, or a non-list', async () => {
    await assertFails(w({ tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }));
    await assertFails(w({ tags: ['push', ''] }));
    await assertFails(w({ tags: ['push', 3] }));
    await assertFails(w({ tags: [{ name: 'push' }] }));
    await assertFails(w({ tags: 'push' }));
    await assertFails(w({ tags: ['push', 'x'.repeat(41)] }));
    await assertFails(w({ tags: Array.from({ length: 10 }, (_, i) => (i === 9 ? 7 : `t${i}`)) }));
    await assertSucceeds(w({ tags: ['x'.repeat(40)] }));
  });
});

describe('syncedAt: every write is stamped with the server time', () => {
  const variants = (d: Record<string, unknown>) => ({
    missing: omit(d, 'syncedAt'),
    clientClock: { ...d, syncedAt: Timestamp.now() },
    number: { ...d, syncedAt: NOW },
  });

  it('owner docs need syncedAt == request.time', async () => {
    for (const bad of Object.values(variants(session('st1')))) {
      await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'st1'), bad));
    }
    await assertSucceeds(setDoc(ref('alice', 'alice', 'sessions', 'st1'), session('st1')));
  });
  it('owner tombstones need it too', async () => {
    for (const bad of Object.values(variants(tomb(NOW + 1)))) {
      await assertFails(setDoc(ref('alice', 'alice', 'sessions', 'st1'), bad));
    }
    await assertSucceeds(setDoc(ref('alice', 'alice', 'sessions', 'st1'), tomb(NOW + 1)));
  });
  it('a re-push with the same updatedAt only refreshes syncedAt', async () => {
    await assertSucceeds(setDoc(ref('alice', 'alice', 'workouts', 'st2'), workout('st2')));
    await assertSucceeds(setDoc(ref('alice', 'alice', 'workouts', 'st2'), workout('st2')));
  });
  it('trainer-planned workouts need it', async () => {
    for (const bad of Object.values(variants(assigned('st3', 'trainerX')))) {
      await assertFails(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'st3'), bad));
    }
    await assertSucceeds(setDoc(ref('trainerX', 'traineeT1', 'assignedWorkouts', 'st3'), assigned('st3', 'trainerX')));
  });
  it('trainer comments need it', async () => {
    for (const bad of Object.values(variants(comment('st4', 'trainerX')))) {
      await assertFails(setDoc(ref('trainerX', 'traineeT1', 'sessionComments', 'st4'), bad));
    }
    await assertSucceeds(setDoc(ref('trainerX', 'traineeT1', 'sessionComments', 'st4'), comment('st4', 'trainerX')));
  });
});

describe('stats (written by Cloud Functions only)', () => {
  const s = (as: string | null) => ref(as, 'traineeT1', 'stats', 'training_2026');
  const statsDoc = () => ({ id: 'training_2026', year: 2026, sessions: {}, updatedAt: NOW + 1, syncedAt: stamp() });

  it('the owner and their coaches read them, one doc or the collection', async () => {
    await assertSucceeds(getDoc(s('trainerX2')));
    await assertSucceeds(getDoc(s('traineeT1')));
    await assertSucceeds(getDoc(s('trainerX')));
    await assertSucceeds(getDocs(collection(db('traineeT1'), 'users', 'traineeT1', 'stats')));
    await assertSucceeds(getDocs(collection(db('trainerX'), 'users', 'traineeT1', 'stats')));
  });
  it('nobody else reads them', async () => {
    await assertFails(getDoc(s('trainerY')));
    await assertFails(getDoc(s('carol')));
    await assertFails(getDoc(s('alice')));
    await assertFails(getDoc(s(null)));
    await assertFails(getDocs(collection(db('trainerY'), 'users', 'traineeT1', 'stats')));
  });
  it('no client writes them, not the owner and not the trainer', async () => {
    await assertFails(setDoc(s('traineeT1'), statsDoc()));
    await assertFails(setDoc(s('trainerX'), statsDoc()));
    await assertFails(setDoc(ref('traineeT1', 'traineeT1', 'stats', 'bodyweight'), { id: 'bodyweight', entries: {}, updatedAt: NOW, syncedAt: stamp() }));
    await assertFails(deleteDoc(s('traineeT1')));
    await assertFails(deleteDoc(s('trainerX')));
  });
});

describe('organization workouts (orgs/{orgId}/workouts)', () => {
  const ow = (as: string | null, id: string, orgId = 'orgX') => doc(db(as), 'orgs', orgId, 'workouts', id);

  it('every coach of the org reads them, one doc or the list', async () => {
    await assertSucceeds(getDoc(ow('trainerX', 'ow1')));
    await assertSucceeds(getDoc(ow('trainerX2', 'ow1')));
    await assertSucceeds(getDocs(collection(db('trainerX2'), 'orgs', 'orgX', 'workouts')));
  });
  it('clients, other orgs\' coaches, personal users and the admin do not', async () => {
    await assertFails(getDoc(ow('traineeT1', 'ow1')));
    await assertFails(getDoc(ow('trainerY', 'ow1')));
    await assertFails(getDocs(collection(db('trainerY'), 'orgs', 'orgX', 'workouts')));
    await assertFails(getDoc(ow('alice', 'ow1')));
    await assertFails(getDoc(ow('adminUser', 'ow1')));
    await assertFails(getDoc(ow('trainerXOff', 'ow1')));
  });
  it('a coach creates, edits and deletes them as themselves', async () => {
    await assertSucceeds(setDoc(ow('trainerX2', 'ow2'), orgWorkout('ow2', 'trainerX2')));
    await assertSucceeds(setDoc(ow('trainerX', 'ow2'), { ...orgWorkout('ow2', 'trainerX'), name: 'Renamed' }));
    await assertSucceeds(deleteDoc(ow('trainerX2', 'ow2')));
  });
  it('updatedBy must be the caller', async () => {
    await assertFails(setDoc(ow('trainerX2', 'ow3'), orgWorkout('ow3', 'trainerX')));
    await assertFails(setDoc(ow('trainerX2', 'ow3'), omit(orgWorkout('ow3', 'trainerX2'), 'updatedBy')));
  });
  it('validates the doc', async () => {
    const w = (d: Record<string, unknown>) => setDoc(ow('trainerX', 'ow4'), d);
    await assertFails(w({ ...orgWorkout('ow4', 'trainerX'), extra: 1 }));
    await assertFails(w({ ...orgWorkout('ow4', 'trainerX'), name: '' }));
    await assertFails(w({ ...orgWorkout('ow4', 'trainerX'), id: 'other' }));
    await assertFails(w(omit(orgWorkout('ow4', 'trainerX'), 'groups')));
    await assertFails(w({ ...orgWorkout('ow4', 'trainerX'), tags: ['ok', ''] }));
    await assertFails(w({ ...orgWorkout('ow4', 'trainerX'), exercises: Array.from({ length: 101 }, () => ({})) }));
    await assertSucceeds(w(orgWorkout('ow4', 'trainerX')));
  });
  it('clients, other orgs\' coaches and coaches of ended or disabled orgs cannot write', async () => {
    await assertFails(setDoc(ow('traineeT1', 'ow5'), orgWorkout('ow5', 'traineeT1')));
    await assertFails(setDoc(ow('trainerY', 'ow5'), orgWorkout('ow5', 'trainerY')));
    await assertFails(deleteDoc(ow('trainerY', 'ow1')));
    await assertFails(deleteDoc(ow('traineeT1', 'ow1')));
    await assertFails(setDoc(ow('trainerOld', 'o1', 'orgOld'), orgWorkout('o1', 'trainerOld')));
    await assertFails(setDoc(ow('trainerBannedOrg', 'b1', 'orgBanned'), orgWorkout('b1', 'trainerBannedOrg')));
  });
  it('a coach of an ended org still reads them', async () => {
    await assertSucceeds(getDocs(collection(db('trainerOld'), 'orgs', 'orgOld', 'workouts')));
  });
});
