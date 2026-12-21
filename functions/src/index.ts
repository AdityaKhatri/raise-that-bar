import './setup.js';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  requireVerifiedUser, requireAdmin, asObject, parseUid, parseTimestamp,
  parseModules, parseStatus, parseNutrients, TRAINEE_FIELDS, TRAINER_FIELDS,
} from './validate.js';
import { parseOrgChoice, joinAsCoach } from './roles.js';
import type { Profile, ProfileJson } from './types.js';

const db = getFirestore();

export {
  adminInvite, trainerInvite, adminRevokeInvite, trainerRevokeInvite,
  previewInvite, acceptInvite, declineInvite, listMyInvites,
} from './invites.js';
export { trainerUpdateTrainee, trainerRemoveTrainee, trainerSetTargets, leaveTrainer } from './trainer.js';
export {
  adminCreateOrg, adminUpdateOrg, adminCloseOrg, adminMigrateOrgs,
  orgUpdate, orgInviteCoach, orgSetCoachRole, orgRemoveCoach, leaveOrg, trainerSetLeadCoach,
} from './orgs.js';
export { statsOnSession, statsOnFoodLog, statsOnBodyweight } from './stats.js';
export { adminChangeRole } from './roles.js';
export { registerPushToken, unregisterPushToken, setPushSettings, sendTestPush } from './push/callables.js';
export { pushOnSessionComment, pushOnNutritionComment } from './push/comments.js';
export { pushReminders } from './push/reminders.js';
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
// Turns a pending profile into an active personal user, or a coach of an org
// (an existing one, or a new org they manage; ADR 0005). Trainees are only
// created through acceptInvite.

export const adminApprove = onCall(async req => {
  const adminUid = await requireAdmin(req);
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  const role = data.role;
  if (role !== 'personal' && role !== 'trainer') {
    throw new HttpsError('invalid-argument', '`role` must be personal or trainer. Trainees join through an invite.');
  }

  const base: Record<string, unknown> = {
    status: 'active',
    approvedAt: Timestamp.now(),
    approvedBy: adminUid,
    trial: FieldValue.delete(),
  };
  const choice = role === 'trainer' ? parseOrgChoice(data, adminUid) : null;
  if (!choice) {
    // Stays personal: an admin-set `nutrients` is kept.
    Object.assign(base, Object.fromEntries([...TRAINEE_FIELDS, ...TRAINER_FIELDS].filter(f => f !== 'nutrients').map(f => [f, FieldValue.delete()])), {
      role: 'personal',
      expiresAt: parseTimestamp(data.expiresAt, 'expiresAt'),
      modules: parseModules(data.modules, 'modules'),
    });
  }

  const ref = userRef(uid);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'No profile for that uid.');
    const current = snap.data() as Profile;
    if (current.status !== 'pending') {
      throw new HttpsError('failed-precondition', `Profile is ${current.status}, not pending. Use adminUpdate.`);
    }
    const join = choice ? await joinAsCoach(tx, choice, current.displayName ?? '', current.email ?? '') : {};
    tx.update(ref, { ...base, ...join });
  });

  const after = await ref.get();
  return { profile: toJson(after.data() as Profile) };
});

// ─── adminUpdate ─────────────────────────────────────────────────────────────
// Edits a profile's own expiry, modules or status. A coach's end date, plan
// and seats are their organization's (adminUpdateOrg, ADR 0005).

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
  if (data.nutrients !== undefined) {
    if (current.role !== 'personal') {
      throw new HttpsError('failed-precondition', current.role === 'trainee'
        ? 'A client\'s nutrients are set by their coaches.'
        : 'Only a personal user\'s nutrients are set here. A coach\'s follow their organization.');
    }
    update.nutrients = parseNutrients(data.nutrients);
  }
  if (data.planModules !== undefined || data.seatLimit !== undefined) {
    throw new HttpsError('invalid-argument', 'A coach\'s plan and seats belong to their organization. Change the organization instead.');
  }
  if (current.role === 'trainer' && 'expiresAt' in update) {
    throw new HttpsError('invalid-argument', 'A coach\'s end date is their organization\'s. Change the organization instead.');
  }
  if (Object.keys(update).length === 0) throw new HttpsError('invalid-argument', 'Nothing to update.');

  await ref.update(update);
  const after = (await ref.get()).data() as Profile;
  return { profile: toJson(after) };
});
