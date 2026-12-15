import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { FirebaseError } from 'firebase/app';
import { firebase } from '../lib/firebase';
import { toProfile } from '../access/profile';
import type { AdminProfile, ApprovePayload, ChangeRolePayload, UpdatePayload } from './model';

export type AdminAuth =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'not-admin'; user: User }
  | { kind: 'admin'; user: User }
  | { kind: 'error'; message: string };

/**
 * Signed-in user plus whether their own profile makes them admin: role 'admin'
 * and status 'active', the same check as the rules and functions (spec §3,
 * "Admin role"). Watches the profile live, so a change made in the console
 * applies without a reload.
 */
export function useAdminAuth(): AdminAuth {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  // Result for the profile of `uid`, so a result for a previous user is ignored.
  const [check, setCheck] = useState<{ uid: string; admin: boolean } | { uid: string; error: string } | null>(null);

  useEffect(() => onAuthStateChanged(firebase().auth, setUser), []);

  useEffect(() => {
    if (!user) return;
    const uid = user.uid;
    return onSnapshot(
      doc(firebase().db, 'users', uid),
      s => {
        const p = s.data();
        setCheck({ uid, admin: !!p && p.role === 'admin' && p.status === 'active' });
      },
      e => setCheck({ uid, error: errorMessage(e) }),
    );
  }, [user]);

  if (user === undefined) return { kind: 'loading' };
  if (user === null) return { kind: 'signed-out' };
  if (!check || check.uid !== user.uid) return { kind: 'loading' };
  if ('error' in check) return { kind: 'error', message: check.error };
  return check.admin ? { kind: 'admin', user } : { kind: 'not-admin', user };
}

export interface ProfilesState {
  profiles: AdminProfile[];
  loaded: boolean;
  error: string | null;
}

/** Live list of every profile. Rules allow this for admins only. */
export function useProfiles(enabled: boolean): ProfilesState {
  const [state, setState] = useState<ProfilesState>({ profiles: [], loaded: false, error: null });

  useEffect(() => {
    if (!enabled) return;
    return onSnapshot(
      collection(firebase().db, 'users'),
      snap => setState({
        profiles: snap.docs.map(d => ({ ...toProfile(d.data()), uid: d.id })),
        loaded: true,
        error: null,
      }),
      e => setState(s => ({ ...s, loaded: true, error: errorMessage(e) })),
    );
  }, [enabled]);

  return state;
}

export async function approve(payload: ApprovePayload): Promise<void> {
  try {
    await httpsCallable(firebase().functions, 'adminApprove')(payload);
  } catch (e) {
    throw new Error(errorMessage(e), { cause: e });
  }
}

/** Returns how many trainee profiles were updated by the trainer cascade. */
export async function update(payload: UpdatePayload): Promise<number> {
  try {
    const r = await httpsCallable<UpdatePayload, { traineesUpdated?: number }>(firebase().functions, 'adminUpdate')(payload);
    return r.data.traineesUpdated ?? 0;
  } catch (e) {
    throw new Error(errorMessage(e), { cause: e });
  }
}

export interface ChangeRoleResult {
  /** Clients of a former trainer moved to a personal trial. */
  clientsConverted: number;
  invitesRevoked: number;
}

/** adminChangeRole (ADR 0004): personal user or trainee to trainer, or trainer to personal user. */
export async function changeRole(payload: ChangeRolePayload): Promise<ChangeRoleResult> {
  try {
    const r = await httpsCallable<ChangeRolePayload, Partial<ChangeRoleResult>>(firebase().functions, 'adminChangeRole')(payload);
    return { clientsConverted: r.data.clientsConverted ?? 0, invitesRevoked: r.data.invitesRevoked ?? 0 };
  } catch (e) {
    throw new Error(errorMessage(e), { cause: e });
  }
}

export function errorMessage(e: unknown): string {
  const code = e instanceof FirebaseError ? e.code : '';
  if (code === 'functions/unavailable' || code === 'auth/network-request-failed' || code === 'unavailable') {
    return 'No connection. Check your internet and try again.';
  }
  if (code === 'permission-denied' || code === 'functions/permission-denied') {
    return 'Your account is not an admin.';
  }
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}
