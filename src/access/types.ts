// Client-side mirror of the `users/{uid}` profile (docs/spec/subscriptions.md §2).
// Timestamps are converted to epoch ms when the doc is read, so everything here
// is plain data. Keep in step with functions/src/types.ts.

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

export interface AccessProfile {
  email: string;
  displayName: string;
  role: Role;
  status: ProfileStatus;
  expiresAt: number | null;
  modules: Modules;
  // trainee only
  trainerId?: string;
  trainerName?: string;
  trainerStatus?: 'active' | 'disabled';
  trainerExpiresAt?: number;
  trainerPlanModules?: Modules;
  targetsSetBy?: 'self' | 'trainer';
  /** Self-signup on its free trial (no grace after expiresAt). */
  trial?: boolean;
  // trainer only
  planModules?: Modules;
  seatLimit?: number;
  // bookkeeping
  source: 'invite' | 'self-signup' | 'legacy-claim';
  createdAt: number;
  approvedAt?: number;
  approvedBy?: string;
  migratedAt?: number;
}

/** The parts of a trainer's profile that decide a trainee's access. */
export interface TrainerInfo {
  status: ProfileStatus;
  expiresAt: number | null;
  planModules?: Modules;
}
