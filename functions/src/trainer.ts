import './setup.js';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  requireVerifiedUser, asObject, parseUid, parseTimestamp, parseModules,
  activeTrainer, TRAINEE_FIELDS,
} from './validate.js';
import type { Modules, Profile } from './types.js';

// Trainer callables for managing their clients (spec §3, Phase 7a).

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

    const update: Record<string, unknown> = { role: 'personal', status: 'pending' };
    for (const f of TRAINEE_FIELDS) update[f] = FieldValue.delete();
    tx.update(userRef(uid), update);
  });
  return { ok: true };
});
