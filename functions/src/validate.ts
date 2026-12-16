import { HttpsError } from 'firebase-functions/v2/https';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import type { Modules, NutrientSet, OrgRole, ProfileStatus } from './types.js';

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

// ─── Profile fields ──────────────────────────────────────────────────────────

/** Trainee fields from before organizations (ADR 0005); deleted wherever trainee fields are. */
export const LEGACY_TRAINEE_FIELDS = ['trainerId', 'trainerName', 'trainerStatus', 'trainerExpiresAt', 'trainerPlanModules'];
/**
 * Trainee-only fields, cleared when a profile stops being a trainee. `nutrients`
 * is here so a client's coach-set choice goes when they leave, and a personal
 * user's admin-set one goes when they join an org (its default applies); paths
 * that keep someone personal (approve, personal invite) keep it.
 */
export const TRAINEE_FIELDS = ['orgId', 'leadCoachId', 'leadCoachName', 'targetsSetBy', 'nutrients', ...LEGACY_TRAINEE_FIELDS];
/** Trainer-only fields, cleared when a profile stops being a trainer (planModules and seatLimit: before ADR 0005). */
export const TRAINER_FIELDS = ['orgId', 'orgRole', 'planModules', 'seatLimit'];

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

// ─── Organizations (spec §2b) ────────────────────────────────────────────────

export function parseOrgId(v: unknown): string {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) {
    throw new HttpsError('invalid-argument', '`orgId` must be an organization id.');
  }
  return v;
}

const ORG_ROLES: readonly OrgRole[] = ['manager', 'coach'];

export function parseOrgRole(v: unknown): OrgRole {
  if (!ORG_ROLES.includes(v as OrgRole)) throw new HttpsError('invalid-argument', '`orgRole` must be manager or coach.');
  return v as OrgRole;
}

export function parseOrgName(v: unknown): string {
  const name = typeof v === 'string' ? v.trim() : '';
  if (name.length < 1 || name.length > 80) throw new HttpsError('invalid-argument', 'The name must be 1 to 80 characters.');
  return name;
}

/** Optional contact text: '' when absent. */
export function parseText(v: unknown, field: string, max: number): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' || v.trim().length > max) {
    throw new HttpsError('invalid-argument', `\`${field}\` must be text of at most ${max} characters.`);
  }
  return v.trim();
}

export function parseContactEmail(v: unknown): string {
  const email = parseText(v, 'contactEmail', 254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpsError('invalid-argument', 'The contact email is not an email address.');
  return email;
}

export const MAX_LOGO_CHARS = 150_000;

/** A small image as a data URL, or null for none. */
export function parseLogo(v: unknown): string | null {
  if (v === null) return null;
  if (typeof v !== 'string' || v.length > MAX_LOGO_CHARS
    || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v)) {
    throw new HttpsError('invalid-argument', 'The logo must be a PNG, JPEG or WebP image under 100 KB.');
  }
  return v;
}

export function parseCoachLimit(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 1000) {
    throw new HttpsError('invalid-argument', '`coachLimit` must be a whole number from 1 to 1000.');
  }
  return v;
}

/** Mirrors DEFAULT_NUTRIENTS in src/lib/nutrients.ts (docs/spec/nutrition.md §1). */
export const DEFAULT_NUTRIENTS: NutrientSet = { protein: true, carbs: true, fiber: true, fat: false };
const NUTRIENT_KEYS = ['protein', 'carbs', 'fiber', 'fat'] as const;

/** Exactly { protein, carbs, fiber, fat }, each a boolean. */
export function parseNutrients(v: unknown, field = 'nutrients'): NutrientSet {
  const o = v as Record<string, unknown> | null;
  const ok = !!o && typeof o === 'object' && !Array.isArray(o)
    && Object.keys(o).length === NUTRIENT_KEYS.length
    && NUTRIENT_KEYS.every(k => typeof o[k] === 'boolean');
  if (!ok) throw new HttpsError('invalid-argument', `\`${field}\` must be { protein, carbs, fiber, fat }, each true or false.`);
  return { protein: o!.protein as boolean, carbs: o!.carbs as boolean, fiber: o!.fiber as boolean, fat: o!.fat as boolean };
}

export function parsePlanModules(v: unknown): Modules {
  const m = parseModules(v, 'planModules');
  if (!m.workout && !m.nutrition) throw new HttpsError('invalid-argument', 'Turn on at least one module.');
  return m;
}
