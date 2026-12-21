import { createContext, useContext } from 'react';
import type { AccessProfile, AccessState, Modules, OrgDoc } from './types';

// What the app needs to know about the signed-in account. Provided by
// AccountSync (account mode only); legacy installs have no provider, so
// everything is on and writable. No Firebase import here: views use it.

export interface AccountInfo {
  uid: string;
  state: AccessState;
  canWrite: boolean;
  modules: Modules;
  profile: AccessProfile | null;
  /** The org of a coach or client (ADR 0005). */
  org: OrgDoc | null;
  /** Changes the server refused, kept locally until access allows them. */
  unsynced: number;
  syncError: string | null;
}

export const AccountContext = createContext<AccountInfo | null>(null);

const ALL_MODULES: Modules = { workout: true, nutrition: true };

/** null in legacy mode. */
export function useAccount(): AccountInfo | null {
  return useContext(AccountContext);
}

/** The signed-in coach's or client's organization; null otherwise and in legacy mode. */
export function useOrg(): OrgDoc | null {
  return useContext(AccountContext)?.org ?? null;
}

/** Modules the user can see. All on in legacy mode. */
export function useModules(): Modules {
  return useContext(AccountContext)?.modules ?? ALL_MODULES;
}

/** False when the account is read-only. Always true in legacy mode. */
export function useCanWrite(): boolean {
  return useContext(AccountContext)?.canWrite ?? true;
}

/** An active admin (ADR 0002): sees the Admin view under More (ADR 0006). */
export function isAdmin(account: AccountInfo | null): boolean {
  return account?.profile?.role === 'admin' && account.profile.status === 'active';
}

/** Views that only make sense with the workout module on. */
const WORKOUT_VIEWS = ['plan', 'workouts', 'library', 'editor', 'analyze'];

/** Views that only make sense with the nutrition module on. */
const NUTRITION_VIEWS = ['nutrition'];

export function isViewVisible(view: string, modules: Modules): boolean {
  return (modules.workout || !WORKOUT_VIEWS.includes(view))
    && (modules.nutrition || !NUTRITION_VIEWS.includes(view));
}
