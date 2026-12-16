import { describe, expect, it } from 'vitest';
import { computeAccess, GRACE_MS } from './computeAccess';
import type { AccessProfile, Modules, OrgInfo } from './types';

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
  return profile({ role: 'trainee', orgId: 'org1', ...p });
}

function coach(p: Partial<AccessProfile> = {}): AccessProfile {
  return profile({ role: 'trainer', orgId: 'org1', orgRole: 'coach', expiresAt: null, ...p });
}

function org(o: Partial<OrgInfo> = {}): OrgInfo {
  return { status: 'active', expiresAt: NOW + 60 * DAY, planModules: BOTH, ...o };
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

describe('computeAccess: coach (ADR 0005)', () => {
  it('active while the org is active and before its end date; writable until then', () => {
    expect(computeAccess(coach(), org({ expiresAt: NOW + 1 }), NOW))
      .toMatchObject({ state: 'active', canWrite: true, writableUntil: NOW + 1, expiresAt: NOW + 1 });
  });

  it('read-only exactly at the org\'s end date, no grace', () => {
    expect(computeAccess(coach(), org({ expiresAt: NOW }), NOW)).toMatchObject({ state: 'read-only', canWrite: false });
  });

  it('read-only when the org is disabled or closed, or not loaded', () => {
    expect(computeAccess(coach(), org({ status: 'disabled' }), NOW).state).toBe('read-only');
    expect(computeAccess(coach(), org({ status: 'closed' }), NOW).state).toBe('read-only');
    expect(computeAccess(coach(), null, NOW).state).toBe('read-only');
  });

  it('read-only without an org (a trainer from before organizations)', () => {
    expect(computeAccess(coach({ orgId: undefined }), org(), NOW).state).toBe('read-only');
  });

  it('own modules are not layered by the org plan', () => {
    expect(computeAccess(coach({ modules: BOTH }), org({ planModules: { workout: true, nutrition: false } }), NOW).modules).toEqual(BOTH);
  });
});

describe('computeAccess: client', () => {
  it('active when own and org end dates are in the future and the org is active', () => {
    expect(computeAccess(trainee(), org(), NOW)).toMatchObject({ state: 'active', canWrite: true });
  });

  it('writable until the earlier of own and org end date, plus the grace', () => {
    expect(computeAccess(trainee({ expiresAt: NOW + 5 * DAY }), org({ expiresAt: NOW + 2 * DAY }), NOW).writableUntil)
      .toBe(NOW + 2 * DAY + GRACE_MS);
    expect(computeAccess(trainee({ expiresAt: NOW + 2 * DAY }), org({ expiresAt: NOW + 5 * DAY }), NOW).writableUntil)
      .toBe(NOW + 2 * DAY + GRACE_MS);
  });

  it('7-day grace from own end date (exclusive), then read-only', () => {
    expect(computeAccess(trainee({ expiresAt: NOW }), org(), NOW)).toMatchObject({ state: 'grace', canWrite: true, writableUntil: NOW + GRACE_MS });
    expect(computeAccess(trainee({ expiresAt: NOW - GRACE_MS + 1 }), org(), NOW).state).toBe('grace');
    expect(computeAccess(trainee({ expiresAt: NOW - GRACE_MS }), org(), NOW)).toMatchObject({ state: 'read-only', canWrite: false });
  });

  it('7-day grace from the org\'s end date too, when it comes first', () => {
    expect(computeAccess(trainee({ expiresAt: NOW + 30 * DAY }), org({ expiresAt: NOW }), NOW).state).toBe('grace');
    expect(computeAccess(trainee({ expiresAt: NOW + 30 * DAY }), org({ expiresAt: NOW - GRACE_MS }), NOW).state).toBe('read-only');
  });

  it('read-only when the org is disabled or closed', () => {
    expect(computeAccess(trainee(), org({ status: 'disabled' }), NOW).state).toBe('read-only');
    expect(computeAccess(trainee(), org({ status: 'closed' }), NOW).state).toBe('read-only');
  });

  it('read-only while the org is unknown', () => {
    expect(computeAccess(trainee(), null, NOW).state).toBe('read-only');
    expect(computeAccess(trainee({ orgId: undefined }), org(), NOW).state).toBe('read-only');
  });
});

describe('computeAccess: module layering', () => {
  it('a client module is on only when the client and the org plan both have it', () => {
    const cases: [Modules, Modules, Modules][] = [
      [BOTH, BOTH, BOTH],
      [BOTH, { workout: true, nutrition: false }, { workout: true, nutrition: false }],
      [{ workout: false, nutrition: true }, BOTH, { workout: false, nutrition: true }],
      [{ workout: true, nutrition: false }, { workout: false, nutrition: true }, NONE],
      [NONE, BOTH, NONE],
    ];
    for (const [own, plan, expected] of cases) {
      expect(computeAccess(trainee({ modules: own }), org({ planModules: plan }), NOW).modules).toEqual(expected);
    }
  });

  it('layering still applies when read-only', () => {
    const a = computeAccess(trainee({ expiresAt: NOW - 8 * DAY }), org({ planModules: { workout: true, nutrition: false } }), NOW);
    expect(a).toMatchObject({ state: 'read-only', modules: { workout: true, nutrition: false } });
  });

  it('no org turns every client module off', () => {
    expect(computeAccess(trainee(), null, NOW).modules).toEqual(NONE);
  });

  it('pending and disabled users see no modules', () => {
    expect(computeAccess(trainee({ status: 'pending' }), org(), NOW).modules).toEqual(NONE);
    expect(computeAccess(trainee({ status: 'disabled' }), org(), NOW).modules).toEqual(NONE);
  });
});
