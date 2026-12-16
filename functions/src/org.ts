import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { DocumentReference, QuerySnapshot, Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { TRAINEE_FIELDS, TRAINER_FIELDS } from './validate.js';
import type { Invite, Org, Profile } from './types.js';

// Organizations of coaches (ADR 0005, spec §2b): shared helpers for the
// callables. Transactions read everything before they write, so the helpers
// that read take the transaction and the ones that write only queue writes.

export const db = () => getFirestore();
export const userRef = (uid: string) => db().collection('users').doc(uid);
export const orgRef = (id: string) => db().collection('orgs').doc(id);

/** How long the clients of a closed org keep writing, on a free trial (ADR 0004, ADR 0005). */
export const CLIENT_TRIAL_DAYS = 7;
export const DAY_MS = 24 * 60 * 60 * 1000;

export function deleted(fields: string[]): Record<string, FieldValue> {
  return Object.fromEntries(fields.map(f => [f, FieldValue.delete()]));
}

/** The org is active and its subscription has not ended. */
export function orgOpen(o: Org | undefined): o is Org {
  return !!o && o.status === 'active' && o.expiresAt.toMillis() > Date.now();
}

export function displayName(p: Pick<Profile, 'displayName' | 'email'>): string {
  return p.displayName || p.email;
}

export interface CoachContext {
  uid: string;
  me: Profile & { orgId: string };
  orgId: string;
  org: Org;
}

/**
 * The caller as a coach: a trainer with an org. By default the org must be
 * open (active, not past its end date) and the caller's profile active;
 * `anyState` accepts an ended or disabled org (letting a client go stays
 * possible), `manager` also requires orgRole 'manager'.
 */
export async function requireCoach(
  tx: Transaction, uid: string, opts: { manager?: boolean; anyState?: boolean } = {},
): Promise<CoachContext> {
  const me = (await tx.get(userRef(uid))).data() as Profile | undefined;
  if (!me || me.role !== 'trainer' || !me.orgId) {
    throw new HttpsError('permission-denied', 'Only a coach of an organization can do this.');
  }
  if (opts.manager && me.orgRole !== 'manager') {
    throw new HttpsError('permission-denied', 'Only a manager of the organization can do this.');
  }
  const org = (await tx.get(orgRef(me.orgId))).data() as Org | undefined;
  if (!org) throw new HttpsError('failed-precondition', 'Your organization no longer exists.');
  if (!opts.anyState && (me.status !== 'active' || !orgOpen(org))) {
    throw new HttpsError('permission-denied', 'Your organization\'s subscription is not active.');
  }
  return { uid, me: me as Profile & { orgId: string }, orgId: me.orgId, org };
}

/** A client of the org, or not-found (other users' profiles look the same as missing ones). */
export function requireClient(client: Profile | undefined, orgId: string): Profile {
  if (!client || client.role !== 'trainee' || client.orgId !== orgId) {
    throw new HttpsError('not-found', 'No such client.');
  }
  return client;
}

export interface OrgMembers {
  coaches: QuerySnapshot;
  clients: QuerySnapshot;
  openInvites: QuerySnapshot;
}

/** Everyone in the org, and its open invites (within a transaction, before any write). */
export async function readMembers(tx: Transaction, orgId: string): Promise<OrgMembers> {
  const users = db().collection('users');
  const [coaches, clients, openInvites] = await Promise.all([
    tx.get(users.where('orgId', '==', orgId).where('role', '==', 'trainer')),
    tx.get(users.where('orgId', '==', orgId).where('role', '==', 'trainee')),
    tx.get(db().collection('invites').where('orgId', '==', orgId).where('status', '==', 'open')),
  ]);
  return { coaches, clients, openInvites };
}

/** Seats in use: members plus open, unexpired invites of that kind. */
export function seatsUsed(m: OrgMembers): { clients: number; coaches: number } {
  const now = Date.now();
  const open = m.openInvites.docs.map(d => d.data() as Invite).filter(i => i.linkExpiresAt.toMillis() > now);
  return {
    clients: m.clients.size + open.filter(i => i.role === 'trainee').length,
    coaches: m.coaches.size + open.filter(i => i.role === 'trainer').length,
  };
}

export function managerCount(m: OrgMembers): number {
  return m.coaches.docs.filter(d => d.get('orgRole') === 'manager' && d.get('status') !== 'disabled').length;
}

/**
 * Refuses removing `uid` from the org's coaches when that would leave the org
 * without a manager while other coaches remain, or with no coach at all.
 */
export function checkCoachCanGo(m: OrgMembers, uid: string, closesOrg: 'close' | 'refuse'): { last: boolean } {
  const others = m.coaches.docs.filter(d => d.id !== uid);
  if (others.length === 0) {
    if (closesOrg === 'refuse') {
      throw new HttpsError('failed-precondition', 'This is the organization\'s last coach. Ask the admin to close the organization instead.');
    }
    return { last: true };
  }
  const leaving = m.coaches.docs.find(d => d.id === uid);
  const isManager = leaving?.get('orgRole') === 'manager';
  if (isManager && !others.some(d => d.get('orgRole') === 'manager')) {
    throw new HttpsError('failed-precondition', 'The organization needs another manager first. Make another coach a manager.');
  }
  return { last: false };
}

/** A coach leaves the org: clients they led lose their lead coach. Queue only (reads done in `m`). */
export function clearLeadCoach(tx: Transaction, m: OrgMembers, coachUid: string): void {
  for (const c of m.clients.docs) {
    if (c.get('leadCoachId') === coachUid) {
      tx.update(c.ref, { leadCoachId: FieldValue.delete(), leadCoachName: FieldValue.delete() });
    }
  }
}

/** What a coach's profile becomes when they stop being a coach: a personal user with the org's end date. */
export function coachToPersonal(org: Org, status: 'keep' | 'pending', current: Profile): Record<string, unknown> {
  return {
    ...deleted(TRAINER_FIELDS),
    role: 'personal',
    status: status === 'pending' ? 'pending' : current.status,
    expiresAt: org.expiresAt,
  };
}

/**
 * Close an org (ADR 0005, amending ADR 0004): every coach becomes a personal
 * user with the org's end date; every client a personal user on a
 * CLIENT_TRIAL_DAYS trial (a disabled one stays disabled); open invites are
 * revoked; the org is `closed`. Queue only: `m` and `org` were read before.
 */
export function closeOrg(
  tx: Transaction, orgId: string, org: Org, m: OrgMembers,
): { coachesConverted: number; clientsConverted: number; invitesRevoked: number } {
  const now = Timestamp.now();
  const trialEnds = Timestamp.fromMillis(now.toMillis() + CLIENT_TRIAL_DAYS * DAY_MS);
  for (const c of m.coaches.docs) tx.update(c.ref, coachToPersonal(org, 'keep', c.data() as Profile));
  for (const c of m.clients.docs) {
    tx.update(c.ref, {
      ...deleted(TRAINEE_FIELDS),
      role: 'personal',
      status: c.get('status') === 'disabled' ? 'disabled' : 'active',
      expiresAt: trialEnds,
      modules: { workout: true, nutrition: true },
      trial: true,
    });
  }
  for (const i of m.openInvites.docs) tx.update(i.ref, { status: 'revoked', revokedAt: now });
  tx.update(orgRef(orgId), { status: 'closed', updatedAt: now });
  return { coachesConverted: m.coaches.size, clientsConverted: m.clients.size, invitesRevoked: m.openInvites.size };
}

/** A new org doc (createdBy: the admin). */
export function newOrg(
  fields: Pick<Org, 'name' | 'expiresAt' | 'planModules' | 'seatLimit' | 'coachLimit'> & Partial<Pick<Org, 'contactName' | 'contactEmail' | 'contactPhone' | 'status' | 'nutrients'>>,
  createdBy: string,
): Org {
  const now = Timestamp.now();
  return {
    contactName: '', contactEmail: '', contactPhone: '', logo: null, status: 'active',
    ...fields,
    createdAt: now, createdBy, updatedAt: now,
  };
}

export type { DocumentReference };
