import type { Timestamp } from 'firebase-admin/firestore';

// Mirrors docs/spec/subscriptions.md §2. Keep in step with src/access/types.ts.

export type Role = 'admin' | 'trainer' | 'trainee' | 'personal';
export type ProfileStatus = 'pending' | 'active' | 'disabled';
export type Modules = { workout: boolean; nutrition: boolean };

export type Profile = {
  email: string;
  displayName: string;
  role: Role;
  status: ProfileStatus;
  expiresAt: Timestamp | null;
  modules: Modules;
  trainerId?: string;
  trainerName?: string;
  trainerStatus?: 'active' | 'disabled';
  trainerExpiresAt?: Timestamp;
  trainerPlanModules?: Modules;
  targetsSetBy?: 'self' | 'trainer';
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
