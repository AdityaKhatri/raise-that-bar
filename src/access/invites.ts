import { useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { FirebaseError } from 'firebase/app';
import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { usePagedQuery } from '../lib/pagedQuery';
import type { Paged } from '../lib/pagedQuery';
import type { Firestore, Timestamp } from 'firebase/firestore';
import { firebase } from '../lib/firebase';
import type { PendingInvite } from '../lib/invite';
import type { Modules, OrgRole, Role } from './types';

// Client side of the invite callables (spec §3) and the inviter's live list.
// Firebase is imported here, so only account-mode code loads this module.

export type InviteRole = 'trainer' | 'trainee' | 'personal';
export type InviteStatus = 'open' | 'accepted' | 'declined' | 'revoked';

export interface InvitePreview {
  role: InviteRole;
  inviterName: string;
  inviterRole: Role | null;
  /** The org a coach or client invite joins (ADR 0005). */
  orgName: string | null;
  orgLogo: string | null;
  orgRole: OrgRole | null;
  modules: Modules;
  accessExpiresAt: number;
  linkExpiresAt: number;
}

export interface CreatedInvite {
  inviteId: string;
  token: string;
  linkExpiresAt: number;
  /** Set when the inviter asked for an email (docs/spec/invite-email.md §3). */
  emailed?: boolean;
  /** Why the email didn't go out; the link still works. */
  emailError?: string;
}

/** An invite as its sender (or an admin) sees it. Timestamps in epoch ms. */
export interface SentInvite {
  id: string;
  role: InviteRole;
  status: InviteStatus;
  invitedBy: string;
  invitedByName?: string;
  orgId?: string;
  orgRole?: OrgRole;
  modules: Modules;
  accessExpiresAt: number;
  linkExpiresAt: number;
  createdAt: number;
  emailHint?: string;
  acceptedEmail?: string;
  acceptedAt?: number;
}

async function call<T>(name: string, data: unknown): Promise<T> {
  try {
    const r = await httpsCallable<unknown, T>(firebase().functions, name)(data);
    return r.data;
  } catch (e) {
    throw new Error(inviteErrorMessage(e), { cause: e });
  }
}

export function inviteErrorMessage(e: unknown): string {
  const code = e instanceof FirebaseError ? e.code : '';
  if (code === 'functions/unavailable' || (code === 'functions/internal' && !navigator.onLine)) {
    return 'No connection. Check your internet and try again.';
  }
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}

export const previewInvite = (i: PendingInvite) => call<InvitePreview>('previewInvite', i);
export const acceptInvite = (i: PendingInvite) => call<{ role: Role }>('acceptInvite', i);
export const declineInvite = (i: PendingInvite) => call<{ ok: true }>('declineInvite', i);

/** An open invite addressed to the signed-in user's email (listMyInvites). */
export interface MyInvite {
  inviteId: string;
  role: InviteRole;
  inviterName: string;
  /** The team a coach or client invite joins (ADR 0005). */
  orgName: string | null;
  modules: Modules | null;
  accessExpiresAt: number;
  linkExpiresAt: number;
}

export const listMyInvites = () => call<{ invites: MyInvite[] }>('listMyInvites', {}).then(r => r.invites);

export const trainerInvite = (data: { modules: Modules; accessExpiresAt: number; linkDays?: number; emailHint?: string; sendEmail?: boolean }) =>
  call<CreatedInvite>('trainerInvite', data);
export const trainerRevokeInvite = (inviteId: string) => call<{ ok: true }>('trainerRevokeInvite', { inviteId });

export const adminInvite = (data: (
  | { role: 'personal'; accessExpiresAt: number; modules: Modules }
  | { role: 'trainer'; orgId: string; orgRole: OrgRole }
) & { linkDays?: number; emailHint?: string; sendEmail?: boolean }) => call<CreatedInvite>('adminInvite', data);

/** Manager (or admin, with orgId): invite a coach into the org. */
export const orgInviteCoach = (data: { orgRole: OrgRole; orgId?: string; linkDays?: number; emailHint?: string; sendEmail?: boolean }) =>
  call<CreatedInvite>('orgInviteCoach', data);

/** An address entered means "email the invite too" (docs/spec/invite-email.md §1). */
export const emailFields = (emailHint: string) => (emailHint ? { emailHint, sendEmail: true } : {});

/** InviteLink's email line for a created invite sent with `emailFields(to)`. */
export const emailStatus = (created: CreatedInvite, to: string) =>
  created.emailed ? { emailedTo: to } : created.emailError ? { emailError: created.emailError } : {};

/** Loose check before sending; the callable validates for real. */
export const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
/** A client leaves their org; the account goes back to waiting for approval. */
export const leaveTrainer = () => call<{ ok: true }>('leaveTrainer', {});

export const adminRevokeInvite = (inviteId: string) => call<{ ok: true }>('adminRevokeInvite', { inviteId });

const ms = (v: unknown): number | undefined =>
  v && typeof (v as Timestamp).toMillis === 'function' ? (v as Timestamp).toMillis() : undefined;

function toSentInvite(id: string, d: Record<string, unknown>): SentInvite {
  return {
    id,
    role: d.role as InviteRole,
    status: d.status as InviteStatus,
    invitedBy: d.invitedBy as string,
    invitedByName: d.invitedByName as string | undefined,
    orgId: d.orgId as string | undefined,
    orgRole: d.orgRole as OrgRole | undefined,
    modules: d.modules as Modules,
    accessExpiresAt: ms(d.accessExpiresAt) ?? 0,
    linkExpiresAt: ms(d.linkExpiresAt) ?? 0,
    createdAt: ms(d.createdAt) ?? 0,
    emailHint: d.emailHint as string | undefined,
    acceptedEmail: d.acceptedEmail as string | undefined,
    acceptedAt: ms(d.acceptedAt),
  };
}

/** Invites per page of the sent list: newest first, older ones on "Show more". */
export const INVITES_PAGE = 20;

export type SentInvitesState = Paged<SentInvite>;

/** Whose invites a list shows: one sender's, one org's (its coaches see them all), or every invite (admins). */
export type InviteScope = { sender: string } | { orgId: string } | null;

/**
 * The sent invites, newest first, a page at a time (live). The rules require
 * the filter; each needs its index in firestore.indexes.json (invitedBy or
 * orgId, with createdAt).
 */
export function useSentInvites(scope: InviteScope, enabled = true, db?: Firestore): SentInvitesState {
  // The admin view passes its memory-only Firestore (ADR 0006).
  const coll = () => collection(db ?? firebase().db, 'invites');
  const key = !scope ? '*' : 'sender' in scope ? `by/${scope.sender}` : `org/${scope.orgId}`;
  return usePagedQuery<SentInvite>(
    enabled ? `invites/${key}` : null,
    () => (!scope
      ? query(coll(), orderBy('createdAt', 'desc'))
      : 'sender' in scope
        ? query(coll(), where('invitedBy', '==', scope.sender), orderBy('createdAt', 'desc'))
        : query(coll(), where('orgId', '==', scope.orgId), orderBy('createdAt', 'desc'))),
    INVITES_PAGE,
    (d, id) => toSentInvite(id, d),
  );
}

/**
 * How many of an org's client and coach invites are still open (they hold a
 * seat until used, revoked or expired). Reads only the open ones.
 */
export function useOpenOrgInvites(orgId: string, now: number): { clients: number; coaches: number } | null {
  const [state, setState] = useState<{ orgId: string; invites: SentInvite[] } | null>(null);
  useEffect(() => onSnapshot(
    query(collection(firebase().db, 'invites'), where('orgId', '==', orgId), where('status', '==', 'open')),
    snap => setState({ orgId, invites: snap.docs.map(d => toSentInvite(d.id, d.data())) }),
    () => setState({ orgId, invites: [] }),
  ), [orgId]);
  if (state?.orgId !== orgId) return null;
  const open = state.invites.filter(i => inviteState(i, now) === 'open');
  return { clients: open.filter(i => i.role === 'trainee').length, coaches: open.filter(i => i.role === 'trainer').length };
}

/** What to show for an invite's state; an open invite past its link expiry reads as expired. */
export function inviteState(i: SentInvite, now = Date.now()): 'open' | 'expired' | 'accepted' | 'declined' | 'revoked' {
  if (i.status === 'open' && i.linkExpiresAt <= now) return 'expired';
  return i.status;
}
