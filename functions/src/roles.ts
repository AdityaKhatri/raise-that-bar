import './setup.js';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { Transaction } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  requireAdmin, asObject, parseUid, parseTimestamp, parseSeatLimit, parseOrgId, parseOrgRole,
  parseOrgName, parseCoachLimit, parsePlanModules, TRAINEE_FIELDS,
} from './validate.js';
import {
  db, userRef, orgRef, deleted, readMembers, checkCoachCanGo, clearLeadCoach, coachToPersonal,
  closeOrg, newOrg, seatsUsed,
} from './org.js';
import type { OrgRole, Org, Profile } from './types.js';

// Admin role changes between personal user and coach (ADR 0004, amended by
// ADR 0005: a coach belongs to an organization).

export { CLIENT_TRIAL_DAYS } from './org.js';

export const adminChangeRole = onCall(async req => {
  const adminUid = await requireAdmin(req);
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  if (data.role === 'trainer') return toCoach(adminUid, uid, data);
  if (data.role === 'personal') return toPersonal(uid);
  throw new HttpsError('invalid-argument', '`role` must be trainer or personal.');
});

export type OrgChoice = { orgId: string; orgRole: OrgRole } | { newOrg: Org; orgRole: 'manager' };

/** `orgId` + `orgRole`, or `newOrg` (the user becomes the manager of a new org). */
export function parseOrgChoice(data: Record<string, unknown>, adminUid: string): OrgChoice {
  if (data.newOrg !== undefined) {
    const n = asObject(data.newOrg);
    const expiresAt = parseTimestamp(n.expiresAt, 'newOrg.expiresAt');
    if (expiresAt.toMillis() <= Date.now()) throw new HttpsError('invalid-argument', 'The last day of access is in the past.');
    return {
      newOrg: newOrg({
        name: parseOrgName(n.name), expiresAt, planModules: parsePlanModules(n.planModules),
        seatLimit: parseSeatLimit(n.seatLimit), coachLimit: n.coachLimit === undefined ? 1 : parseCoachLimit(n.coachLimit),
      }, adminUid),
      orgRole: 'manager',
    };
  }
  return { orgId: parseOrgId(data.orgId), orgRole: parseOrgRole(data.orgRole) };
}

/**
 * The profile update that makes someone a coach of the chosen org (reads the
 * org and its members; creates a new org). Call before any other write.
 */
export async function joinAsCoach(
  tx: Transaction, choice: OrgChoice, displayName: string, email: string,
): Promise<Record<string, unknown>> {
  let orgId: string;
  let org: Org;
  if ('newOrg' in choice) {
    const ref = db().collection('orgs').doc();
    orgId = ref.id;
    org = { ...choice.newOrg, contactName: displayName.slice(0, 80), contactEmail: email };
    tx.create(ref, org);
  } else {
    orgId = choice.orgId;
    const found = (await tx.get(orgRef(orgId))).data() as Org | undefined;
    if (!found) throw new HttpsError('not-found', 'No such organization.');
    if (found.status === 'closed') throw new HttpsError('failed-precondition', 'This organization is closed.');
    if (seatsUsed(await readMembers(tx, orgId)).coaches >= found.coachLimit) {
      throw new HttpsError('resource-exhausted', 'All coach seats in this organization are in use. Raise its coach limit first.');
    }
    org = found;
  }
  return {
    ...deleted(TRAINEE_FIELDS),
    role: 'trainer', orgId, orgRole: choice.orgRole, expiresAt: null, modules: org.planModules,
  };
}

/** A personal user or trainee (active or disabled) becomes a coach of an org. */
async function toCoach(adminUid: string, uid: string, data: Record<string, unknown>) {
  const choice = parseOrgChoice(data, adminUid);
  await db().runTransaction(async tx => {
    const me = (await tx.get(userRef(uid))).data() as Profile | undefined;
    if (!me) throw new HttpsError('not-found', 'No profile for that uid.');
    if (me.status === 'pending') throw new HttpsError('failed-precondition', 'This user is pending. Approve them as a trainer instead.');
    if (me.role !== 'personal' && me.role !== 'trainee') {
      throw new HttpsError('failed-precondition', `This user is ${me.role === 'admin' ? 'an admin' : 'already a trainer'}.`);
    }
    // A coach in a new org of theirs, or in the org they were a client of, is fine.
    const join = await joinAsCoach(tx, choice, me.displayName ?? '', me.email ?? '');
    tx.update(userRef(uid), {
      ...join,
      status: 'active',
      approvedAt: Timestamp.now(),
      approvedBy: adminUid,
      trial: FieldValue.delete(),
    });
  });
  return { profile: await profileJson(uid), clientsConverted: 0, invitesRevoked: 0, orgClosed: false };
}

/**
 * A coach becomes a personal user with the org's end date. When they were its
 * last coach the org closes (its clients go on a CLIENT_TRIAL_DAYS trial and
 * its open invites are revoked, ADR 0004 and 0005); otherwise the clients stay
 * with the org. Refused while they are its only manager and other coaches remain.
 */
async function toPersonal(uid: string) {
  const result = await db().runTransaction(async tx => {
    const me = (await tx.get(userRef(uid))).data() as Profile | undefined;
    if (!me) throw new HttpsError('not-found', 'No profile for that uid.');
    if (me.role !== 'trainer') throw new HttpsError('failed-precondition', 'This user is not a trainer.');
    if (!me.orgId) {
      throw new HttpsError('failed-precondition', 'This trainer is not in an organization yet. Move trainers into organizations first.');
    }
    const org = (await tx.get(orgRef(me.orgId))).data() as Org | undefined;
    if (!org) throw new HttpsError('failed-precondition', 'This trainer\'s organization no longer exists.');
    const m = await readMembers(tx, me.orgId);
    if (org.status !== 'closed' && checkCoachCanGo(m, uid, 'close').last) {
      const closed = closeOrg(tx, me.orgId, org, m);
      return { clientsConverted: closed.clientsConverted, invitesRevoked: closed.invitesRevoked, orgClosed: true };
    }
    clearLeadCoach(tx, m, uid);
    tx.update(userRef(uid), coachToPersonal(org, 'keep', me));
    return { clientsConverted: 0, invitesRevoked: 0, orgClosed: false };
  });
  return { profile: await profileJson(uid), ...result };
}

async function profileJson(uid: string): Promise<Record<string, unknown>> {
  const p = (await userRef(uid).get()).data() ?? {};
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v instanceof Timestamp ? v.toMillis() : v]));
}
