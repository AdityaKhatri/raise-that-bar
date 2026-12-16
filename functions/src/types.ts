import type { Timestamp } from 'firebase-admin/firestore';

// Mirrors docs/spec/subscriptions.md §2. Keep in step with src/access/types.ts.

export type Role = 'admin' | 'trainer' | 'trainee' | 'personal';
export type OrgRole = 'manager' | 'coach';
export type OrgStatus = 'active' | 'disabled' | 'closed';
export type ProfileStatus = 'pending' | 'active' | 'disabled';
export type Modules = { workout: boolean; nutrition: boolean };
/** Nutrients a user sees (docs/spec/nutrition.md §1). Mirrors src/lib/nutrients.ts. */
export type NutrientSet = { protein: boolean; carbs: boolean; fiber: boolean; fat: boolean };

export type Profile = {
  email: string;
  displayName: string;
  role: Role;
  status: ProfileStatus;
  expiresAt: Timestamp | null;
  modules: Modules;
  /** Trainer (coach) and trainee (client): their organization (ADR 0005). */
  orgId?: string;
  /** Trainer only. */
  orgRole?: OrgRole;
  /** Trainee only: the coach who looks after them; grants nothing. */
  leadCoachId?: string;
  leadCoachName?: string;
  targetsSetBy?: 'self' | 'trainer';
  /** Nutrients shown: a personal user's set by the admin, a client's by a coach; absent = the org's, else the default. */
  nutrients?: NutrientSet;
  /** Self-signup on its free trial: no grace after expiresAt. Cleared once access is granted another way. */
  trial?: boolean;
  /** Before ADR 0005 only; adminMigrateOrgs moves and deletes them. */
  trainerId?: string;
  trainerName?: string;
  trainerStatus?: 'active' | 'disabled';
  trainerExpiresAt?: Timestamp;
  trainerPlanModules?: Modules;
  planModules?: Modules;
  seatLimit?: number;
  source: 'invite' | 'self-signup' | 'legacy-claim';
  createdAt: Timestamp;
  approvedAt?: Timestamp;
  approvedBy?: string;
  migratedAt?: Timestamp;
};

/** Profile as returned from callables: Timestamps become epoch ms. */
export type ProfileJson = {
  [K in keyof Profile]: Profile[K] extends Timestamp ? number
    : Profile[K] extends Timestamp | null ? number | null
    : Profile[K] extends Timestamp | undefined ? number | undefined
    : Profile[K];
};

export type InviteRole = 'trainer' | 'trainee' | 'personal';
export type InviteStatus = 'open' | 'accepted' | 'declined' | 'revoked';

/** invites/{inviteId}: server-only (spec §2). The token itself is never stored. */
export type Invite = {
  tokenHash: string;                  // sha256(token), hex
  status: InviteStatus;
  role: InviteRole;
  invitedBy: string;                  // admin or coach uid
  invitedByName?: string;             // display only
  orgId?: string;                     // trainer (coach) and trainee (client) invites
  orgRole?: OrgRole;                  // trainer invites
  modules: Modules;
  /** Before ADR 0005 only. */
  trainerId?: string;
  planModules?: Modules;
  seatLimit?: number;
  accessExpiresAt: Timestamp;         // subscription expiry granted on accept
  linkExpiresAt: Timestamp;           // when the link stops working
  emailHint?: string;
  acceptedBy?: string;
  acceptedEmail?: string;
  acceptedAt?: Timestamp;
  declinedAt?: Timestamp;
  revokedAt?: Timestamp;
  createdAt: Timestamp;
};

/** orgs/{orgId}: server-only (spec §2b, ADR 0005). */
export type Org = {
  name: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  logo: string | null;
  status: OrgStatus;
  expiresAt: Timestamp;
  planModules: Modules;
  seatLimit: number;
  coachLimit: number;
  /** Default nutrients shown to the org's clients and coaches. */
  nutrients?: NutrientSet;
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
};
