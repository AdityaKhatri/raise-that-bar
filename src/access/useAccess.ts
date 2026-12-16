import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { firebase } from '../lib/firebase';
import { computeAccess } from './computeAccess';
import { toOrg, toProfile } from './profile';
import type { AccessProfile, AccessState, Modules, OrgDoc, Role } from './types';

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
  /** The org of a coach or client (ADR 0005); null otherwise or until it loads. */
  org: OrgDoc | null;
  /** A profile snapshot (cached or server) has arrived for the current user, and their org's when they have one. */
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

interface OrgSnap {
  id: string;
  org: OrgDoc | null;
}

const NO_MODULES: Modules = { workout: false, nutrition: false };
const TICK_MS = 60_000;

/**
 * Subscribes to the signed-in user's `users/{uid}` profile, and to their
 * `orgs/{orgId}` when they are a coach or client, and derives the access state
 * (spec §5). Re-evaluates every minute so expiry takes effect without a
 * reload, and immediately when the profile or org changes (e.g. approval).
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

  const orgId = profile && (profile.role === 'trainer' || profile.role === 'trainee') ? profile.orgId ?? null : null;
  const [orgSnap, setOrgSnap] = useState<OrgSnap | null>(null);
  useEffect(() => {
    if (!orgId) return;
    return onSnapshot(
      doc(db, 'orgs', orgId),
      s => setOrgSnap({ id: orgId, org: s.exists() ? toOrg(s.id, s.data()) : null }),
      () => setOrgSnap({ id: orgId, org: null }),
    );
  }, [db, orgId]);
  const orgCurrent = orgId && orgSnap?.id === orgId ? orgSnap : null;
  const org = orgCurrent?.org ?? null;

  const access = useMemo(() => computeAccess(profile, org, now), [profile, org, now]);

  if (!user) {
    return {
      state: 'signed-out', role: null, modules: NO_MODULES, expiresAt: null, canWrite: false, writableUntil: null,
      user, profile: null, org: null, profileLoaded: false, profileMissing: false, fromCache: false, error: null,
    };
  }

  return {
    ...access,
    user,
    profile,
    org,
    profileLoaded: !!current && !current.error && (!orgId || !!orgCurrent),
    profileMissing: !!current && !current.error && !current.profile && !current.fromCache,
    fromCache: current?.fromCache ?? false,
    error: current?.error ?? null,
  };
}
