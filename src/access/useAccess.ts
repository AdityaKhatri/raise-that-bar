import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import type { DocumentData } from 'firebase/firestore';
import { firebase } from '../lib/firebase';
import { computeAccess } from './computeAccess';
import type { AccessProfile, AccessState, Modules, Role } from './types';

export interface AccessResult {
  state: AccessState;
  role: Role | null;
  modules: Modules;
  expiresAt: number | null;
  canWrite: boolean;
  writableUntil: number | null;
  /** undefined while Firebase Auth restores the session. */
  user: User | null | undefined;
  profile: AccessProfile | null;
  /** A profile snapshot (cached or server) has arrived for the current user. */
  profileLoaded: boolean;
  /** The server confirmed there is no profile doc yet: call requestAccess. */
  profileMissing: boolean;
  /** The profile shown came from the offline cache. */
  fromCache: boolean;
  error: string | null;
}

interface Snap {
  uid: string;
  profile: AccessProfile | null;
  fromCache: boolean;
  /** Listener error. A later snapshot (e.g. after re-subscribing) replaces it. */
  error: string | null;
}

const NO_MODULES: Modules = { workout: false, nutrition: false };
const TICK_MS = 60_000;

/** Firestore Timestamps to epoch ms, so the profile is plain data for computeAccess. */
function toProfile(data: DocumentData): AccessProfile {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    out[k] = v && typeof v === 'object' && typeof (v as { toMillis?: unknown }).toMillis === 'function'
      ? (v as { toMillis(): number }).toMillis()
      : v;
  }
  return out as unknown as AccessProfile;
}

/**
 * Subscribes to the signed-in user's `users/{uid}` profile and derives the
 * access state (spec §5). Re-evaluates every minute so expiry takes effect
 * without a reload, and immediately when the profile changes (e.g. approval).
 */
export function useAccess(): AccessResult {
  const { auth, db } = firebase();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => onAuthStateChanged(auth, setUser), [auth]);

  const uid = user?.uid ?? null;
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(
      doc(db, 'users', uid),
      { includeMetadataChanges: true },
      s => setSnap({ uid, profile: s.exists() ? toProfile(s.data()) : null, fromCache: s.metadata.fromCache, error: null }),
      e => setSnap({ uid, profile: null, fromCache: true, error: e.message }),
    );
  }, [db, uid]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Ignore a snapshot or error left over from a previous user.
  const current = snap && snap.uid === uid ? snap : null;
  const profile = current?.profile ?? null;

  const access = useMemo(() => computeAccess(profile, null, now), [profile, now]);

  if (!user) {
    return {
      state: 'signed-out', role: null, modules: NO_MODULES, expiresAt: null, canWrite: false, writableUntil: null,
      user, profile: null, profileLoaded: false, profileMissing: false, fromCache: false, error: null,
    };
  }

  return {
    ...access,
    user,
    profile,
    profileLoaded: !!current && !current.error,
    profileMissing: !!current && !current.error && !current.profile && !current.fromCache,
    fromCache: current?.fromCache ?? false,
    error: current?.error ?? null,
  };
}
