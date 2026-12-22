import './setup.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { Transaction } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  requireVerifiedUser, requireAdmin, asObject, parseTimestamp, parseModules,
  parseOrgId, parseOrgRole, TRAINEE_FIELDS, TRAINER_FIELDS,
} from './validate.js';
import { orgRef, orgOpen, requireCoach, readMembers, seatsUsed, displayName, deleted } from './org.js';
import type { Invite, InviteRole, Org, Profile } from './types.js';
import { RESEND_API_KEY } from './mail/send.js';
import { withEmail } from './mail/inviteMail.js';

// Invite links (docs/spec/subscriptions.md §2 "invites", §3, ADR 0001 decision 11).
// A link carries `<inviteId>.<token>`; only sha256(token) is stored. Single use,
// expires at linkExpiresAt. Accepting is the only way to become a trainee, and
// the only way to join without admin approval.

const db = () => getFirestore();
const userRef = (uid: string) => db().collection('users').doc(uid);
/** Firestore leaves no field undefined: drop the optional ones that are. */
function defined<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
const inviteRef = (id: string) => db().collection('invites').doc(id);

const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_LINK_DAYS = 7;
const MAX_LINK_DAYS = 30;

/** Cleared when a profile becomes a personal user or trainer through an invite. */

// ─── Tokens ──────────────────────────────────────────────────────────────────

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function tokenMatches(token: string, storedHash: string): boolean {
  const a = Buffer.from(hashToken(token), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// ─── Parsers ─────────────────────────────────────────────────────────────────

function parseInviteId(v: unknown): string {
  if (typeof v !== 'string' || !/^[A-Za-z0-9]{10,40}$/.test(v)) {
    throw new HttpsError('not-found', 'This invite link is not valid.');
  }
  return v;
}

function parseToken(v: unknown): string {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(v)) {
    throw new HttpsError('not-found', 'This invite link is not valid.');
  }
  return v;
}

function parseLinkDays(v: unknown): number {
  if (v === undefined) return DEFAULT_LINK_DAYS;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_LINK_DAYS) {
    throw new HttpsError('invalid-argument', `\`linkDays\` must be a whole number from 1 to ${MAX_LINK_DAYS}.`);
  }
  return v;
}

function parseFutureTimestamp(v: unknown, field: string): Timestamp {
  const t = parseTimestamp(v, field);
  if (t.toMillis() <= Date.now()) throw new HttpsError('invalid-argument', `\`${field}\` must be in the future.`);
  return t;
}

export function parseEmailHint(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || v.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
    throw new HttpsError('invalid-argument', '`emailHint` must be an email address.');
  }
  return v.toLowerCase();
}

// ─── Creating invites ────────────────────────────────────────────────────────

interface Created { inviteId: string; token: string; linkExpiresAt: number }

async function createInvite(invite: Omit<Invite, 'tokenHash' | 'status' | 'createdAt'>, tx?: Transaction): Promise<Created> {
  const token = newToken();
  const ref = db().collection('invites').doc();
  const doc: Invite = defined({ ...invite, tokenHash: hashToken(token), status: 'open' as const, createdAt: Timestamp.now() });
  if (tx) tx.create(ref, doc);
  else await ref.create(doc);
  return { inviteId: ref.id, token, linkExpiresAt: doc.linkExpiresAt.toMillis() };
}

/**
 * A coach invite into an org, within its coachLimit (open coach invites
 * count). Shared by adminInvite (role trainer) and orgInviteCoach.
 */
export async function inviteCoach(
  tx: Transaction, orgId: string, inviter: { uid: string; name: string },
  data: Record<string, unknown>,
): Promise<Created> {
  const orgRole = parseOrgRole(data.orgRole);
  const linkExpiresAt = Timestamp.fromMillis(Date.now() + parseLinkDays(data.linkDays) * DAY);
  const emailHint = parseEmailHint(data.emailHint);
  const org = (await tx.get(orgRef(orgId))).data() as Org | undefined;
  if (!org) throw new HttpsError('not-found', 'No such organization.');
  if (!orgOpen(org)) throw new HttpsError('failed-precondition', 'The organization is not active.');
  const m = await readMembers(tx, orgId);
  if (seatsUsed(m).coaches >= org.coachLimit) {
    throw new HttpsError('resource-exhausted', 'All coach seats are in use (open coach invites count too).');
  }
  return createInvite({
    role: 'trainer', invitedBy: inviter.uid, invitedByName: inviter.name, orgId, orgRole,
    modules: org.planModules, accessExpiresAt: org.expiresAt, linkExpiresAt, emailHint,
  }, tx);
}

/**
 * Admin: invite a personal user, or a coach into an org. With `sendEmail`, the
 * invite is also emailed to `emailHint` (docs/spec/invite-email.md).
 */
export const adminInvite = onCall({ secrets: [RESEND_API_KEY] }, async req => {
  const adminUid = await requireAdmin(req);
  const data = asObject(req.data);
  const role = data.role;
  if (role !== 'trainer' && role !== 'personal') {
    throw new HttpsError('invalid-argument', '`role` must be trainer or personal. Coaches invite their own clients.');
  }
  const emailHint = parseEmailHint(data.emailHint);
  const sender = { uid: adminUid, admin: true };
  if (role === 'trainer') {
    const orgId = parseOrgId(data.orgId);
    const created = await db().runTransaction(tx => inviteCoach(tx, orgId, { uid: adminUid, name: 'Raise That Bar' }, data));
    return withEmail(data.sendEmail, emailHint, created, {
      role: 'trainer', inviterName: 'Raise That Bar', orgId, modules: null, accessExpiresAt: null, sender,
    });
  }
  const accessExpiresAt = parseFutureTimestamp(data.accessExpiresAt, 'accessExpiresAt');
  const linkExpiresAt = Timestamp.fromMillis(Date.now() + parseLinkDays(data.linkDays) * DAY);
  const modules = parseModules(data.modules, 'modules');
  const created = await createInvite({ role, invitedBy: adminUid, accessExpiresAt, linkExpiresAt, emailHint, modules });
  return withEmail(data.sendEmail, emailHint, created, {
    role: 'personal', inviterName: 'Raise That Bar', orgId: null, modules, accessExpiresAt: accessExpiresAt.toMillis(), sender,
  });
});

/** Coach: invite a client into their org, within its seats, plan modules and end date; emailed with `sendEmail`. */
export const trainerInvite = onCall({ secrets: [RESEND_API_KEY] }, async req => {
  const caller = requireVerifiedUser(req);
  const data = asObject(req.data);
  const modules = parseModules(data.modules, 'modules');
  const accessExpiresAt = parseFutureTimestamp(data.accessExpiresAt, 'accessExpiresAt');
  const linkExpiresAt = Timestamp.fromMillis(Date.now() + parseLinkDays(data.linkDays) * DAY);
  const emailHint = parseEmailHint(data.emailHint);

  const { created, inviterName, orgId } = await db().runTransaction(async tx => {
    const { me, orgId, org } = await requireCoach(tx, caller.uid);
    const plan = org.planModules;
    if ((modules.workout && !plan.workout) || (modules.nutrition && !plan.nutrition)) {
      throw new HttpsError('invalid-argument', 'Your organization\'s plan does not include every module in this invite.');
    }
    if (!modules.workout && !modules.nutrition) {
      throw new HttpsError('invalid-argument', 'Turn on at least one module.');
    }
    if (accessExpiresAt.toMillis() > org.expiresAt.toMillis()) {
      throw new HttpsError('invalid-argument', 'Client access cannot run past your organization\'s subscription.');
    }
    const m = await readMembers(tx, orgId);
    if (seatsUsed(m).clients >= org.seatLimit) {
      throw new HttpsError('resource-exhausted', 'All client seats are in use (open invites count too).');
    }
    const created = await createInvite({
      role: 'trainee', invitedBy: caller.uid, invitedByName: displayName(me), orgId,
      modules, accessExpiresAt, linkExpiresAt, emailHint,
    }, tx);
    return { created, inviterName: displayName(me), orgId };
  });
  return withEmail(data.sendEmail, emailHint, created, {
    role: 'trainee', inviterName, orgId, modules, accessExpiresAt: accessExpiresAt.toMillis(),
    sender: { uid: caller.uid, admin: false },
  });
});

// ─── Revoking ────────────────────────────────────────────────────────────────

async function revoke(inviteId: string, allowed: (i: Invite) => boolean): Promise<{ ok: true }> {
  await db().runTransaction(async tx => {
    const snap = await tx.get(inviteRef(inviteId));
    const invite = snap.data() as Invite | undefined;
    if (!invite || !allowed(invite)) throw new HttpsError('not-found', 'No such invite.');
    if (invite.status !== 'open') throw new HttpsError('failed-precondition', `This invite is already ${invite.status}.`);
    tx.update(inviteRef(inviteId), { status: 'revoked', revokedAt: Timestamp.now() });
  });
  return { ok: true };
}

export const adminRevokeInvite = onCall(async req => {
  await requireAdmin(req);
  return revoke(parseInviteId(asObject(req.data).inviteId), () => true);
});

/** Coach: their own invites, and the org's client invites; managers also its coach invites. */
export const trainerRevokeInvite = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const me = (await userRef(caller.uid).get()).data() as Profile | undefined;
  return revoke(parseInviteId(asObject(req.data).inviteId), i => i.invitedBy === caller.uid
    || (me?.role === 'trainer' && !!me.orgId && i.orgId === me.orgId
      && (i.role === 'trainee' || me.orgRole === 'manager')));
});

// ─── Using a link ────────────────────────────────────────────────────────────

/**
 * The open, unexpired invite a link points to. Proof is the link's token or,
 * without one, an `emailHint` equal to the caller's verified email (the in-app
 * list from listMyInvites). Wrong ids, tokens and emails look the same.
 */
async function openInvite(
  data: Record<string, unknown>, callerEmail: string, tx?: Transaction,
): Promise<{ id: string; invite: Invite }> {
  const id = parseInviteId(data.inviteId);
  const token = data.token === undefined ? null : parseToken(data.token);
  const snap = tx ? await tx.get(inviteRef(id)) : await inviteRef(id).get();
  const invite = snap.data() as Invite | undefined;
  const proven = !!invite && (token !== null
    ? tokenMatches(token, invite.tokenHash)
    : !!invite.emailHint && !!callerEmail && invite.emailHint === callerEmail.toLowerCase());
  if (!invite || !proven) {
    throw new HttpsError('not-found', 'This invite link is not valid.');
  }
  if (invite.status === 'accepted') throw new HttpsError('failed-precondition', 'This invite has already been used.');
  if (invite.status !== 'open') throw new HttpsError('failed-precondition', `This invite was ${invite.status}.`);
  if (invite.linkExpiresAt.toMillis() <= Date.now()) {
    throw new HttpsError('failed-precondition', 'This invite link has expired. Ask for a new one.');
  }
  return { id, invite };
}

/** What the accept screen shows. */
export const previewInvite = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const { invite } = await openInvite(asObject(req.data), caller.email);
  const [inviter, org] = await Promise.all([
    userRef(invite.invitedBy).get().then(s => s.data() as Profile | undefined),
    invite.orgId ? orgRef(invite.orgId).get().then(s => s.data() as Org | undefined) : undefined,
  ]);
  return {
    role: invite.role,
    inviterName: inviter?.role === 'admin' ? 'Raise That Bar' : inviter ? displayName(inviter) : 'Raise That Bar',
    inviterRole: inviter?.role ?? null,
    orgName: org?.name ?? null,
    orgLogo: org?.logo ?? null,
    orgRole: invite.orgRole ?? null,
    modules: invite.modules,
    accessExpiresAt: invite.accessExpiresAt.toMillis(),
    linkExpiresAt: invite.linkExpiresAt.toMillis(),
  };
});

/** Who may accept an invite of this role, given their current profile. */
function refusal(role: InviteRole, me: Profile | undefined): string | null {
  if (!me) return null;
  if (me.status === 'disabled') return 'This account is disabled.';
  if (me.role === 'admin') return 'Admin accounts cannot accept invites.';
  if (me.role === 'trainee') {
    return 'You are already coached by a team. Leave it (in Profile) before accepting another invite.';
  }
  if (me.role === 'trainer') {
    return role === 'trainer'
      ? 'You are already a coach in an organization. Leave it before joining another.'
      : 'Coach accounts cannot join as a client.';
  }
  return null; // personal (pending, active or expired)
}

/** Accept: in one transaction, check everything again, set the profile, close the invite. */
export const acceptInvite = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const data = asObject(req.data);

  await db().runTransaction(async tx => {
    const { id, invite } = await openInvite(data, caller.email, tx);
    const ref = userRef(caller.uid);
    const me = (await tx.get(ref)).data() as Profile | undefined;
    const refused = refusal(invite.role, me);
    if (refused) throw new HttpsError('failed-precondition', refused);

    const now = Timestamp.now();
    const update: Record<string, unknown> = {
      role: invite.role,
      status: 'active',
      modules: invite.modules,
      expiresAt: invite.accessExpiresAt,
      approvedAt: now,
      approvedBy: invite.invitedBy,
    };

    if (invite.role === 'trainee' || invite.role === 'trainer') {
      if (!invite.orgId) {
        throw new HttpsError('failed-precondition', 'This invite is from before teams. Ask for a new one.');
      }
      const orgId = invite.orgId;
      const [org, inviter] = await Promise.all([
        tx.get(orgRef(orgId)).then(s => s.data() as Org | undefined),
        tx.get(userRef(invite.invitedBy)).then(s => s.data() as Profile | undefined),
      ]);
      if (!orgOpen(org)) throw new HttpsError('failed-precondition', 'This team\'s subscription is not active.');
      const m = await readMembers(tx, orgId);
      if (invite.role === 'trainee') {
        if (m.clients.size >= org.seatLimit) throw new HttpsError('resource-exhausted', 'This team has no free client seats.');
        const lead = inviter?.role === 'trainer' && inviter.orgId === orgId
          ? { leadCoachId: invite.invitedBy, leadCoachName: displayName(inviter) } : {};
        Object.assign(update, deleted(TRAINER_FIELDS), deleted(TRAINEE_FIELDS), {
          orgId, ...lead, targetsSetBy: 'self',
        });
      } else {
        if (m.coaches.size >= org.coachLimit) throw new HttpsError('resource-exhausted', 'This team has no free coach seats.');
        Object.assign(update, deleted(TRAINEE_FIELDS), deleted(TRAINER_FIELDS), {
          orgId, orgRole: invite.orgRole ?? 'coach', modules: org.planModules, expiresAt: null,
        });
      }
    } else {
      // An invite never shortens access a personal user already has.
      const current = me?.role === 'personal' && me.status === 'active' ? me.expiresAt : null;
      if (current && current.toMillis() > invite.accessExpiresAt.toMillis()) update.expiresAt = current;
      // A personal user stays personal and keeps an admin-set `nutrients`; a former client or coach loses theirs.
      for (const f of [...TRAINEE_FIELDS, ...TRAINER_FIELDS]) {
        if (f === 'nutrients' && me?.role === 'personal') continue;
        update[f] = FieldValue.delete();
      }
    }

    if (me) {
      // Access granted by invite replaces a free trial.
      tx.update(ref, { ...update, trial: FieldValue.delete() });
    } else {
      const created: Record<string, unknown> = {
        email: caller.email, displayName: caller.name, source: 'invite', createdAt: now, ...update,
      };
      for (const [k, v] of Object.entries(created)) if (v instanceof FieldValue) delete created[k];
      tx.create(ref, created);
    }
    tx.update(inviteRef(id), { status: 'accepted', acceptedBy: caller.uid, acceptedEmail: caller.email, acceptedAt: now });
  });

  return { role: (await userRef(caller.uid).get()).data()?.role };
});

export const declineInvite = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const data = asObject(req.data);
  await db().runTransaction(async tx => {
    const { id } = await openInvite(data, caller.email, tx);
    tx.update(inviteRef(id), { status: 'declined', declinedAt: Timestamp.now() });
  });
  return { ok: true };
});

/**
 * Open, unexpired invites addressed to the caller's verified email (spec §3):
 * the fallback for someone who never got or lost the link. Each one can be
 * previewed, accepted or declined by id alone (see openInvite).
 */
export const listMyInvites = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const email = caller.email.toLowerCase();
  if (!email) return { invites: [] };
  const snap = await db().collection('invites')
    .where('emailHint', '==', email).where('status', '==', 'open').get();
  const now = Date.now();
  const open = snap.docs
    .map(d => ({ id: d.id, invite: d.data() as Invite }))
    .filter(({ invite }) => invite.linkExpiresAt.toMillis() > now)
    .sort((a, b) => b.invite.createdAt.toMillis() - a.invite.createdAt.toMillis());
  const inviterIds = [...new Set(open.map(o => o.invite.invitedBy))];
  const inviters = new Map(await Promise.all(inviterIds.map(async uid =>
    [uid, (await userRef(uid).get()).data() as Profile | undefined] as const)));
  const orgIds = [...new Set(open.map(o => o.invite.orgId).filter((x): x is string => !!x))];
  const orgs = new Map(await Promise.all(orgIds.map(async id =>
    [id, (await orgRef(id).get()).data() as Org | undefined] as const)));
  return {
    invites: open.map(({ id, invite }) => {
      const inviter = inviters.get(invite.invitedBy);
      return {
        inviteId: id,
        role: invite.role,
        orgName: invite.orgId ? orgs.get(invite.orgId)?.name ?? null : null,
        inviterName: inviter?.role === 'admin' ? 'Raise That Bar' : inviter ? displayName(inviter) : 'Raise That Bar',
        modules: invite.modules,
        accessExpiresAt: invite.accessExpiresAt.toMillis(),
        linkExpiresAt: invite.linkExpiresAt.toMillis(),
      };
    }),
  };
});
