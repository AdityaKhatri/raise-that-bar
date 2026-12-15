// Pure helpers for the admin view: dates, filters, seats and the payloads sent
// to adminApprove / adminUpdate. No Firebase imports, so they are unit-tested.

import { computeAccess } from '../access/computeAccess';
import type { AccessProfile, AccessState, Modules, ProfileStatus, Role } from '../access/types';

export interface AdminProfile extends AccessProfile {
  uid: string;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
/** "Expiring soon" window used by the filter and the row highlight. */
export const EXPIRING_SOON_DAYS = 14;

// ─── Dates ──────────────────────────────────────────────────────────────────
// Expiry is exclusive (access ends at expiresAt). The admin picks the last day
// of access, so a picked date D is stored as local midnight at the start of D+1.

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** 'YYYY-MM-DD' (last day of access, local time) → expiresAt in epoch ms. */
export function expiryFromDateInput(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

/** expiresAt in epoch ms → 'YYYY-MM-DD' of the last day of access (local time). */
export function dateInputFromExpiry(ms: number): string {
  const d = new Date(ms - 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local date input for today. */
export function todayInput(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Extends a last-access-day by whole months. Starts from the current expiry when
 * it is still in the future (a renewal), otherwise from today.
 */
export function addMonthsInput(currentExpiry: number | null, months: number, now: number): string {
  const startInput = currentExpiry !== null && currentExpiry > now
    ? dateInputFromExpiry(currentExpiry)
    : todayInput(now);
  const [y, mo, d] = startInput.split('-').map(Number);
  const target = new Date(y, mo - 1 + months, 1);
  // Clamp to the last day of the target month (31 Jan + 1 month → 28/29 Feb).
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d, lastDay));
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}`;
}

const DATE_FMT = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function formatDate(ms: number): string {
  return DATE_FMT.format(new Date(ms));
}

/** The last day of access, formatted. */
export function formatExpiry(ms: number): string {
  return DATE_FMT.format(new Date(ms - 1));
}

/** "in 12 days", "today", "3 days ago". Rounds to whole days. */
export function relativeDays(ms: number, now: number): string {
  const days = Math.round((ms - now) / DAY_MS);
  if (days === 0) return 'today';
  if (days > 0) return days === 1 ? 'in 1 day' : `in ${days} days`;
  return days === -1 ? '1 day ago' : `${-days} days ago`;
}

// ─── Derived state ──────────────────────────────────────────────────────────

export function accessState(p: AdminProfile, now: number): AccessState {
  return computeAccess(p, null, now).state;
}

export function isExpiringSoon(p: AdminProfile, now: number): boolean {
  if (p.status !== 'active' || p.expiresAt === null) return false;
  return p.expiresAt > now && p.expiresAt - now <= EXPIRING_SOON_DAYS * DAY_MS;
}

/** Active trainees linked to each trainer uid. */
export function seatsUsed(profiles: readonly AdminProfile[]): Map<string, number> {
  const used = new Map<string, number>();
  for (const p of profiles) {
    if (p.role === 'trainee' && p.trainerId && p.status === 'active') {
      used.set(p.trainerId, (used.get(p.trainerId) ?? 0) + 1);
    }
  }
  return used;
}

export function traineesOf(profiles: readonly AdminProfile[], trainerUid: string): AdminProfile[] {
  return profiles.filter(p => p.role === 'trainee' && p.trainerId === trainerUid);
}

/** Bulk expiry applies to approved, non-admin profiles only. */
export function canBulkExpire(p: AdminProfile): boolean {
  return p.status !== 'pending' && p.role !== 'admin';
}

// ─── Filtering and sorting ──────────────────────────────────────────────────

export interface Filters {
  /** pending: awaiting approval; trial: self-signups on their free trial (ended or not). */
  tab: 'pending' | 'trial' | 'all';
  role: Role | 'any';
  status: ProfileStatus | 'any';
  expiringSoon: boolean;
  search: string;
}

export const DEFAULT_FILTERS: Filters = { tab: 'pending', role: 'any', status: 'any', expiringSoon: false, search: '' };

export function applyFilters(profiles: readonly AdminProfile[], f: Filters, now: number): AdminProfile[] {
  const q = f.search.trim().toLowerCase();
  return profiles.filter(p => {
    if (f.tab === 'pending' && p.status !== 'pending') return false;
    if (f.tab === 'trial' && p.trial !== true) return false;
    if (f.role !== 'any' && p.role !== f.role) return false;
    if (f.tab === 'all' && f.status !== 'any' && p.status !== f.status) return false;
    if (f.expiringSoon && !isExpiringSoon(p, now)) return false;
    if (q) {
      const hay = `${p.displayName ?? ''} ${p.email ?? ''} ${p.uid} ${p.trainerName ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** Pending: oldest request first. Everyone else: soonest expiry first, no expiry last. */
export function sortProfiles(profiles: readonly AdminProfile[], tab: Filters['tab']): AdminProfile[] {
  const list = [...profiles];
  if (tab === 'pending') return list.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  return list.sort((a, b) => {
    const ea = a.expiresAt ?? Number.POSITIVE_INFINITY;
    const eb = b.expiresAt ?? Number.POSITIVE_INFINITY;
    if (ea !== eb) return ea - eb;
    return (a.email ?? '').localeCompare(b.email ?? '');
  });
}

// ─── Payloads ───────────────────────────────────────────────────────────────

export interface ApproveForm {
  role: 'personal' | 'trainer';
  /** Last day of access, 'YYYY-MM-DD'. */
  until: string;
  /** Personal: the user's modules. Trainer: the plan modules (own modules follow the plan). */
  modules: Modules;
  seatLimit: number;
}

export type ApprovePayload =
  | { uid: string; role: 'personal'; expiresAt: number; modules: Modules }
  | { uid: string; role: 'trainer'; expiresAt: number; planModules: Modules; seatLimit: number };

/** Returns the payload, or an error message for the form. */
export function buildApprove(uid: string, f: ApproveForm, now: number): ApprovePayload | string {
  const expiresAt = expiryFromDateInput(f.until);
  if (expiresAt === null) return 'Pick the last day of access.';
  if (expiresAt <= now) return 'The last day of access is in the past.';
  if (!f.modules.workout && !f.modules.nutrition) return 'Turn on at least one module.';
  if (f.role === 'trainer') {
    if (!Number.isInteger(f.seatLimit) || f.seatLimit < 0 || f.seatLimit > 10000) {
      return 'Seat limit must be a whole number from 0 to 10000.';
    }
    return { uid, role: 'trainer', expiresAt, planModules: f.modules, seatLimit: f.seatLimit };
  }
  return { uid, role: 'personal', expiresAt, modules: f.modules };
}

export interface EditForm {
  until: string;
  modules: Modules;
  status: ProfileStatus;
  planModules: Modules;
  seatLimit: number;
}

export function editFormFor(p: AdminProfile): EditForm {
  return {
    until: p.expiresAt !== null ? dateInputFromExpiry(p.expiresAt) : '',
    modules: { ...p.modules },
    status: p.status,
    planModules: { ...(p.planModules ?? { workout: false, nutrition: false }) },
    seatLimit: p.seatLimit ?? 0,
  };
}

export interface UpdatePayload {
  uid: string;
  expiresAt?: number;
  modules?: Modules;
  status?: ProfileStatus;
  planModules?: Modules;
  seatLimit?: number;
}

function sameModules(a: Modules | undefined, b: Modules): boolean {
  return !!a && a.workout === b.workout && a.nutrition === b.nutrition;
}

/**
 * Only the fields that changed. Returns null when nothing changed, or an error
 * message for the form.
 */
export function buildUpdate(p: AdminProfile, f: EditForm): UpdatePayload | null | string {
  const out: UpdatePayload = { uid: p.uid };
  if (p.role !== 'admin') {
    const expiresAt = expiryFromDateInput(f.until);
    if (expiresAt === null) return 'Pick the last day of access.';
    // Compare days, not instants: a free trial ends at its signup time of day, and
    // re-sending it as midnight would end the trial (adminUpdate clears `trial`).
    if (p.expiresAt === null || f.until !== dateInputFromExpiry(p.expiresAt)) out.expiresAt = expiresAt;
  }
  if (!sameModules(p.modules, f.modules)) out.modules = { ...f.modules };
  if (f.status !== p.status) out.status = f.status;
  if (p.role === 'trainer') {
    if (!sameModules(p.planModules, f.planModules)) out.planModules = { ...f.planModules };
    if (!Number.isInteger(f.seatLimit) || f.seatLimit < 0 || f.seatLimit > 10000) {
      return 'Seat limit must be a whole number from 0 to 10000.';
    }
    if (f.seatLimit !== (p.seatLimit ?? 0)) out.seatLimit = f.seatLimit;
  }
  return Object.keys(out).length === 1 ? null : out;
}

// ─── Role changes (adminChangeRole, ADR 0004) ───────────────────────────────

export type ChangeRolePayload =
  | { uid: string; role: 'trainer'; expiresAt: number; planModules: Modules; seatLimit: number }
  | { uid: string; role: 'personal' };

/** Who the admin can move between personal user and trainer: not pending (use Approve), not an admin. */
export function roleChangeFor(p: AdminProfile): 'to-trainer' | 'to-personal' | null {
  if (p.status === 'pending') return null;
  if (p.role === 'trainer') return 'to-personal';
  if (p.role === 'personal' || p.role === 'trainee') return 'to-trainer';
  return null;
}

export interface MakeTrainerForm {
  until: string;
  planModules: Modules;
  seatLimit: number;
}

/** Starts from the user's paid end date when there is one ahead; a trial or ended access starts at a month. */
export function makeTrainerFormFor(p: AdminProfile, now: number): MakeTrainerForm {
  const keep = !p.trial && p.expiresAt !== null && p.expiresAt > now;
  return {
    until: keep ? dateInputFromExpiry(p.expiresAt!) : addMonthsInput(null, 1, now),
    planModules: { workout: true, nutrition: true },
    seatLimit: 10,
  };
}

/** Same checks as approving a trainer. Returns the payload, or an error message for the form. */
export function buildMakeTrainer(uid: string, f: MakeTrainerForm, now: number): ChangeRolePayload | string {
  const r = buildApprove(uid, { role: 'trainer', until: f.until, modules: f.planModules, seatLimit: f.seatLimit }, now);
  if (typeof r === 'string') return r;
  return r.role === 'trainer' ? r : 'Something went wrong. Try again.';
}
