import type { AccessProfile, AccessState, Modules, Role, TrainerInfo } from './types';

/** Personal users keep write access for 7 days after `expiresAt` (ADR 0001). */
export const PERSONAL_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

const NO_MODULES: Modules = { workout: false, nutrition: false };

export interface Access {
  /** pending | active | grace | read-only | disabled. (signed-out and legacy are decided before a profile exists.) */
  state: AccessState;
  role: Role | null;
  /** Modules the user can see, after trainer plan layering. */
  modules: Modules;
  /** The user's own subscription expiry, epoch ms. */
  expiresAt: number | null;
  canWrite: boolean;
  /** When write access ends, epoch ms. null = never (admin) or no access. */
  writableUntil: number | null;
}

/**
 * Pure mirror of `canWrite` and `moduleOn` in firestore.rules (spec §4–5).
 *
 * `trainer` is the trainee's trainer. Trainees cannot read their trainer's
 * profile, so when it is null the copies on the trainee's own profile
 * (`trainerStatus`, `trainerExpiresAt`, `trainerPlanModules`) are used.
 *
 * Expiry is exclusive, as in the rules: access ends at `expiresAt`, not after it.
 */
export function computeAccess(
  profile: AccessProfile | null,
  trainer: TrainerInfo | null,
  now: number,
): Access {
  if (!profile) return closed('pending', null, null);
  if (profile.status === 'disabled') return closed('disabled', profile.role, profile.expiresAt);
  if (profile.status !== 'active') return closed('pending', profile.role, profile.expiresAt);

  const own = profile.expiresAt;

  switch (profile.role) {
    case 'admin':
      return open('active', profile, profile.modules, null);

    case 'personal': {
      if (own === null) return readOnly(profile, profile.modules);
      if (now < own) return open('active', profile, profile.modules, own + PERSONAL_GRACE_MS);
      if (now < own + PERSONAL_GRACE_MS) return open('grace', profile, profile.modules, own + PERSONAL_GRACE_MS);
      return readOnly(profile, profile.modules);
    }

    case 'trainer': {
      if (own !== null && now < own) return open('active', profile, profile.modules, own);
      return readOnly(profile, profile.modules);
    }

    case 'trainee': {
      const t: TrainerInfo | null = trainer ?? (profile.trainerStatus
        ? {
            status: profile.trainerStatus,
            expiresAt: profile.trainerExpiresAt ?? null,
            planModules: profile.trainerPlanModules,
          }
        : null);
      const plan = t?.planModules ?? NO_MODULES;
      const modules: Modules = {
        workout: profile.modules.workout && plan.workout,
        nutrition: profile.modules.nutrition && plan.nutrition,
      };
      const trainerOk = !!t && t.status === 'active' && t.expiresAt !== null && now < t.expiresAt;
      if (own !== null && now < own && trainerOk) {
        return open('active', profile, modules, Math.min(own, t!.expiresAt!));
      }
      return readOnly(profile, modules);
    }
  }
}

function open(state: 'active' | 'grace', p: AccessProfile, modules: Modules, writableUntil: number | null): Access {
  return { state, role: p.role, modules, expiresAt: p.expiresAt, canWrite: true, writableUntil };
}

function readOnly(p: AccessProfile, modules: Modules): Access {
  return { state: 'read-only', role: p.role, modules, expiresAt: p.expiresAt, canWrite: false, writableUntil: null };
}

function closed(state: 'pending' | 'disabled', role: Role | null, expiresAt: number | null): Access {
  return { state, role, modules: NO_MODULES, expiresAt, canWrite: false, writableUntil: null };
}
