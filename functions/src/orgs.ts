import './setup.js';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import type { CallableRequest } from 'firebase-functions/v2/https';
import {
  requireAdmin, requireVerifiedUser, asObject, parseUid, parseTimestamp, parseSeatLimit,
  parseOrgId, parseOrgRole, parseOrgName, parseText, parseContactEmail, parseLogo, parseCoachLimit,
  parsePlanModules, parseNutrients, LEGACY_TRAINEE_FIELDS,
} from './validate.js';
import {
  db, userRef, orgRef, deleted, displayName, requireCoach, requireClient, readMembers,
  checkCoachCanGo, clearLeadCoach, coachToPersonal, closeOrg, newOrg, DAY_MS,
} from './org.js';
import type { OrgMembers } from './org.js';
import { inviteCoach, parseEmailHint } from './invites.js';
import { RESEND_API_KEY } from './mail/send.js';
import { withEmail } from './mail/inviteMail.js';
import type { Invite, Org, Profile } from './types.js';

// Organization callables (ADR 0005, spec §2b and §3): the admin's, the
// manager's, and a coach's own.

function orgJson(id: string, o: Org): Record<string, unknown> {
  return {
    id, ...o,
    expiresAt: o.expiresAt.toMillis(), createdAt: o.createdAt.toMillis(), updatedAt: o.updatedAt.toMillis(),
  };
}

// ─── Admin ───────────────────────────────────────────────────────────────────

/** Org fields the admin sets on create (all) and update (any). */
function parseOrgFields(data: Record<string, unknown>, partial: boolean): Partial<Org> {
  const out: Partial<Org> = {};
  const has = (k: string) => data[k] !== undefined;
  if (!partial || has('name')) out.name = parseOrgName(data.name);
  if (!partial || has('expiresAt')) out.expiresAt = parseTimestamp(data.expiresAt, 'expiresAt');
  if (!partial || has('planModules')) out.planModules = parsePlanModules(data.planModules);
  if (!partial || has('seatLimit')) out.seatLimit = parseSeatLimit(data.seatLimit);
  if (!partial || has('coachLimit')) out.coachLimit = parseCoachLimit(data.coachLimit);
  if (has('contactName')) out.contactName = parseText(data.contactName, 'contactName', 80);
  if (has('contactEmail')) out.contactEmail = parseContactEmail(data.contactEmail);
  if (has('contactPhone')) out.contactPhone = parseText(data.contactPhone, 'contactPhone', 40);
  if (has('logo')) out.logo = parseLogo(data.logo);
  if (has('nutrients')) out.nutrients = parseNutrients(data.nutrients);
  return out;
}

export const adminCreateOrg = onCall(async req => {
  const adminUid = await requireAdmin(req);
  const f = parseOrgFields(asObject(req.data), false) as Org;
  const ref = db().collection('orgs').doc();
  await ref.create(newOrg(f, adminUid));
  return { orgId: ref.id };
});

/**
 * Admin: change an org's fields or status. Turning a module off in the plan
 * turns it off on every client of the org (the rules also gate on the plan,
 * so this only keeps the clients' own toggles honest).
 */
export const adminUpdateOrg = onCall(async req => {
  await requireAdmin(req);
  const data = asObject(req.data);
  const orgId = parseOrgId(data.orgId);
  const update: Record<string, unknown> = parseOrgFields(data, true);
  if (data.status !== undefined) {
    if (data.status !== 'active' && data.status !== 'disabled') {
      throw new HttpsError('invalid-argument', '`status` must be active or disabled. Close an organization with adminCloseOrg.');
    }
    update.status = data.status;
  }
  if (Object.keys(update).length === 0) throw new HttpsError('invalid-argument', 'Nothing to update.');

  const clientsUpdated = await db().runTransaction(async tx => {
    const org = (await tx.get(orgRef(orgId))).data() as Org | undefined;
    if (!org) throw new HttpsError('not-found', 'No such organization.');
    if (org.status === 'closed') throw new HttpsError('failed-precondition', 'This organization is closed.');
    const plan = update.planModules as Org['planModules'] | undefined;
    const turnedOff = plan ? (['workout', 'nutrition'] as const).filter(m => !plan[m] && org.planModules[m]) : [];
    const clients = turnedOff.length
      ? await tx.get(db().collection('users').where('orgId', '==', orgId).where('role', '==', 'trainee'))
      : null;
    tx.update(orgRef(orgId), { ...update, updatedAt: Timestamp.now() });
    for (const c of clients?.docs ?? []) {
      tx.update(c.ref, Object.fromEntries(turnedOff.map(m => [`modules.${m}`, false])));
    }
    return clients?.size ?? 0;
  });
  const after = (await orgRef(orgId).get()).data() as Org;
  return { org: orgJson(orgId, after), clientsUpdated };
});

export const adminCloseOrg = onCall(async req => {
  await requireAdmin(req);
  const orgId = parseOrgId(asObject(req.data).orgId);
  return db().runTransaction(async tx => {
    const org = (await tx.get(orgRef(orgId))).data() as Org | undefined;
    if (!org) throw new HttpsError('not-found', 'No such organization.');
    if (org.status === 'closed') throw new HttpsError('failed-precondition', 'This organization is already closed.');
    const m = await readMembers(tx, orgId);
    return closeOrg(tx, orgId, org, m);
  });
});

/**
 * Admin: move every trainer from before organizations into an org of one,
 * with their clients and open invites (spec §2b). Idempotent: a trainer who
 * has an org already is skipped, and each trainer moves in one transaction.
 */
export const adminMigrateOrgs = onCall(async req => {
  const adminUid = await requireAdmin(req);
  const users = db().collection('users');
  const trainers = (await users.where('role', '==', 'trainer').get()).docs.filter(d => !d.get('orgId'));
  let orgsCreated = 0, clientsMoved = 0, invitesUpdated = 0;

  for (const t of trainers) {
    const moved = await db().runTransaction(async tx => {
      const me = (await tx.get(t.ref)).data() as Profile | undefined;
      if (!me || me.role !== 'trainer' || me.orgId) return null;
      const [clients, invites] = await Promise.all([
        tx.get(users.where('trainerId', '==', t.id)),
        tx.get(db().collection('invites').where('trainerId', '==', t.id).where('status', '==', 'open')),
      ]);
      const ref = db().collection('orgs').doc();
      const expiresAt = me.expiresAt ?? Timestamp.fromMillis(Date.now() + 30 * DAY_MS);
      tx.create(ref, newOrg({
        name: displayName(me).slice(0, 80) || 'My team',
        contactName: (me.displayName ?? '').slice(0, 80),
        contactEmail: me.email ?? '',
        expiresAt,
        planModules: me.planModules ?? me.modules ?? { workout: true, nutrition: true },
        seatLimit: me.seatLimit ?? 0,
        coachLimit: 1,
        status: me.status === 'disabled' ? 'disabled' : 'active',
      }, adminUid));
      tx.update(t.ref, {
        orgId: ref.id, orgRole: 'manager', expiresAt: null,
        planModules: FieldValue.delete(), seatLimit: FieldValue.delete(),
      });
      const name = displayName(me);
      for (const c of clients.docs) {
        if (c.get('role') !== 'trainee') continue;
        tx.update(c.ref, { ...deleted(LEGACY_TRAINEE_FIELDS), orgId: ref.id, leadCoachId: t.id, leadCoachName: name });
      }
      for (const i of invites.docs) tx.update(i.ref, { orgId: ref.id, invitedByName: name });
      return { clients: clients.docs.filter(c => c.get('role') === 'trainee').length, invites: invites.size };
    });
    if (moved) {
      orgsCreated++;
      clientsMoved += moved.clients;
      invitesUpdated += moved.invites;
    }
  }

  // Open trainer invites from the admin carry no org: they can no longer be accepted.
  const orphan = (await db().collection('invites').where('role', '==', 'trainer').where('status', '==', 'open').get())
    .docs.filter(d => !d.get('orgId'));
  for (const d of orphan) await d.ref.update({ status: 'revoked', revokedAt: Timestamp.now() });

  return { orgsCreated, coachesMoved: orgsCreated, clientsMoved, invitesUpdated, invitesRevoked: orphan.length };
});

// ─── Manager (or the admin, naming the org) ──────────────────────────────────

/**
 * The org a manager acts on: their own, or for the admin the `orgId` given.
 * `open` requires the org to be active and not ended (and the manager active).
 */
async function managedOrg(
  req: CallableRequest<unknown>, tx: FirebaseFirestore.Transaction, data: Record<string, unknown>,
): Promise<{ orgId: string; org: Org; byAdmin: boolean }> {
  const caller = requireVerifiedUser(req);
  const me = (await tx.get(userRef(caller.uid))).data() as Profile | undefined;
  if (me?.role === 'admin' && me.status === 'active') {
    const orgId = parseOrgId(data.orgId);
    const org = (await tx.get(orgRef(orgId))).data() as Org | undefined;
    if (!org) throw new HttpsError('not-found', 'No such organization.');
    if (org.status === 'closed') throw new HttpsError('failed-precondition', 'This organization is closed.');
    return { orgId, org, byAdmin: true };
  }
  const c = await requireCoach(tx, caller.uid, { manager: true, anyState: true });
  if (c.me.status !== 'active' || c.org.status === 'closed') {
    throw new HttpsError('permission-denied', 'Your organization is not active.');
  }
  return { orgId: c.orgId, org: c.org, byAdmin: false };
}

/** Manager: the org's name, contact person and logo. */
export const orgUpdate = onCall(async req => {
  const data = asObject(req.data);
  const update: Record<string, unknown> = {};
  if (data.name !== undefined) update.name = parseOrgName(data.name);
  if (data.contactName !== undefined) update.contactName = parseText(data.contactName, 'contactName', 80);
  if (data.contactEmail !== undefined) update.contactEmail = parseContactEmail(data.contactEmail);
  if (data.contactPhone !== undefined) update.contactPhone = parseText(data.contactPhone, 'contactPhone', 40);
  if (data.logo !== undefined) update.logo = parseLogo(data.logo);
  if (Object.keys(update).length === 0) throw new HttpsError('invalid-argument', 'Nothing to update.');
  const orgId = await db().runTransaction(async tx => {
    const { orgId } = await managedOrg(req, tx, data);
    tx.update(orgRef(orgId), { ...update, updatedAt: Timestamp.now() });
    return orgId;
  });
  return { org: orgJson(orgId, (await orgRef(orgId).get()).data() as Org) };
});

/** Manager: invite a coach (or another manager) into the org, within its coach seats. */
export const orgInviteCoach = onCall({ secrets: [RESEND_API_KEY] }, async req => {
  const caller = requireVerifiedUser(req);
  const data = asObject(req.data);
  const emailHint = parseEmailHint(data.emailHint);
  const { created, orgId, name, byAdmin } = await db().runTransaction(async tx => {
    const { orgId, byAdmin } = await managedOrg(req, tx, data);
    const me = (await tx.get(userRef(caller.uid))).data() as Profile;
    const name = byAdmin ? 'Raise That Bar' : displayName(me);
    return { created: await inviteCoach(tx, orgId, { uid: caller.uid, name }, data), orgId, name, byAdmin };
  });
  // Emailed with `sendEmail` (docs/spec/invite-email.md).
  return withEmail(data.sendEmail, emailHint, created, {
    role: 'trainer', inviterName: name, orgId, modules: null, accessExpiresAt: null,
    sender: { uid: caller.uid, admin: byAdmin },
  });
});

/** The coach `uid` in org `orgId`, from members already read. */
function requireMember(m: OrgMembers, uid: string): FirebaseFirestore.QueryDocumentSnapshot {
  const doc = m.coaches.docs.find(d => d.id === uid);
  if (!doc) throw new HttpsError('not-found', 'No such coach in this organization.');
  return doc;
}

/** Manager: make a coach a manager or a coach. The org always keeps a manager. */
export const orgSetCoachRole = onCall(async req => {
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  const orgRole = parseOrgRole(data.orgRole);
  await db().runTransaction(async tx => {
    const { orgId } = await managedOrg(req, tx, data);
    const m = await readMembers(tx, orgId);
    const coach = requireMember(m, uid);
    if (coach.get('orgRole') === orgRole) return;
    if (orgRole === 'coach') {
      const managers = m.coaches.docs.filter(d => d.get('orgRole') === 'manager' && d.id !== uid);
      if (managers.length === 0) throw new HttpsError('failed-precondition', 'The organization needs another manager first.');
    }
    tx.update(coach.ref, { orgRole });
  });
  return { ok: true };
});

/** A coach leaves (or is removed from) the org: a pending personal user, data kept. */
async function removeCoach(
  tx: FirebaseFirestore.Transaction, orgId: string, org: Org, uid: string,
): Promise<void> {
  const m = await readMembers(tx, orgId);
  const coach = requireMember(m, uid);
  checkCoachCanGo(m, uid, 'refuse');
  clearLeadCoach(tx, m, uid);
  tx.update(coach.ref, coachToPersonal(org, 'pending', coach.data() as Profile));
}

/** Manager: remove a coach. Not the only manager, nor the last coach. */
export const orgRemoveCoach = onCall(async req => {
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  await db().runTransaction(async tx => {
    const { orgId, org } = await managedOrg(req, tx, data);
    await removeCoach(tx, orgId, org, uid);
  });
  return { ok: true };
});

/** Coach: leave their org, with the same limits as being removed. */
export const leaveOrg = onCall(async req => {
  const caller = requireVerifiedUser(req);
  await db().runTransaction(async tx => {
    const c = await requireCoach(tx, caller.uid, { anyState: true });
    if (c.org.status === 'closed') throw new HttpsError('failed-precondition', 'This organization is closed.');
    await removeCoach(tx, c.orgId, c.org, caller.uid);
  });
  return { ok: true };
});

// ─── Coach ───────────────────────────────────────────────────────────────────

/** Coach: set or clear a client's lead coach (any coach of the org). */
export const trainerSetLeadCoach = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const data = asObject(req.data);
  const uid = parseUid(data.uid);
  const coachUid = data.coachUid === null ? null : parseUid(data.coachUid);
  await db().runTransaction(async tx => {
    const c = await requireCoach(tx, caller.uid);
    const client = (await tx.get(userRef(uid))).data() as Profile | undefined;
    requireClient(client, c.orgId);
    if (coachUid === null) {
      tx.update(userRef(uid), { leadCoachId: FieldValue.delete(), leadCoachName: FieldValue.delete() });
      return;
    }
    const coach = (await tx.get(userRef(coachUid))).data() as Profile | undefined;
    if (!coach || coach.role !== 'trainer' || coach.orgId !== c.orgId) {
      throw new HttpsError('not-found', 'No such coach in your organization.');
    }
    tx.update(userRef(uid), { leadCoachId: coachUid, leadCoachName: displayName(coach) });
  });
  return { ok: true };
});

export type { Invite };
