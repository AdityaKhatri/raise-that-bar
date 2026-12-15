import './setup.js';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  requireVerifiedUser, requireAdmin, asObject, parseUid, parseTimestamp,
  parseModules, parseSeatLimit, parseStatus, TRAINEE_FIELDS, TRAINER_FIELDS,
} from './validate.js';
import type { Profile, ProfileJson, Modules } from './types.js';

const db = getFirestore();

export {
  adminInvite, trainerInvite, adminRevokeInvite, trainerRevokeInvite,
  previewInvite, acceptInvite, declineInvite, listMyInvites,
} from './invites.js';
export { trainerUpdateTrainee, trainerRemoveTrainee, trainerSetTargets, leaveTrainer } from './trainer.js';
export { statsOnSession, statsOnFoodLog, statsOnBodyweight } from './stats.js';
export { adminChangeRole } from './roles.js';
const userRef = (uid: string) => db.collection('users').doc(uid);

function toJson(p: Profile): ProfileJson {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) out[k] = v instanceof Timestamp ? v.toMillis() : v;
  return out as ProfileJson;
}

// ─── requestAccess ───────────────────────────────────────────────────────────
// Any signed-in user with a verified email. On first call creates the profile:
// a self-signup starts a TRIAL_DAYS free trial (active personal, both modules,
// `trial: true`); a legacy claim waits as pending for the admin (ADR 0003).
// Afterwards a no-op that returns the existing profile, so a trial is given
// once per account.

export const TRIAL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export const requestAccess = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const legacy = asObject(req.data ?? {}).legacy === true;
  const ref = userRef(caller.uid);

  const profile = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (snap.exists) return snap.data() as Profile;
    const now = Timestamp.now();
    const created: Profile = legacy
      ? {
          email: caller.email,
          displayName: caller.name,
          role: 'personal',
          status: 'pending',
          expiresAt: null,
          modules: { workout: false, nutrition: false },
          source: 'legacy-claim',
          createdAt: now,
        }
      : {
          email: caller.email,
          displayName: caller.name,
          role: 'personal',
          status: 'active',
          expiresAt: Timestamp.fromMillis(now.toMillis() + TRIAL_DAYS * DAY_MS),
          modules: { workout: true, nutrition: true },
          trial: true,
          source: 'self-signup',
          createdAt: now,
        };
    tx.create(ref, created);
    return created;
  });

  return { profile: toJson(profile) };
});

// ─── adminApprove ────────────────────────────────────────────────────────────
// Turns a pending profile into an active personal user or trainer.
// Trainees are only created through acceptInvite.

export const adminApprove = onCall(async req => {
  const adminUid = await requireAdmin(req);
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  const role = data.role;
  if (role !== 'personal' && role !== 'trainer') {
    throw new HttpsError('invalid-argument', '`role` must be personal or trainer. Trainees join through an invite.');
  }
  const expiresAt = parseTimestamp(data.expiresAt, 'expiresAt');

  const update: Record<string, unknown> = {
    role,
    status: 'active',
    expiresAt,
    approvedAt: Timestamp.now(),
    approvedBy: adminUid,
    trial: FieldValue.delete(),
  };
  for (const f of TRAINEE_FIELDS) update[f] = FieldValue.delete();

  if (role === 'trainer') {
    const planModules = parseModules(data.planModules, 'planModules');
    update.planModules = planModules;
    update.modules = data.modules === undefined ? planModules : parseModules(data.modules, 'modules');
    update.seatLimit = data.seatLimit === undefined ? 0 : parseSeatLimit(data.seatLimit);
  } else {
    if (data.planModules !== undefined || data.seatLimit !== undefined) {
      throw new HttpsError('invalid-argument', '`planModules` and `seatLimit` apply to trainers only.');
    }
    update.modules = parseModules(data.modules, 'modules');
    for (const f of TRAINER_FIELDS) update[f] = FieldValue.delete();
  }

  const ref = userRef(uid);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'No profile for that uid.');
    const current = snap.data() as Profile;
    if (current.status !== 'pending') {
      throw new HttpsError('failed-precondition', `Profile is ${current.status}, not pending. Use adminUpdate.`);
    }
    tx.update(ref, update);
  });

  const after = await ref.get();
  return { profile: toJson(after.data() as Profile) };
});

// ─── adminUpdate ─────────────────────────────────────────────────────────────
// Edits expiry, modules, trainer plan, seat limit or status. Changes to a
// trainer cascade onto the copies held on each of their trainees' profiles.

export const adminUpdate = onCall(async req => {
  await requireAdmin(req);
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  const ref = userRef(uid);

  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'No profile for that uid.');
  const current = snap.data() as Profile;

  const update: Record<string, unknown> = {};
  if (data.expiresAt !== undefined) {
    if (data.expiresAt === null) {
      if (current.role !== 'admin') throw new HttpsError('invalid-argument', 'Only admin profiles have no expiry.');
      update.expiresAt = null;
    } else {
      update.expiresAt = parseTimestamp(data.expiresAt, 'expiresAt');
    }
    // Setting an end date is the admin granting access: the free trial is over.
    if (current.trial) update.trial = FieldValue.delete();
  }
  if (data.modules !== undefined) update.modules = parseModules(data.modules, 'modules');
  if (data.status !== undefined) update.status = parseStatus(data.status);
  if (data.planModules !== undefined || data.seatLimit !== undefined) {
    if (current.role !== 'trainer') {
      throw new HttpsError('invalid-argument', '`planModules` and `seatLimit` apply to trainers only.');
    }
    if (data.planModules !== undefined) update.planModules = parseModules(data.planModules, 'planModules');
    if (data.seatLimit !== undefined) update.seatLimit = parseSeatLimit(data.seatLimit);
  }
  if (Object.keys(update).length === 0) throw new HttpsError('invalid-argument', 'Nothing to update.');

  await ref.update(update);
  const after = (await ref.get()).data() as Profile;

  const cascades = 'expiresAt' in update || 'status' in update || 'planModules' in update;
  let traineesUpdated = 0;
  if (after.role === 'trainer' && cascades) traineesUpdated = await cascadeToTrainees(uid, after);

  return { profile: toJson(after), traineesUpdated };
});

/**
 * Copies the trainer's status, expiry and plan modules onto every trainee, and
 * switches off trainee modules the plan no longer includes. Idempotent: it
 * always writes the trainer's current values, so re-running adminUpdate after
 * a partial failure finishes the job.
 */
async function cascadeToTrainees(trainerUid: string, trainer: Profile): Promise<number> {
  const trainees = await db.collection('users').where('trainerId', '==', trainerUid).get();
  if (trainees.empty) return 0;

  const plan: Modules = trainer.planModules ?? { workout: false, nutrition: false };
  const writer = db.bulkWriter();
  let failures = 0;
  for (const doc of trainees.docs) {
    const t: Record<string, unknown> = {
      trainerStatus: trainer.status === 'active' ? 'active' : 'disabled',
      trainerPlanModules: plan,
    };
    if (trainer.expiresAt) t.trainerExpiresAt = trainer.expiresAt;
    if (!plan.workout) t['modules.workout'] = false;
    if (!plan.nutrition) t['modules.nutrition'] = false;
    writer.update(doc.ref, t).catch(() => { failures++; });
  }
  await writer.close();
  if (failures > 0) {
    throw new HttpsError('internal', `Trainer updated, but ${failures} trainee profile(s) failed. Run the same update again.`);
  }
  return trainees.size;
}
