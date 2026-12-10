import { useCallback, useEffect, useState } from 'react';
import { getIdTokenResult, onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { FirebaseError } from 'firebase/app';
import { firebase } from '../lib/firebase';
import { toProfile } from '../access/profile';
import type { AdminProfile, ApprovePayload, UpdatePayload } from './model';

export type AdminAuth =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'not-admin'; user: User }
  | { kind: 'admin'; user: User }
  | { kind: 'error'; message: string };

/**
 * Signed-in user plus whether their token carries `admin: true`. Forces a token
 * refresh, so a claim set with scripts/set-admin.ts shows up on the next load
 * (or on "Check again") without waiting for the hourly refresh.
 */
export function useAdminAuth(): { auth: AdminAuth; recheck: () => void } {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [nonce, setNonce] = useState(0);
  // Result of the last claim check, tagged with the user and attempt it belongs to.
  const [check, setCheck] = useState<{ key: string; admin: boolean } | { key: string; error: string } | null>(null);

  useEffect(() => onAuthStateChanged(firebase().auth, setUser), []);

  const key = user ? `${user.uid}:${nonce}` : null;
  useEffect(() => {
    if (!user || !key) return;
    let live = true;
    getIdTokenResult(user, true).then(
      r => { if (live) setCheck({ key, admin: r.claims.admin === true }); },
      e => { if (live) setCheck({ key, error: errorMessage(e) }); },
    );
    return () => { live = false; };
  }, [user, key]);

  const recheck = useCallback(() => setNonce(n => n + 1), []);

  let auth: AdminAuth;
  if (user === undefined) auth = { kind: 'loading' };
  else if (user === null) auth = { kind: 'signed-out' };
  else if (!check || check.key !== key) auth = { kind: 'loading' };
  else if ('error' in check) auth = { kind: 'error', message: check.error };
  else auth = check.admin ? { kind: 'admin', user } : { kind: 'not-admin', user };

  return { auth, recheck };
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
