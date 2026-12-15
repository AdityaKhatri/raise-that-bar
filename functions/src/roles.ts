import './setup.js';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  requireAdmin, asObject, parseUid, parseTimestamp, parseModules, parseSeatLimit,
  TRAINEE_FIELDS, TRAINER_FIELDS,
} from './validate.js';
import type { Profile } from './types.js';

// Admin role changes between personal user and trainer (ADR 0004, spec §3).

/** How long a trainer's former clients keep writing, on a free trial, after the trainer becomes a personal user. */
export const CLIENT_TRIAL_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const db = () => getFirestore();
const userRef = (uid: string) => db().collection('users').doc(uid);

function deleted(fields: string[]): Record<string, FieldValue> {
  return Object.fromEntries(fields.map(f => [f, FieldValue.delete()]));
}

export const adminChangeRole = onCall(async req => {
  const adminUid = await requireAdmin(req);
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  if (data.role === 'trainer') return toTrainer(adminUid, uid, data);
  if (data.role === 'personal') return toPersonal(uid);
  throw new HttpsError('invalid-argument', '`role` must be trainer or personal.');
});

/** A personal user or trainee (active or disabled) becomes an active trainer. */
async function toTrainer(adminUid: string, uid: string, data: Record<string, unknown>) {
  const expiresAt = parseTimestamp(data.expiresAt, 'expiresAt');
  if (expiresAt.toMillis() <= Date.now()) throw new HttpsError('invalid-argument', 'The last day of access is in the past.');
  const planModules = parseModules(data.planModules, 'planModules');
  if (!planModules.workout && !planModules.nutrition) throw new HttpsError('invalid-argument', 'Turn on at least one module.');
  const seatLimit = parseSeatLimit(data.seatLimit);

  await db().runTransaction(async tx => {
    const me = (await tx.get(userRef(uid))).data() as Profile | undefined;
    if (!me) throw new HttpsError('not-found', 'No profile for that uid.');
    if (me.status === 'pending') throw new HttpsError('failed-precondition', 'This user is pending. Approve them as a trainer instead.');
    if (me.role !== 'personal' && me.role !== 'trainee') {
      throw new HttpsError('failed-precondition', `This user is ${me.role === 'admin' ? 'an admin' : 'already a trainer'}.`);
    }
    tx.update(userRef(uid), {
      role: 'trainer',
      status: 'active',
      expiresAt,
      planModules,
      modules: planModules,
      seatLimit,
      approvedAt: Timestamp.now(),
      approvedBy: adminUid,
      trial: FieldValue.delete(),
      ...deleted(TRAINEE_FIELDS),
    });
  });
  return { profile: await profileJson(uid), clientsConverted: 0, invitesRevoked: 0 };
}

/**
 * A trainer becomes a personal user. In the same transaction their clients
 * become personal users on a CLIENT_TRIAL_DAYS free trial, and their open
 * invites are revoked, so nobody can join a trainer who is no longer one.
 */
async function toPersonal(uid: string) {
  const result = await db().runTransaction(async tx => {
    const ref = userRef(uid);
    const [meSnap, clients, invites] = await Promise.all([
      tx.get(ref),
      tx.get(db().collection('users').where('trainerId', '==', uid)),
      tx.get(db().collection('invites').where('invitedBy', '==', uid).where('status', '==', 'open')),
    ]);
    const me = meSnap.data() as Profile | undefined;
    if (!me) throw new HttpsError('not-found', 'No profile for that uid.');
    if (me.role !== 'trainer') throw new HttpsError('failed-precondition', 'This user is not a trainer.');

    const now = Timestamp.now();
    const trialEnds = Timestamp.fromMillis(now.toMillis() + CLIENT_TRIAL_DAYS * DAY_MS);
    tx.update(ref, { role: 'personal', ...deleted(TRAINER_FIELDS) });
    for (const c of clients.docs) {
      const client = c.data() as Profile;
      tx.update(c.ref, {
        role: 'personal',
        status: client.status === 'disabled' ? 'disabled' : 'active',
        expiresAt: trialEnds,
        modules: { workout: true, nutrition: true },
        trial: true,
        ...deleted(TRAINEE_FIELDS),
      });
    }
    for (const i of invites.docs) tx.update(i.ref, { status: 'revoked', revokedAt: now });
    return { clientsConverted: clients.size, invitesRevoked: invites.size };
  });
  return { profile: await profileJson(uid), ...result };
}

async function profileJson(uid: string): Promise<Record<string, unknown>> {
  const p = (await userRef(uid).get()).data() ?? {};
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v instanceof Timestamp ? v.toMillis() : v]));
}
