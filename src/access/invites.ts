import { useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { FirebaseError } from 'firebase/app';
import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { usePagedQuery } from '../lib/pagedQuery';
import type { Paged } from '../lib/pagedQuery';
import type { Timestamp } from 'firebase/firestore';
import { firebase } from '../lib/firebase';
import type { PendingInvite } from '../lib/invite';
import type { Modules, Role } from './types';

// Client side of the invite callables (spec §3) and the inviter's live list.
// Firebase is imported here, so only account-mode code loads this module.

export type InviteRole = 'trainer' | 'trainee' | 'personal';
export type InviteStatus = 'open' | 'accepted' | 'declined' | 'revoked';

export interface InvitePreview {
  role: InviteRole;
  inviterName: string;
  inviterRole: Role | null;
  modules: Modules;
  planModules: Modules | null;
  seatLimit: number | null;
  accessExpiresAt: number;
  linkExpiresAt: number;
}

export interface CreatedInvite {
  inviteId: string;
  token: string;
  linkExpiresAt: number;
}

/** An invite as its sender (or an admin) sees it. Timestamps in epoch ms. */
export interface SentInvite {
  id: string;
  role: InviteRole;
  status: InviteStatus;
  invitedBy: string;
  modules: Modules;
  planModules?: Modules;
  seatLimit?: number;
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
  modules: Modules | null;
  accessExpiresAt: number;
  linkExpiresAt: number;
}

export const listMyInvites = () => call<{ invites: MyInvite[] }>('listMyInvites', {}).then(r => r.invites);

export const trainerInvite = (data: { modules: Modules; accessExpiresAt: number; linkDays?: number; emailHint?: string }) =>
  call<CreatedInvite>('trainerInvite', data);
export const trainerRevokeInvite = (inviteId: string) => call<{ ok: true }>('trainerRevokeInvite', { inviteId });

export const adminInvite = (data: {
  role: 'trainer' | 'personal';
  accessExpiresAt: number;
  modules?: Modules;
  planModules?: Modules;
  seatLimit?: number;
  linkDays?: number;
  emailHint?: string;
}) => call<CreatedInvite>('adminInvite', data);

/** Loose check before sending; the callable validates for real. */
export const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
/** A trainee ends the link to their trainer; the account goes back to waiting for approval. */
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
    modules: d.modules as Modules,
    planModules: d.planModules as Modules | undefined,
    seatLimit: d.seatLimit as number | undefined,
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

/**
 * The sent invites, newest first, a page at a time (live). `sender` set: that
 * user's invites (rules require the filter; needs the invitedBy + createdAt
 * index in firestore.indexes.json). null: every invite (admins only).
 */
export function useSentInvites(sender: string | null, enabled = true): SentInvitesState {
  const coll = () => collection(firebase().db, 'invites');
  return usePagedQuery<SentInvite>(
    enabled ? `invites/${sender ?? '*'}` : null,
    () => (sender
      ? query(coll(), where('invitedBy', '==', sender), orderBy('createdAt', 'desc'))
      : query(coll(), orderBy('createdAt', 'desc'))),
    INVITES_PAGE,
    (d, id) => toSentInvite(id, d),
  );
}

/**
 * How many of `sender`'s trainee invites are still open (they hold a seat
 * until used, revoked or expired). Reads only the open ones, not the history.
 */
export function useOpenTraineeInvites(sender: string, now: number): number | null {
  const [state, setState] = useState<{ sender: string; invites: SentInvite[] } | null>(null);
  useEffect(() => onSnapshot(
    query(collection(firebase().db, 'invites'), where('invitedBy', '==', sender), where('status', '==', 'open')),
    snap => setState({ sender, invites: snap.docs.map(d => toSentInvite(d.id, d.data())) }),
    () => setState({ sender, invites: [] }),
  ), [sender]);
  if (state?.sender !== sender) return null;
  return state.invites.filter(i => i.role === 'trainee' && inviteState(i, now) === 'open').length;
}

/** What to show for an invite's state; an open invite past its link expiry reads as expired. */
export function inviteState(i: SentInvite, now = Date.now()): 'open' | 'expired' | 'accepted' | 'declined' | 'revoked' {
  if (i.status === 'open' && i.linkExpiresAt <= now) return 'expired';
  return i.status;
}
