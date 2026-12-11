import { describe, expect, it } from 'vitest';
import { computeAccess, GRACE_MS } from './computeAccess';
import type { AccessProfile, Modules, TrainerInfo } from './types';

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const BOTH: Modules = { workout: true, nutrition: true };
const NONE: Modules = { workout: false, nutrition: false };

function profile(p: Partial<AccessProfile>): AccessProfile {
  return {
    email: 'a@example.com',
    displayName: 'A',
    role: 'personal',
    status: 'active',
    expiresAt: NOW + 30 * DAY,
    modules: BOTH,
    source: 'self-signup',
    createdAt: NOW - 100 * DAY,
    ...p,
  };
}

function trainee(p: Partial<AccessProfile> = {}): AccessProfile {
  return profile({
    role: 'trainee',
    trainerId: 'trainer1',
    trainerStatus: 'active',
    trainerExpiresAt: NOW + 60 * DAY,
    trainerPlanModules: BOTH,
    ...p,
  });
}

describe('computeAccess: status', () => {
  it('no profile yet is pending', () => {
    expect(computeAccess(null, null, NOW)).toMatchObject({ state: 'pending', role: null, canWrite: false, modules: NONE });
  });

  it('pending profile is pending with no modules, whatever the role', () => {
    for (const role of ['personal', 'trainer', 'trainee', 'admin'] as const) {
      expect(computeAccess(profile({ role, status: 'pending' }), null, NOW))
        .toMatchObject({ state: 'pending', role, canWrite: false, modules: NONE });
    }
  });

  it('disabled profile is disabled, even with a future expiry', () => {
    for (const role of ['personal', 'trainer', 'trainee', 'admin'] as const) {
      expect(computeAccess(profile({ role, status: 'disabled' }), null, NOW))
        .toMatchObject({ state: 'disabled', canWrite: false, modules: NONE });
    }
  });
});

describe('computeAccess: admin', () => {
  it('active admin can always write, with no expiry', () => {
    const a = computeAccess(profile({ role: 'admin', expiresAt: null }), null, NOW);
    expect(a).toMatchObject({ state: 'active', canWrite: true, writableUntil: null });
  });

  it('active admin ignores a past expiresAt', () => {
    expect(computeAccess(profile({ role: 'admin', expiresAt: NOW - DAY }), null, NOW).state).toBe('active');
  });
});

describe('computeAccess: personal and the 7-day grace', () => {
  const exp = NOW;

  it('active before expiry', () => {
    const a = computeAccess(profile({ expiresAt: exp }), null, exp - 1);
    expect(a).toMatchObject({ state: 'active', canWrite: true, writableUntil: exp + GRACE_MS });
  });

  it('grace exactly at expiry (expiry is exclusive)', () => {
    expect(computeAccess(profile({ expiresAt: exp }), null, exp)).toMatchObject({ state: 'grace', canWrite: true });
  });

  it('grace on the last millisecond of the 7 days', () => {
    expect(computeAccess(profile({ expiresAt: exp }), null, exp + GRACE_MS - 1).state).toBe('grace');
  });

  it('read-only exactly when grace ends', () => {
    const a = computeAccess(profile({ expiresAt: exp }), null, exp + GRACE_MS);
    expect(a).toMatchObject({ state: 'read-only', canWrite: false, writableUntil: null });
  });

  it('read-only keeps modules so history stays visible', () => {
    const a = computeAccess(profile({ expiresAt: exp, modules: { workout: true, nutrition: false } }), null, exp + 30 * DAY);
    expect(a.modules).toEqual({ workout: true, nutrition: false });
  });

  it('active personal with no expiry is read-only (rules deny a null expiry)', () => {
    expect(computeAccess(profile({ expiresAt: null }), null, NOW).state).toBe('read-only');
  });

  it('modules are the profile modules, no layering', () => {
    expect(computeAccess(profile({ modules: { workout: false, nutrition: true } }), null, NOW).modules)
      .toEqual({ workout: false, nutrition: true });
  });
});

describe('computeAccess: free trial', () => {
  it('active until expiresAt, writable until then (no grace)', () => {
    expect(computeAccess(profile({ trial: true, expiresAt: NOW + 3 * DAY }), null, NOW))
      .toMatchObject({ state: 'active', canWrite: true, writableUntil: NOW + 3 * DAY });
  });

  it('read-only exactly when the trial ends', () => {
    expect(computeAccess(profile({ trial: true, expiresAt: NOW }), null, NOW)).toMatchObject({ state: 'read-only', canWrite: false });
  });

  it('once the trial flag is cleared the grace applies again', () => {
    expect(computeAccess(profile({ trial: false, expiresAt: NOW }), null, NOW).state).toBe('grace');
  });
});

describe('computeAccess: trainer', () => {
  it('active before expiry, writable until expiry', () => {
    expect(computeAccess(profile({ role: 'trainer', expiresAt: NOW + 1 }), null, NOW))
      .toMatchObject({ state: 'active', canWrite: true, writableUntil: NOW + 1 });
  });

  it('read-only exactly at expiry, no grace', () => {
    expect(computeAccess(profile({ role: 'trainer', expiresAt: NOW }), null, NOW)).toMatchObject({ state: 'read-only', canWrite: false });
  });

  it('own modules are not layered by planModules', () => {
    const p = profile({ role: 'trainer', modules: { workout: true, nutrition: true }, planModules: { workout: true, nutrition: false } });
    expect(computeAccess(p, null, NOW).modules).toEqual(BOTH);
  });
});

describe('computeAccess: trainee', () => {
  it('active when own and trainer expiry are in the future and trainer is active', () => {
    expect(computeAccess(trainee(), null, NOW)).toMatchObject({ state: 'active', canWrite: true });
  });

  it('writable until the earlier of own and trainer expiry, plus the grace', () => {
    expect(computeAccess(trainee({ expiresAt: NOW + 5 * DAY, trainerExpiresAt: NOW + 2 * DAY }), null, NOW).writableUntil)
      .toBe(NOW + 2 * DAY + GRACE_MS);
    expect(computeAccess(trainee({ expiresAt: NOW + 2 * DAY, trainerExpiresAt: NOW + 5 * DAY }), null, NOW).writableUntil)
      .toBe(NOW + 2 * DAY + GRACE_MS);
  });

  it('7-day grace from own expiry (exclusive), then read-only', () => {
    expect(computeAccess(trainee({ expiresAt: NOW }), null, NOW)).toMatchObject({ state: 'grace', canWrite: true, writableUntil: NOW + GRACE_MS });
    expect(computeAccess(trainee({ expiresAt: NOW - GRACE_MS + 1 }), null, NOW).state).toBe('grace');
    expect(computeAccess(trainee({ expiresAt: NOW - GRACE_MS }), null, NOW)).toMatchObject({ state: 'read-only', canWrite: false });
  });

  it('7-day grace from the trainer\'s expiry too, when it comes first', () => {
    expect(computeAccess(trainee({ expiresAt: NOW + 30 * DAY, trainerExpiresAt: NOW }), null, NOW).state).toBe('grace');
    expect(computeAccess(trainee({ expiresAt: NOW + 30 * DAY, trainerExpiresAt: NOW - GRACE_MS }), null, NOW).state).toBe('read-only');
  });

  it('read-only when the trainer is disabled', () => {
    expect(computeAccess(trainee({ trainerStatus: 'disabled' }), null, NOW).state).toBe('read-only');
  });

  it('read-only when trainer info is missing', () => {
    expect(computeAccess(trainee({ trainerStatus: undefined, trainerExpiresAt: undefined }), null, NOW).state).toBe('read-only');
  });

  it('a passed trainer profile wins over the copied fields', () => {
    const fresh: TrainerInfo = { status: 'disabled', expiresAt: NOW + 60 * DAY, planModules: BOTH };
    expect(computeAccess(trainee(), fresh, NOW).state).toBe('read-only');
    const renewed: TrainerInfo = { status: 'active', expiresAt: NOW + 60 * DAY, planModules: BOTH };
    expect(computeAccess(trainee({ trainerExpiresAt: NOW - DAY }), renewed, NOW).state).toBe('active');
  });

  it('trainer profile that is pending does not count as active', () => {
    const t: TrainerInfo = { status: 'pending', expiresAt: NOW + DAY, planModules: BOTH };
    expect(computeAccess(trainee(), t, NOW).state).toBe('read-only');
  });
});

describe('computeAccess: module layering', () => {
  it('trainee module is on only when trainee and trainer plan both have it', () => {
    const cases: [Modules, Modules, Modules][] = [
      [BOTH, BOTH, BOTH],
      [BOTH, { workout: true, nutrition: false }, { workout: true, nutrition: false }],
      [{ workout: false, nutrition: true }, BOTH, { workout: false, nutrition: true }],
      [{ workout: true, nutrition: false }, { workout: false, nutrition: true }, NONE],
      [NONE, BOTH, NONE],
    ];
    for (const [own, plan, expected] of cases) {
      expect(computeAccess(trainee({ modules: own, trainerPlanModules: plan }), null, NOW).modules).toEqual(expected);
    }
  });

  it('layering still applies when read-only', () => {
    const a = computeAccess(trainee({ expiresAt: NOW - 8 * DAY, trainerPlanModules: { workout: true, nutrition: false } }), null, NOW);
    expect(a).toMatchObject({ state: 'read-only', modules: { workout: true, nutrition: false } });
  });

  it('missing trainer plan turns every trainee module off', () => {
    expect(computeAccess(trainee({ trainerPlanModules: undefined }), null, NOW).modules).toEqual(NONE);
  });

  it('pending and disabled users see no modules', () => {
    expect(computeAccess(trainee({ status: 'pending' }), null, NOW).modules).toEqual(NONE);
    expect(computeAccess(trainee({ status: 'disabled' }), null, NOW).modules).toEqual(NONE);
  });
});
