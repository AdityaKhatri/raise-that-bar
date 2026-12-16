import { Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';

// Organizations for the functions tests (ADR 0005, spec §2b): an org doc, a
// coach in it and a client of it, written straight with the Admin SDK.

const DAY = 24 * 60 * 60 * 1000;
export const both = { workout: true, nutrition: true };
export const inFuture = (days: number) => Date.now() + days * DAY;

export function orgDoc(extra: Record<string, unknown> = {}) {
  return {
    name: 'Team', contactName: '', contactEmail: '', contactPhone: '', logo: null, status: 'active',
    expiresAt: Timestamp.fromMillis(inFuture(60)), planModules: { workout: true, nutrition: false },
    seatLimit: 3, coachLimit: 3, createdAt: Timestamp.now(), createdBy: 'admin', updatedAt: Timestamp.now(),
    ...extra,
  };
}

/** A new org (auto id) with these fields over orgDoc's defaults. */
export async function seedOrg(db: Firestore, extra: Record<string, unknown> = {}): Promise<string> {
  const ref = db.collection('orgs').doc();
  await ref.set(orgDoc(extra));
  return ref.id;
}

export const coachProfile = (orgId: string, extra: Record<string, unknown> = {}) => ({
  role: 'trainer', status: 'active', expiresAt: null, modules: both, orgId, orgRole: 'manager', ...extra,
});

export const clientProfile = (orgId: string, extra: Record<string, unknown> = {}) => ({
  role: 'trainee', status: 'active', expiresAt: Timestamp.fromMillis(inFuture(20)),
  modules: { workout: true, nutrition: false }, orgId, targetsSetBy: 'self', ...extra,
});

/** Fields no profile may keep once organizations exist (ADR 0005). */
export const LEGACY_FIELDS = ['trainerId', 'trainerName', 'trainerStatus', 'trainerExpiresAt', 'trainerPlanModules'];
