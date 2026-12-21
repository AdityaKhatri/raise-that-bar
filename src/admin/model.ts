// Pure helpers for the admin view: dates, filters, seats and the payloads sent
// to adminApprove / adminUpdate. No Firebase imports, so they are unit-tested.

import { computeAccess } from '../access/computeAccess';
import type { AccessProfile, AccessState, Modules, OrgDoc, OrgRole, ProfileStatus, Role } from '../access/types';
import { sameNutrients, visibleNutrients } from '../lib/nutrients';
import type { NutrientSet } from '../lib/nutrients';

export interface AdminProfile extends AccessProfile {
  uid: string;
}

/** Every organization by id (ADR 0005). */
export type OrgsById = ReadonlyMap<string, OrgDoc>;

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

/** A coach's or client's access depends on their organization (ADR 0005). */
export function accessState(p: AdminProfile, orgs: OrgsById, now: number): AccessState {
  return computeAccess(p, p.orgId ? orgs.get(p.orgId) ?? null : null, now).state;
}

/** When access ends: a coach's is their org's, a client's the earlier of theirs and the org's. */
export function endOf(p: AdminProfile, orgs: OrgsById): number | null {
  const org = p.orgId ? orgs.get(p.orgId) : undefined;
  if (p.role === 'trainer') return org?.expiresAt ?? null;
  if (p.role === 'trainee' && org && p.expiresAt !== null) return Math.min(p.expiresAt, org.expiresAt);
  return p.expiresAt;
}

export function isExpiringSoon(p: AdminProfile, now: number, orgs: OrgsById = new Map()): boolean {
  const end = endOf(p, orgs);
  if (p.status !== 'active' || end === null) return false;
  return end > now && end - now <= EXPIRING_SOON_DAYS * DAY_MS;
}

export interface OrgMembers {
  coaches: AdminProfile[];
  clients: AdminProfile[];
}

/** Coaches and clients of each org, by org id. */
export function orgMembers(profiles: readonly AdminProfile[]): Map<string, OrgMembers> {
  const out = new Map<string, OrgMembers>();
  for (const p of profiles) {
    if (!p.orgId || (p.role !== 'trainer' && p.role !== 'trainee')) continue;
    const m = out.get(p.orgId) ?? { coaches: [], clients: [] };
    (p.role === 'trainer' ? m.coaches : m.clients).push(p);
    out.set(p.orgId, m);
  }
  return out;
}

/** Trainers not yet in an organization: adminMigrateOrgs moves them (ADR 0005). */
export function unmigratedTrainers(profiles: readonly AdminProfile[]): number {
  return profiles.filter(p => p.role === 'trainer' && !p.orgId).length;
}

/** Bulk expiry applies to approved personal users and clients (a coach's end date is their team's). */
export function canBulkExpire(p: AdminProfile): boolean {
  return p.status !== 'pending' && (p.role === 'personal' || p.role === 'trainee');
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

export function applyFilters(profiles: readonly AdminProfile[], f: Filters, now: number, orgs: OrgsById = new Map()): AdminProfile[] {
  const q = f.search.trim().toLowerCase();
  return profiles.filter(p => {
    if (f.tab === 'pending' && p.status !== 'pending') return false;
    if (f.tab === 'trial' && p.trial !== true) return false;
    if (f.role !== 'any' && p.role !== f.role) return false;
    if (f.tab === 'all' && f.status !== 'any' && p.status !== f.status) return false;
    if (f.expiringSoon && !isExpiringSoon(p, now, orgs)) return false;
    if (q) {
      const team = p.orgId ? orgs.get(p.orgId)?.name ?? '' : '';
      const hay = `${p.displayName ?? ''} ${p.email ?? ''} ${p.uid} ${team} ${p.leadCoachName ?? ''}`.toLowerCase();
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

/** Where a new coach goes (ADR 0005): an existing org, or a new one they manage. */
export type OrgChoiceForm =
  | { mode: 'existing'; orgId: string; orgRole: OrgRole }
  | { mode: 'new'; name: string; until: string; planModules: Modules; seatLimit: number; coachLimit: number };

export interface NewOrgPayload {
  name: string;
  expiresAt: number;
  planModules: Modules;
  seatLimit: number;
  coachLimit: number;
}

export type OrgChoicePayload =
  | { orgId: string; orgRole: OrgRole }
  | { newOrg: NewOrgPayload };

export function seatLimitError(n: number): string | null {
  return Number.isInteger(n) && n >= 0 && n <= 10000 ? null : 'Client seats must be a whole number from 0 to 10000.';
}

export function coachLimitError(n: number): string | null {
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? null : 'Coach seats must be a whole number from 1 to 1000.';
}

/** The fields of a new org, checked. Returns them, or an error message for the form. */
export function buildNewOrg(f: { name: string; until: string; planModules: Modules; seatLimit: number; coachLimit: number }, now: number): NewOrgPayload | string {
  const name = f.name.trim();
  if (!name) return 'Name the organization.';
  if (name.length > 80) return 'The team name can be at most 80 characters.';
  const expiresAt = expiryFromDateInput(f.until);
  if (expiresAt === null) return 'Pick the last day of access.';
  if (expiresAt <= now) return 'The last day of access is in the past.';
  if (!f.planModules.workout && !f.planModules.nutrition) return 'Turn on at least one module.';
  const seats = seatLimitError(f.seatLimit) ?? coachLimitError(f.coachLimit);
  if (seats) return seats;
  return { name, expiresAt, planModules: { ...f.planModules }, seatLimit: f.seatLimit, coachLimit: f.coachLimit };
}

export function buildOrgChoice(f: OrgChoiceForm, now: number): OrgChoicePayload | string {
  if (f.mode === 'existing') {
    if (!f.orgId) return 'Pick a team.';
    return { orgId: f.orgId, orgRole: f.orgRole };
  }
  const org = buildNewOrg(f, now);
  return typeof org === 'string' ? org : { newOrg: org };
}

/** A new team named after the person, for a month, both modules, 10 client seats, 1 coach seat. */
export function newOrgForm(p: Pick<AdminProfile, 'displayName' | 'email'> | null, now: number): OrgChoiceForm {
  const who = p?.displayName || p?.email?.split('@')[0] || '';
  return {
    mode: 'new',
    name: who ? `${who}'s team` : '',
    until: addMonthsInput(null, 1, now),
    planModules: { workout: true, nutrition: true },
    seatLimit: 10,
    coachLimit: 1,
  };
}

export interface ApproveForm {
  role: 'personal' | 'trainer';
  /** Personal: last day of access, 'YYYY-MM-DD', and modules. */
  until: string;
  modules: Modules;
  /** Trainer: the org they join or start. */
  org: OrgChoiceForm;
}

export type ApprovePayload =
  | { uid: string; role: 'personal'; expiresAt: number; modules: Modules }
  | ({ uid: string; role: 'trainer' } & OrgChoicePayload);

/** Returns the payload, or an error message for the form. */
export function buildApprove(uid: string, f: ApproveForm, now: number): ApprovePayload | string {
  if (f.role === 'trainer') {
    const choice = buildOrgChoice(f.org, now);
    return typeof choice === 'string' ? choice : { uid, role: 'trainer', ...choice };
  }
  const expiresAt = expiryFromDateInput(f.until);
  if (expiresAt === null) return 'Pick the last day of access.';
  if (expiresAt <= now) return 'The last day of access is in the past.';
  if (!f.modules.workout && !f.modules.nutrition) return 'Turn on at least one module.';
  return { uid, role: 'personal', expiresAt, modules: f.modules };
}

export interface EditForm {
  until: string;
  modules: Modules;
  status: ProfileStatus;
  /** What the user sees next to calories; set here for personal users only (docs/spec/nutrition.md §1). */
  nutrients: NutrientSet;
}

export function editFormFor(p: AdminProfile): EditForm {
  return {
    until: p.expiresAt !== null ? dateInputFromExpiry(p.expiresAt) : '',
    modules: { ...p.modules },
    status: p.status,
    nutrients: visibleNutrients(p, null),
  };
}

/** Whether the admin sets the nutrients this profile sees (a client's are their coaches'). */
export function setsNutrients(p: Pick<AdminProfile, 'role'>): boolean {
  return p.role === 'personal';
}

export interface UpdatePayload {
  uid: string;
  expiresAt?: number;
  modules?: Modules;
  status?: ProfileStatus;
  nutrients?: NutrientSet;
}

function sameModules(a: Modules | undefined, b: Modules): boolean {
  return !!a && a.workout === b.workout && a.nutrition === b.nutrition;
}

/** Whether the admin sets this profile's own end date (a coach's is their org's; admins have none). */
export function hasOwnEnd(p: Pick<AdminProfile, 'role'>): boolean {
  return p.role === 'personal' || p.role === 'trainee';
}

/**
 * Only the fields that changed. Returns null when nothing changed, or an error
 * message for the form.
 */
export function buildUpdate(p: AdminProfile, f: EditForm): UpdatePayload | null | string {
  const out: UpdatePayload = { uid: p.uid };
  if (hasOwnEnd(p)) {
    const expiresAt = expiryFromDateInput(f.until);
    if (expiresAt === null) return 'Pick the last day of access.';
    // Compare days, not instants: a free trial ends at its signup time of day, and
    // re-sending it as midnight would end the trial (adminUpdate clears `trial`).
    if (p.expiresAt === null || f.until !== dateInputFromExpiry(p.expiresAt)) out.expiresAt = expiresAt;
  }
  if (!sameModules(p.modules, f.modules)) out.modules = { ...f.modules };
  if (f.status !== p.status) out.status = f.status;
  if (setsNutrients(p) && !sameNutrients(visibleNutrients(p, null), f.nutrients)) out.nutrients = { ...f.nutrients };
  return Object.keys(out).length === 1 ? null : out;
}

// ─── Role changes (adminChangeRole, ADR 0004 and 0005) ──────────────────────

export type ChangeRolePayload =
  | ({ uid: string; role: 'trainer' } & OrgChoicePayload)
  | { uid: string; role: 'personal' };

/** Who the admin can move between personal user and coach: not pending (use Approve), not an admin. */
export function roleChangeFor(p: AdminProfile): 'to-trainer' | 'to-personal' | null {
  if (p.status === 'pending') return null;
  if (p.role === 'trainer') return 'to-personal';
  if (p.role === 'personal' || p.role === 'trainee') return 'to-trainer';
  return null;
}

/**
 * A client of a team joins that team as a coach by default; anyone else gets
 * a new team of their own. The new team keeps a paid end date ahead.
 */
export function makeTrainerFormFor(p: AdminProfile, now: number): OrgChoiceForm {
  if (p.role === 'trainee' && p.orgId) return { mode: 'existing', orgId: p.orgId, orgRole: 'coach' };
  const f = newOrgForm(p, now);
  const keep = !p.trial && p.expiresAt !== null && p.expiresAt > now;
  return f.mode === 'new' && keep ? { ...f, until: dateInputFromExpiry(p.expiresAt!) } : f;
}

/** Same checks as approving a coach. Returns the payload, or an error message for the form. */
export function buildMakeTrainer(uid: string, f: OrgChoiceForm, now: number): ChangeRolePayload | string {
  const choice = buildOrgChoice(f, now);
  return typeof choice === 'string' ? choice : { uid, role: 'trainer', ...choice };
}

/** What making a coach personal does to their org: it closes when they are its last coach. */
export function personalOutcome(p: AdminProfile, members: OrgMembers | undefined): 'closes' | 'leaves' | 'only-manager' {
  const others = (members?.coaches ?? []).filter(c => c.uid !== p.uid);
  if (others.length === 0) return 'closes';
  if (p.orgRole === 'manager' && !others.some(c => c.orgRole === 'manager')) return 'only-manager';
  return 'leaves';
}

/** A role as the admin view names it: "Manager" or "Coach" for a coach (by org role), "Client", "Personal", "Admin". */
export function roleLabel(role: Role, orgRole?: OrgRole | null): string {
  if (role === 'trainer') return orgRole === 'manager' ? 'Manager' : 'Coach';
  if (role === 'trainee') return 'Client';
  return role === 'admin' ? 'Admin' : 'Personal';
}
