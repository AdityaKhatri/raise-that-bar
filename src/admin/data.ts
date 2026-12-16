import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { FirebaseError } from 'firebase/app';
import { firebase } from '../lib/firebase';
import { toOrg, toProfile } from '../access/profile';
import type { OrgDoc } from '../access/types';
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

export interface OrgsState {
  orgs: OrgDoc[];
  loaded: boolean;
  error: string | null;
}

/** Live list of every organization (ADR 0005), by name. Rules allow this for admins only. */
export function useOrgs(enabled: boolean): OrgsState {
  const [state, setState] = useState<OrgsState>({ orgs: [], loaded: false, error: null });

  useEffect(() => {
    if (!enabled) return;
    return onSnapshot(
      collection(firebase().db, 'orgs'),
      snap => setState({
        orgs: snap.docs.map(d => toOrg(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name)),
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

export function errorMessage(e: unknown): string {
  const code = e instanceof FirebaseError ? e.code : '';
  if (code === 'functions/unavailable' || code === 'auth/network-request-failed' || code === 'unavailable') {
    return 'No connection. Check your internet and try again.';
  }
  // A callable says why it refused (not an admin, a client's nutrients are their coaches', …).
  if (code === 'functions/permission-denied') {
    return e instanceof Error && e.message && e.message !== 'permission-denied' ? e.message : 'Your account is not an admin.';
  }
  // A Firestore read refused by the rules: the admin is checked before any read, so this
  // means the deployed rules are older than this page.
  if (code === 'permission-denied') {
    return 'The database refused this read. The deployed security rules may be older than this page: deploy the latest rules.';
  }
  return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
}
