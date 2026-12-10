import './setup.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { Transaction } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  requireVerifiedUser, requireAdmin, asObject, parseTimestamp, parseModules, parseSeatLimit,
} from './validate.js';
import type { Invite, InviteRole, Profile } from './types.js';

// Invite links (docs/spec/subscriptions.md §2 "invites", §3, ADR 0001 decision 11).
// A link carries `<inviteId>.<token>`; only sha256(token) is stored. Single use,
// expires at linkExpiresAt. Accepting is the only way to become a trainee, and
// the only way to join without admin approval.

const db = () => getFirestore();
const userRef = (uid: string) => db().collection('users').doc(uid);
const inviteRef = (id: string) => db().collection('invites').doc(id);

const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_LINK_DAYS = 7;
const MAX_LINK_DAYS = 30;

/** Cleared when a profile becomes a personal user or trainer through an invite. */
const TRAINEE_FIELDS = ['trainerId', 'trainerName', 'trainerStatus', 'trainerExpiresAt', 'trainerPlanModules', 'targetsSetBy'];
const TRAINER_FIELDS = ['planModules', 'seatLimit'];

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

function parseEmailHint(v: unknown): string | undefined {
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
  const doc: Invite = { ...invite, tokenHash: hashToken(token), status: 'open', createdAt: Timestamp.now() };
  if (doc.emailHint === undefined) delete doc.emailHint;
  if (tx) tx.create(ref, doc);
  else await ref.create(doc);
  return { inviteId: ref.id, token, linkExpiresAt: doc.linkExpiresAt.toMillis() };
}

/** Admin: invite a trainer or a personal user. */
export const adminInvite = onCall(async req => {
  const adminUid = await requireAdmin(req);
  const data = asObject(req.data);
  const role = data.role;
  if (role !== 'trainer' && role !== 'personal') {
    throw new HttpsError('invalid-argument', '`role` must be trainer or personal. Trainers invite their own trainees.');
  }
  const accessExpiresAt = parseFutureTimestamp(data.accessExpiresAt, 'accessExpiresAt');
  const linkExpiresAt = Timestamp.fromMillis(Date.now() + parseLinkDays(data.linkDays) * DAY);
  const emailHint = parseEmailHint(data.emailHint);

  if (role === 'trainer') {
    const planModules = parseModules(data.planModules, 'planModules');
    return createInvite({
      role, invitedBy: adminUid, accessExpiresAt, linkExpiresAt, emailHint, planModules,
      modules: data.modules === undefined ? planModules : parseModules(data.modules, 'modules'),
      seatLimit: data.seatLimit === undefined ? 0 : parseSeatLimit(data.seatLimit),
    });
  }
  if (data.planModules !== undefined || data.seatLimit !== undefined) {
    throw new HttpsError('invalid-argument', '`planModules` and `seatLimit` apply to trainer invites only.');
  }
  return createInvite({
    role, invitedBy: adminUid, accessExpiresAt, linkExpiresAt, emailHint,
    modules: parseModules(data.modules, 'modules'),
  });
});

/** Trainers count their active trainees plus open, unexpired trainee invites against seatLimit. */
async function seatsUsed(tx: Transaction, trainerUid: string): Promise<number> {
  const [trainees, invites] = await Promise.all([
    tx.get(db().collection('users').where('trainerId', '==', trainerUid).where('role', '==', 'trainee')),
    tx.get(db().collection('invites').where('invitedBy', '==', trainerUid).where('status', '==', 'open')),
  ]);
  const now = Date.now();
  const openInvites = invites.docs.filter(d => (d.data() as Invite).linkExpiresAt.toMillis() > now).length;
  return trainees.size + openInvites;
}

function activeTrainer(p: Profile | undefined): p is Profile & { expiresAt: Timestamp } {
  return !!p && p.role === 'trainer' && p.status === 'active' && !!p.expiresAt && p.expiresAt.toMillis() > Date.now();
}

/** Trainer: invite a trainee, within their seats, plan modules and own expiry. */
export const trainerInvite = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const data = asObject(req.data);
  const modules = parseModules(data.modules, 'modules');
  const accessExpiresAt = parseFutureTimestamp(data.accessExpiresAt, 'accessExpiresAt');
  const linkExpiresAt = Timestamp.fromMillis(Date.now() + parseLinkDays(data.linkDays) * DAY);
  const emailHint = parseEmailHint(data.emailHint);

  return db().runTransaction(async tx => {
    const me = (await tx.get(userRef(caller.uid))).data() as Profile | undefined;
    if (!activeTrainer(me)) throw new HttpsError('permission-denied', 'Only an active trainer can invite clients.');
    const plan = me.planModules ?? { workout: false, nutrition: false };
    if ((modules.workout && !plan.workout) || (modules.nutrition && !plan.nutrition)) {
      throw new HttpsError('invalid-argument', 'Your plan does not include every module in this invite.');
    }
    if (!modules.workout && !modules.nutrition) {
      throw new HttpsError('invalid-argument', 'Turn on at least one module.');
    }
    if (accessExpiresAt.toMillis() > me.expiresAt.toMillis()) {
      throw new HttpsError('invalid-argument', 'Client access cannot run past your own subscription.');
    }
    if ((await seatsUsed(tx, caller.uid)) >= (me.seatLimit ?? 0)) {
      throw new HttpsError('resource-exhausted', 'All your client seats are in use (open invites count too).');
    }
    return createInvite({
      role: 'trainee', invitedBy: caller.uid, trainerId: caller.uid, modules, accessExpiresAt, linkExpiresAt, emailHint,
    }, tx);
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

export const trainerRevokeInvite = onCall(async req => {
  const caller = requireVerifiedUser(req);
  return revoke(parseInviteId(asObject(req.data).inviteId), i => i.invitedBy === caller.uid);
});

// ─── Using a link ────────────────────────────────────────────────────────────

/** The open, unexpired invite a link points to. Wrong ids and tokens look the same. */
async function openInvite(data: Record<string, unknown>, tx?: Transaction): Promise<{ id: string; invite: Invite }> {
  const id = parseInviteId(data.inviteId);
  const token = parseToken(data.token);
  const snap = tx ? await tx.get(inviteRef(id)) : await inviteRef(id).get();
  const invite = snap.data() as Invite | undefined;
  if (!invite || !tokenMatches(token, invite.tokenHash)) {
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
  requireVerifiedUser(req);
  const { invite } = await openInvite(asObject(req.data));
  const inviter = (await userRef(invite.invitedBy).get()).data() as Profile | undefined;
  return {
    role: invite.role,
    inviterName: inviter?.displayName || inviter?.email || 'Raise That Bar',
    inviterRole: inviter?.role ?? null,
    modules: invite.modules,
    planModules: invite.planModules ?? null,
    seatLimit: invite.seatLimit ?? null,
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
    return me.trainerName
      ? `You already train with ${me.trainerName}. Leave them before accepting another invite.`
      : 'You already have a trainer. Leave them before accepting another invite.';
  }
  if (me.role === 'trainer') {
    return role === 'trainer'
      ? 'You are already a trainer. Ask the admin to change your plan.'
      : 'Trainer accounts cannot join as a client.';
  }
  return null; // personal (pending, active or expired)
}

/** Accept: in one transaction, check everything again, set the profile, close the invite. */
export const acceptInvite = onCall(async req => {
  const caller = requireVerifiedUser(req);
  const data = asObject(req.data);

  await db().runTransaction(async tx => {
    const { id, invite } = await openInvite(data, tx);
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

    if (invite.role === 'trainee') {
      const trainerUid = invite.trainerId ?? invite.invitedBy;
      const trainer = (await tx.get(userRef(trainerUid))).data() as Profile | undefined;
      if (!activeTrainer(trainer)) throw new HttpsError('failed-precondition', 'Your trainer\'s account is not active.');
      const trainees = await tx.get(db().collection('users').where('trainerId', '==', trainerUid).where('role', '==', 'trainee'));
      if (trainees.size >= (trainer.seatLimit ?? 0)) {
        throw new HttpsError('resource-exhausted', 'Your trainer has no free client seats.');
      }
      Object.assign(update, {
        trainerId: trainerUid,
        trainerName: trainer.displayName || trainer.email,
        trainerStatus: 'active',
        trainerExpiresAt: trainer.expiresAt,
        trainerPlanModules: trainer.planModules ?? { workout: false, nutrition: false },
        targetsSetBy: 'self',
      });
      for (const f of TRAINER_FIELDS) update[f] = FieldValue.delete();
    } else if (invite.role === 'trainer') {
      update.planModules = invite.planModules ?? invite.modules;
      update.seatLimit = invite.seatLimit ?? 0;
      for (const f of TRAINEE_FIELDS) update[f] = FieldValue.delete();
    } else {
      // An invite never shortens access a personal user already has.
      const current = me?.role === 'personal' && me.status === 'active' ? me.expiresAt : null;
      if (current && current.toMillis() > invite.accessExpiresAt.toMillis()) update.expiresAt = current;
      for (const f of [...TRAINEE_FIELDS, ...TRAINER_FIELDS]) update[f] = FieldValue.delete();
    }

    if (me) {
      tx.update(ref, update);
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
  requireVerifiedUser(req);
  const data = asObject(req.data);
  await db().runTransaction(async tx => {
    const { id } = await openInvite(data, tx);
    tx.update(inviteRef(id), { status: 'declined', declinedAt: Timestamp.now() });
  });
  return { ok: true };
});

