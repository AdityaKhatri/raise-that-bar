import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import type { Firestore, Query, QuerySnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { FirebaseError } from 'firebase/app';
import { firebase } from '../lib/firebase';
import { toOrg, toProfile } from '../access/profile';
import type { OrgDoc } from '../access/types';
import type { AdminProfile, ApprovePayload, ChangeRolePayload, UpdatePayload } from './model';

/**
 * Every admin read is live, from the admin's memory-only Firestore (ADR 0006).
 * A snapshot served from that cache before the server has answered is not
 * shown: it would be empty, or what an earlier visit saw, and an empty list
 * reads as "no one". Until the server answers the list is still loading.
 */
function watch(q: Query, onData: (snap: QuerySnapshot) => void, onError: (message: string) => void): () => void {
  let synced = false;
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    snap => {
      if (!snap.metadata.fromCache) synced = true;
      if (synced) onData(snap);
    },
    e => onError(errorMessage(e)),
  );
}

export interface ProfilesState {
  profiles: AdminProfile[];
  loaded: boolean;
  error: string | null;
}

/** Live list of every profile. Rules allow this for admins only. */
export function useProfiles(db: Firestore): ProfilesState {
  const [state, setState] = useState<ProfilesState>({ profiles: [], loaded: false, error: null });

  useEffect(() => watch(
    collection(db, 'users'),
    snap => setState({
      profiles: snap.docs.map(d => ({ ...toProfile(d.data()), uid: d.id })),
      loaded: true,
      error: null,
    }),
    error => setState(s => ({ ...s, loaded: true, error })),
  ), [db]);

  return state;
}

export interface OrgsState {
  orgs: OrgDoc[];
  loaded: boolean;
  error: string | null;
}

/** Live list of every organization (ADR 0005), by name. Rules allow this for admins only. */
export function useOrgs(db: Firestore): OrgsState {
  const [state, setState] = useState<OrgsState>({ orgs: [], loaded: false, error: null });

  useEffect(() => watch(
    collection(db, 'orgs'),
    snap => setState({
      orgs: snap.docs.map(d => toOrg(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name)),
      loaded: true,
      error: null,
    }),
    error => setState(s => ({ ...s, loaded: true, error })),
  ), [db]);

  return state;
}

export async function approve(payload: ApprovePayload): Promise<void> {
  try {
    await httpsCallable(firebase().functions, 'adminApprove')(payload);
  } catch (e) {
    throw new Error(errorMessage(e), { cause: e });
  }
}

export async function update(payload: UpdatePayload): Promise<void> {
  try {
    await httpsCallable(firebase().functions, 'adminUpdate')(payload);
  } catch (e) {
    throw new Error(errorMessage(e), { cause: e });
  }
}

export interface ChangeRoleResult {
  /** The coach was their team's last: it closed (ADR 0005). */
  orgClosed: boolean;
  /** Clients of a closed team moved to a personal trial. */
  clientsConverted: number;
  invitesRevoked: number;
}

/** adminChangeRole (ADR 0004, 0005): personal user or client to coach, or coach to personal user. */
export async function changeRole(payload: ChangeRolePayload): Promise<ChangeRoleResult> {
  try {
    const r = await httpsCallable<ChangeRolePayload, Partial<ChangeRoleResult>>(firebase().functions, 'adminChangeRole')(payload);
    return { orgClosed: r.data.orgClosed ?? false, clientsConverted: r.data.clientsConverted ?? 0, invitesRevoked: r.data.invitesRevoked ?? 0 };
  } catch (e) {
    throw new Error(errorMessage(e), { cause: e });
  }
}

export const OFFLINE_MESSAGE = "You're offline. The admin view needs a connection: reconnect and try again.";

export function errorMessage(e: unknown): string {
  const code = e instanceof FirebaseError ? e.code : '';
  // A callable that cannot reach the server fails as functions/internal.
  if (!navigator.onLine || code === 'functions/unavailable' || code === 'auth/network-request-failed' || code === 'unavailable') {
    return OFFLINE_MESSAGE;
  }
  // A callable says why it refused (not an admin, a client's nutrients are their coaches', …).
  if (code === 'functions/permission-denied') {
    return e instanceof Error && e.message && e.message !== 'permission-denied' ? e.message : 'Your account is not an admin.';
  }
  // A Firestore read refused by the rules: only admins open this view, so either the
  // profile just stopped being admin or the deployed rules are older than the app.
  if (code === 'permission-denied') {
    return 'The database refused this read. If you are still an admin, the deployed security rules may be older than the app: deploy the latest rules.';
  }
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}
