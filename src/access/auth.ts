import {
  GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut as fbSignOut,
} from 'firebase/auth';
import { FirebaseError } from 'firebase/app';
import { httpsCallable } from 'firebase/functions';
import { firebase } from '../lib/firebase';

/** Popup failures that mean "this environment can't do popups", so we fall back to a redirect. */
const REDIRECT_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported',
]);

/** The user closing or replacing the popup is not an error worth showing. */
const SILENT_CODES = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request']);

function provider(): GoogleAuthProvider {
  const p = new GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  return p;
}

/** Google sign-in: popup first, redirect when the popup can't work (e.g. standalone iOS PWAs). */
export async function signInWithGoogle(): Promise<void> {
  const { auth } = firebase();
  try {
    await signInWithPopup(auth, provider());
  } catch (e) {
    const code = e instanceof FirebaseError ? e.code : '';
    if (REDIRECT_FALLBACK_CODES.has(code)) {
      await signInWithRedirect(auth, provider());
      return;
    }
    if (SILENT_CODES.has(code)) return;
    throw new Error(authErrorMessage(e), { cause: e });
  }
}

/** Surfaces an error from a redirect sign-in that came back to this page. Null when there was none. */
export async function consumeRedirectError(): Promise<string | null> {
  try {
    await getRedirectResult(firebase().auth);
    return null;
  } catch (e) {
    return authErrorMessage(e);
  }
}

export async function signOut(): Promise<void> {
  // Forget this device for notifications while still signed in (the callable needs the user).
  await import('./push').then(p => p.disablePush()).catch(() => { /* the server drops dead tokens on the next send */ });
  await fbSignOut(firebase().auth);
}

/** Creates the pending profile on first sign-in (no-op when one exists). */
export async function requestAccess(legacy: boolean): Promise<void> {
  const call = httpsCallable<{ legacy: boolean }, unknown>(firebase().functions, 'requestAccess');
  try {
    await call({ legacy });
  } catch (e) {
    throw new Error(authErrorMessage(e), { cause: e });
  }
}

function authErrorMessage(e: unknown): string {
  const code = e instanceof FirebaseError ? e.code : '';
  switch (code) {
    case 'auth/network-request-failed':
    case 'functions/unavailable':
      return 'No connection. Check your internet and try again.';
    case 'auth/unauthorized-domain':
      return 'Sign-in is not enabled for this address yet.';
    case 'functions/permission-denied':
      return 'Your Google account email is not verified.';
    default:
      return e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.';
  }
}
