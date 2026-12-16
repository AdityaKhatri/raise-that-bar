// Client-side mirror of the `users/{uid}` profile (docs/spec/subscriptions.md §2).
// Timestamps are converted to epoch ms when the doc is read, so everything here
// is plain data. Keep in step with functions/src/types.ts.

import type { NutrientSet } from '../lib/nutrients';

export type Role = 'admin' | 'trainer' | 'trainee' | 'personal';
export type ProfileStatus = 'pending' | 'active' | 'disabled';
export type Modules = { workout: boolean; nutrition: boolean };

export type AccessState =
  | 'signed-out'
  | 'legacy'
  | 'pending'
  | 'active'
  | 'grace'
  | 'read-only'
  | 'disabled';

export type OrgRole = 'manager' | 'coach';
export type OrgStatus = 'active' | 'disabled' | 'closed';

export interface AccessProfile {
  email: string;
  displayName: string;
  role: Role;
  status: ProfileStatus;
  /** null for admins and coaches (a coach's access is their org's). */
  expiresAt: number | null;
  modules: Modules;
  // coach (trainer) and client (trainee): their organization (ADR 0005)
  orgId?: string;
  // coach only
  orgRole?: OrgRole;
  // client only
  leadCoachId?: string;
  leadCoachName?: string;
  targetsSetBy?: 'self' | 'trainer';
  /** Nutrients shown (docs/spec/nutrition.md §1): a personal user's set by the admin, a client's by a coach. */
  nutrients?: NutrientSet;
  /** Self-signup on its free trial (no grace after expiresAt). */
  trial?: boolean;
  /** Before organizations; the admin view shows them until adminMigrateOrgs moves the trainer. */
  trainerId?: string;
  planModules?: Modules;
  seatLimit?: number;
  // bookkeeping
  source: 'invite' | 'self-signup' | 'legacy-claim';
  createdAt: number;
  approvedAt?: number;
  approvedBy?: string;
  migratedAt?: number;
}

/** The parts of an org that decide its coaches' and clients' access. */
export interface OrgInfo {
  status: OrgStatus;
  expiresAt: number;
  planModules: Modules;
}

/** `orgs/{orgId}` as plain data (spec §2b). */
export interface OrgDoc extends OrgInfo {
  id: string;
  name: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  /** data:image/... URL, or null. */
  logo: string | null;
  seatLimit: number;
  coachLimit: number;
  /** The default nutrients shown to the org's clients and coaches. */
  nutrients?: NutrientSet;
  createdAt: number;
  updatedAt: number;
}
