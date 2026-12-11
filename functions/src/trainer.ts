import './setup.js';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  requireVerifiedUser, asObject, parseUid, parseTimestamp, parseModules,
  activeTrainer, TRAINEE_FIELDS,
} from './validate.js';
import type { Modules, Profile } from './types.js';

// Trainer callables for managing their clients (spec §3, Phases 7a and 7b),
// and leaveTrainer for the client's side of the same link.

const db = () => getFirestore();
const userRef = (uid: string) => db().collection('users').doc(uid);

/** The caller's own trainee, or not-found (other users' profiles look the same as missing ones). */
function requireOwnTrainee(trainee: Profile | undefined, trainerUid: string): Profile {
  if (!trainee || trainee.role !== 'trainee' || trainee.trainerId !== trainerUid) {
    throw new HttpsError('not-found', 'No such client.');
  }
  return trainee;
}

/**
 * Trainer: change a client's modules and/or access end date, with the same
 * limits as an invite: modules within the trainer's plan (at least one on),
 * access no later than the trainer's own.
 */
export const trainerUpdateTrainee = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  const modules: Modules | undefined = data.modules === undefined ? undefined : parseModules(data.modules, 'modules');
  const expiresAt = data.expiresAt === undefined ? undefined : parseTimestamp(data.expiresAt, 'expiresAt');
  if (!modules && !expiresAt) throw new HttpsError('invalid-argument', 'Nothing to update.');

  await db().runTransaction(async tx => {
    const [meSnap, clientSnap] = await Promise.all([tx.get(userRef(caller.uid)), tx.get(userRef(uid))]);
    const me = meSnap.data() as Profile | undefined;
    if (!activeTrainer(me)) throw new HttpsError('permission-denied', 'Only an active trainer can change clients.');
    requireOwnTrainee(clientSnap.data() as Profile | undefined, caller.uid);

    const update: Record<string, unknown> = {};
    if (modules) {
      const plan = me.planModules ?? { workout: false, nutrition: false };
      if ((modules.workout && !plan.workout) || (modules.nutrition && !plan.nutrition)) {
        throw new HttpsError('invalid-argument', 'Your plan does not include every module you turned on.');
      }
      if (!modules.workout && !modules.nutrition) throw new HttpsError('invalid-argument', 'Turn on at least one module.');
      update.modules = modules;
    }
    if (expiresAt) {
      if (expiresAt.toMillis() > me.expiresAt.toMillis()) {
        throw new HttpsError('invalid-argument', 'Client access cannot run past your own subscription.');
      }
      update.expiresAt = expiresAt;
    }
    tx.update(userRef(uid), update);
  });
  return { ok: true };
});

/**
 * Trainer: end the link with a client. The client becomes a pending personal
 * user (the admin decides on their own access); their data stays, and the
 * trainer loses read access at once because `trainerId` is gone.
 */
export const trainerRemoveTrainee = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const uid = parseUid(asObject(req.data).uid);

  await db().runTransaction(async tx => {
    const [meSnap, clientSnap] = await Promise.all([tx.get(userRef(caller.uid)), tx.get(userRef(uid))]);
    const me = meSnap.data() as Profile | undefined;
    // Any trainer may let a client go, even after their own subscription ended.
    if (!me || me.role !== 'trainer') throw new HttpsError('permission-denied', 'Only a trainer can remove clients.');
    requireOwnTrainee(clientSnap.data() as Profile | undefined, caller.uid);

    tx.update(userRef(uid), unlinkFromTrainer());
  });
  return { ok: true };
});

/**
 * What ending a trainer link does to the client's profile, whoever ends it:
 * a pending personal user (the admin decides on their own access), trainee
 * fields gone (so targets are theirs to set again). Their data stays.
 */
function unlinkFromTrainer(): Record<string, unknown> {
  const update: Record<string, unknown> = { role: 'personal', status: 'pending' };
  for (const f of TRAINEE_FIELDS) update[f] = FieldValue.delete();
  return update;
}

/** Client: leave their trainer. Same result as trainerRemoveTrainee. */
export const leaveTrainer = onCall(async req => {
  const caller = requireVerifiedUser(req);
  await db().runTransaction(async tx => {
    const me = (await tx.get(userRef(caller.uid))).data() as Profile | undefined;
    if (!me || me.role !== 'trainee') throw new HttpsError('failed-precondition', 'You do not have a trainer.');
    tx.update(userRef(caller.uid), unlinkFromTrainer());
  });
  return { ok: true };
});

// ─── Calorie targets ─────────────────────────────────────────────────────────

const MIN_KCAL = 800;
const MAX_KCAL = 10000;

function parseDate(v: unknown): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) {
    throw new HttpsError('invalid-argument', '`date` must be a YYYY-MM-DD date.');
  }
  return v;
}

function parseKcal(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < MIN_KCAL || v > MAX_KCAL) {
    throw new HttpsError('invalid-argument', `The target must be a whole number of kcal from ${MIN_KCAL} to ${MAX_KCAL}.`);
  }
  return v;
}

function parseNote(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' || v.length > 300) throw new HttpsError('invalid-argument', '`note` must be text of at most 300 characters.');
  return v.trim();
}

/**
 * Trainer: set a client's daily calorie target from `date` on (spec §2, "Who
 * sets targets"). Adds a versioned target doc with setByRole 'trainer' and sets
 * targetsSetBy 'trainer' on the client, in one transaction; from then on only
 * the trainer changes the client's targets. The doc has the shape the app
 * keeps targets in (calorieGoalLog, `cg_<ms>`): maintenance carries over from
 * the client's latest target and the weight from their latest bodyweight.
 */
export const trainerSetTargets = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  const date = parseDate(data.date);
  const targetCalories = parseKcal(data.targetCalories);
  const note = parseNote(data.note);
  const now = Date.now();
  const id = `cg_${now}`;

  await db().runTransaction(async tx => {
    const [meSnap, clientSnap] = await Promise.all([tx.get(userRef(caller.uid)), tx.get(userRef(uid))]);
    const me = meSnap.data() as Profile | undefined;
    if (!activeTrainer(me)) throw new HttpsError('permission-denied', 'Only an active trainer can set targets.');
    const client = requireOwnTrainee(clientSnap.data() as Profile | undefined, caller.uid);
    if (!client.modules?.nutrition || !me.planModules?.nutrition) {
      throw new HttpsError('failed-precondition', 'The Nutrition module is off for this client.');
    }

    const [latestWeight, latestTarget] = await Promise.all([
      tx.get(userRef(uid).collection('bodyweight').orderBy('date', 'desc').limit(1)),
      tx.get(userRef(uid).collection('targets').orderBy('date', 'desc').limit(1)),
    ]);
    const weight = latestWeight.docs[0]?.get('weight');
    const maintenance = latestTarget.docs[0]?.get('calculatedMaintenance');

    tx.set(userRef(uid).collection('targets').doc(id), {
      id, date, targetCalories,
      calculatedMaintenance: typeof maintenance === 'number' ? maintenance : targetCalories,
      weightAtTime: typeof weight === 'number' ? weight : 0,
      note, setBy: caller.uid, setByRole: 'trainer', updatedAt: now,
      // Clients sync changes by syncedAt (firestore.rules); the commit time, like a client's serverTimestamp().
      syncedAt: FieldValue.serverTimestamp(),
    });
    tx.update(userRef(uid), { targetsSetBy: 'trainer' });
  });
  return { id };
});
