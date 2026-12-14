import { HttpsError } from 'firebase-functions/v2/https';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import type { Modules, Profile, ProfileStatus } from './types.js';

// ─── Caller checks ───────────────────────────────────────────────────────────

/** Signed-in caller with a verified email. Returns the uid from the token, never from data. */
export function requireVerifiedUser(req: CallableRequest<unknown>): {
  uid: string;
  email: string;
  name: string;
} {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const token = req.auth.token;
  if (token.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Your Google account email is not verified.');
  }
  return { uid: req.auth.uid, email: token.email ?? '', name: (token.name as string | undefined) ?? '' };
}

/**
 * Caller's own profile must have role 'admin' and status 'active' (spec §3,
 * "Admin role"). The `admin` custom claim is not trusted on its own.
 */
export async function requireAdmin(req: CallableRequest<unknown>): Promise<string> {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const me = await getFirestore().doc(`users/${req.auth.uid}`).get();
  const data = me.data();
  if (!data || data.role !== 'admin' || data.status !== 'active') {
    throw new HttpsError('permission-denied', 'Admin only.');
  }
  return req.auth.uid;
}

/** An active trainer whose own subscription has not ended. */
export function activeTrainer(p: Profile | undefined): p is Profile & { expiresAt: Timestamp } {
  return !!p && p.role === 'trainer' && p.status === 'active' && !!p.expiresAt && p.expiresAt.toMillis() > Date.now();
}

// ─── Profile fields ──────────────────────────────────────────────────────────

/** Trainee-only fields, cleared when a profile stops being a trainee. */
export const TRAINEE_FIELDS = ['trainerId', 'trainerName', 'trainerStatus', 'trainerExpiresAt', 'trainerPlanModules', 'targetsSetBy'];
/** Trainer-only fields, cleared when a profile stops being a trainer. */
export const TRAINER_FIELDS = ['planModules', 'seatLimit'];

// ─── Field parsers ───────────────────────────────────────────────────────────

export function asObject(data: unknown): Record<string, unknown> {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new HttpsError('invalid-argument', 'Expected an object.');
  }
  return data as Record<string, unknown>;
}

export function parseUid(v: unknown): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > 128 || v.includes('/')) {
    throw new HttpsError('invalid-argument', '`uid` must be a user id.');
  }
  return v;
}

/** Accepts epoch milliseconds or an ISO-8601 string. */
export function parseTimestamp(v: unknown, field: string): Timestamp {
  let ms: number;
  if (typeof v === 'number') ms = v;
  else if (typeof v === 'string') ms = Date.parse(v);
  else throw new HttpsError('invalid-argument', `\`${field}\` must be epoch ms or an ISO date.`);
  if (!Number.isFinite(ms)) throw new HttpsError('invalid-argument', `\`${field}\` is not a valid date.`);
  return Timestamp.fromMillis(ms);
}

export function parseModules(v: unknown, field: string): Modules {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || typeof o.workout !== 'boolean' || typeof o.nutrition !== 'boolean') {
    throw new HttpsError('invalid-argument', `\`${field}\` must be { workout: boolean, nutrition: boolean }.`);
  }
  return { workout: o.workout, nutrition: o.nutrition };
}

export function parseSeatLimit(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 10000) {
    throw new HttpsError('invalid-argument', '`seatLimit` must be a non-negative integer.');
  }
  return v;
}

const STATUSES: readonly ProfileStatus[] = ['pending', 'active', 'disabled'];

export function parseStatus(v: unknown): ProfileStatus {
  if (!STATUSES.includes(v as ProfileStatus)) {
    throw new HttpsError('invalid-argument', '`status` must be pending, active or disabled.');
  }
  return v as ProfileStatus;
}
