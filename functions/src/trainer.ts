import './setup.js';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  requireVerifiedUser, asObject, parseUid, parseTimestamp, parseModules, parseNutrients, TRAINEE_FIELDS,
} from './validate.js';
import { requireCoach, requireClient, displayName } from './org.js';
import type { Modules, Profile } from './types.js';

// Coach callables for managing the clients of their organization (spec §3,
// Phases 7a and 7b, ADR 0005), and leaveTrainer for the client's side.

const db = () => getFirestore();
const userRef = (uid: string) => db().collection('users').doc(uid);

/**
 * Coach: change a client's modules, access end date and/or nutrients shown,
 * with the same limits as an invite: modules within the org's plan (at least
 * one on), access no later than the org's end date. `nutrients: null` goes
 * back to the org's default (docs/spec/nutrition.md §1).
 */
export const trainerUpdateTrainee = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  const modules: Modules | undefined = data.modules === undefined ? undefined : parseModules(data.modules, 'modules');
  const expiresAt = data.expiresAt === undefined ? undefined : parseTimestamp(data.expiresAt, 'expiresAt');
  const nutrients = data.nutrients === undefined ? undefined : data.nutrients === null ? null : parseNutrients(data.nutrients);
  if (!modules && !expiresAt && nutrients === undefined) throw new HttpsError('invalid-argument', 'Nothing to update.');

  await db().runTransaction(async tx => {
    const { orgId, org } = await requireCoach(tx, caller.uid);
    requireClient((await tx.get(userRef(uid))).data() as Profile | undefined, orgId);

    const update: Record<string, unknown> = {};
    if (modules) {
      const plan = org.planModules;
      if ((modules.workout && !plan.workout) || (modules.nutrition && !plan.nutrition)) {
        throw new HttpsError('invalid-argument', 'Your organization\'s plan does not include every module you turned on.');
      }
      if (!modules.workout && !modules.nutrition) throw new HttpsError('invalid-argument', 'Turn on at least one module.');
      update.modules = modules;
    }
    if (expiresAt) {
      if (expiresAt.toMillis() > org.expiresAt.toMillis()) {
        throw new HttpsError('invalid-argument', 'Client access cannot run past your organization\'s subscription.');
      }
      update.expiresAt = expiresAt;
    }
    if (nutrients !== undefined) update.nutrients = nutrients ?? FieldValue.delete();
    tx.update(userRef(uid), update);
  });
  return { ok: true };
});

/**
 * Coach: end a client's link with the org. The client becomes a pending
 * personal user (the admin decides on their own access); their data stays,
 * and the org's coaches lose read access at once because `orgId` is gone.
 */
export const trainerRemoveTrainee = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const uid = parseUid(asObject(req.data).uid);

  await db().runTransaction(async tx => {
    // Any coach may let a client go, even after the org's subscription ended.
    const { orgId } = await requireCoach(tx, caller.uid, { anyState: true });
    requireClient((await tx.get(userRef(uid))).data() as Profile | undefined, orgId);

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
    if (!me || me.role !== 'trainee') throw new HttpsError('failed-precondition', 'You are not coached by a team.');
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

/** Optional daily gram target: a whole number from 0 to 2000, or absent. */
function parseGrams(v: unknown, field: string): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 2000) {
    throw new HttpsError('invalid-argument', `\`${field}\` must be a whole number of grams from 0 to 2000.`);
  }
  return v;
}

const GRAM_FIELDS = ['proteinG', 'carbsG', 'fatG', 'fiberG'] as const;

/** Optional daily water goal (docs/spec/nutrition.md §6): whole ml from 500 to 8000, or absent. */
function parseWaterMl(v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 500 || v > 8000) {
    throw new HttpsError('invalid-argument', '`waterMl` must be a whole number of ml from 500 to 8000.');
  }
  return v;
}

function parseNote(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' || v.length > 300) throw new HttpsError('invalid-argument', '`note` must be text of at most 300 characters.');
  return v.trim();
}

/**
 * Trainer: set a client's daily calorie target (and optional gram targets
 * proteinG, carbsG, fatG, fiberG, and a water goal waterMl) from `date` on (spec §2, "Who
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
  // Daily gram targets, versioned with the kcal target (docs/spec/nutrition.md §2); only those given are written.
  const grams: Record<string, number> = {};
  for (const f of GRAM_FIELDS) {
    const g = parseGrams(data[f], f);
    if (g !== undefined) grams[f] = g;
  }
  const waterMl = parseWaterMl(data.waterMl);
  const now = Date.now();
  const id = `cg_${now}`;

  await db().runTransaction(async tx => {
    const { me, orgId, org } = await requireCoach(tx, caller.uid);
    const client = requireClient((await tx.get(userRef(uid))).data() as Profile | undefined, orgId);
    if (!client.modules?.nutrition || !org.planModules.nutrition) {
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
      ...grams,
      ...(waterMl !== undefined ? { waterMl } : {}),
      note, setBy: caller.uid, setByName: displayName(me), setByRole: 'trainer', updatedAt: now,
      // Clients sync changes by syncedAt (firestore.rules); the commit time, like a client's serverTimestamp().
      syncedAt: FieldValue.serverTimestamp(),
    });
    tx.update(userRef(uid), { targetsSetBy: 'trainer' });
  });
  return { id };
});
