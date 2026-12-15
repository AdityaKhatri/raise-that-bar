import { describe, expect, it } from 'vitest';
import {
  addMonthsInput, applyFilters, buildApprove, buildUpdate, canBulkExpire, dateInputFromExpiry,
  DEFAULT_FILTERS, editFormFor, expiryFromDateInput, isExpiringSoon, relativeDays, seatsUsed,
  sortProfiles, DAY_MS, buildMakeTrainer, makeTrainerFormFor, roleChangeFor,
} from './model';
import type { AdminProfile } from './model';

// Local-time dates throughout, so the tests pass in any timezone.
const NOW = new Date(2026, 11, 10, 15, 0).getTime(); // 10 Dec 2026 15:00 local
const midnight = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();

function profile(over: Partial<AdminProfile> = {}): AdminProfile {
  return {
    uid: 'u1',
    email: 'a@example.com',
    displayName: 'A',
    role: 'personal',
    status: 'active',
    expiresAt: midnight(2027, 1, 1),
    modules: { workout: true, nutrition: true },
    source: 'self-signup',
    createdAt: midnight(2026, 11, 1),
    ...over,
  };
}

describe('expiry dates', () => {
  it('stores the picked last day as midnight starting the next day', () => {
    expect(expiryFromDateInput('2026-12-31')).toBe(midnight(2027, 1, 1));
  });

  it('round-trips back to the picked day', () => {
    expect(dateInputFromExpiry(expiryFromDateInput('2026-02-28')!)).toBe('2026-02-28');
    expect(dateInputFromExpiry(midnight(2027, 1, 1))).toBe('2026-12-31');
  });

  it('rejects malformed input', () => {
    expect(expiryFromDateInput('')).toBeNull();
    expect(expiryFromDateInput('31/12/2026')).toBeNull();
  });

  it('adds months from today when there is no future expiry', () => {
    expect(addMonthsInput(null, 1, NOW)).toBe('2027-01-10');
    expect(addMonthsInput(midnight(2026, 12, 1), 3, NOW)).toBe('2027-03-10');
  });

  it('adds months from the current expiry when renewing', () => {
    // Last day 31 Jan 2027 → +1 month clamps to 28 Feb 2027.
    expect(addMonthsInput(midnight(2027, 2, 1), 1, NOW)).toBe('2027-02-28');
    expect(addMonthsInput(midnight(2027, 1, 1), 12, NOW)).toBe('2027-12-31');
  });

  it('describes relative days', () => {
    expect(relativeDays(NOW + 12 * DAY_MS, NOW)).toBe('in 12 days');
    expect(relativeDays(NOW + DAY_MS, NOW)).toBe('in 1 day');
    expect(relativeDays(NOW + 60_000, NOW)).toBe('today');
    expect(relativeDays(NOW - 3 * DAY_MS, NOW)).toBe('3 days ago');
  });
});

describe('derived state', () => {
  it('flags active profiles expiring within 14 days', () => {
    expect(isExpiringSoon(profile({ expiresAt: NOW + 5 * DAY_MS }), NOW)).toBe(true);
    expect(isExpiringSoon(profile({ expiresAt: NOW + 20 * DAY_MS }), NOW)).toBe(false);
    expect(isExpiringSoon(profile({ expiresAt: NOW - DAY_MS }), NOW)).toBe(false);
    expect(isExpiringSoon(profile({ expiresAt: NOW + DAY_MS, status: 'disabled' }), NOW)).toBe(false);
    expect(isExpiringSoon(profile({ role: 'admin', expiresAt: null }), NOW)).toBe(false);
  });

  it('counts only active trainees as used seats', () => {
    const used = seatsUsed([
      profile({ uid: 't', role: 'trainer' }),
      profile({ uid: 'a', role: 'trainee', trainerId: 't' }),
      profile({ uid: 'b', role: 'trainee', trainerId: 't' }),
      profile({ uid: 'c', role: 'trainee', trainerId: 't', status: 'disabled' }),
      profile({ uid: 'd', role: 'trainee', trainerId: 'other' }),
    ]);
    expect(used.get('t')).toBe(2);
    expect(used.get('other')).toBe(1);
  });

  it('allows bulk expiry only for approved, non-admin profiles', () => {
    expect(canBulkExpire(profile())).toBe(true);
    expect(canBulkExpire(profile({ status: 'pending' }))).toBe(false);
    expect(canBulkExpire(profile({ role: 'admin', expiresAt: null }))).toBe(false);
  });
});

describe('filters and sorting', () => {
  const list = [
    profile({ uid: 'p1', status: 'pending', createdAt: 2, email: 'zed@x.com' }),
    profile({ uid: 'p2', status: 'pending', createdAt: 1, email: 'amy@x.com' }),
    profile({ uid: 'a1', role: 'trainer', expiresAt: NOW + 3 * DAY_MS, email: 'coach@x.com' }),
    profile({ uid: 'a2', expiresAt: NOW + 90 * DAY_MS, displayName: 'Bea Strong' }),
    profile({ uid: 'd1', status: 'disabled' }),
  ];

  it('pending tab shows pending only, oldest first', () => {
    const out = sortProfiles(applyFilters(list, DEFAULT_FILTERS, NOW), 'pending');
    expect(out.map(p => p.uid)).toEqual(['p2', 'p1']);
  });

  it('all tab filters by role, status, expiring soon and search', () => {
    const all = { ...DEFAULT_FILTERS, tab: 'all' as const };
    expect(applyFilters(list, { ...all, role: 'trainer' }, NOW).map(p => p.uid)).toEqual(['a1']);
    expect(applyFilters(list, { ...all, status: 'disabled' }, NOW).map(p => p.uid)).toEqual(['d1']);
    expect(applyFilters(list, { ...all, expiringSoon: true }, NOW).map(p => p.uid)).toEqual(['a1']);
    expect(applyFilters(list, { ...all, search: 'bea' }, NOW).map(p => p.uid)).toEqual(['a2']);
    expect(applyFilters(list, { ...all, search: 'AMY@' }, NOW).map(p => p.uid)).toEqual(['p2']);
  });

  it('trial tab shows self-signups on their free trial only', () => {
    const list = [profile({ uid: 't1', trial: true }), profile({ uid: 'p1' })];
    expect(applyFilters(list, { ...DEFAULT_FILTERS, tab: 'trial' }, NOW).map(p => p.uid)).toEqual(['t1']);
  });

  it('all tab sorts by soonest expiry, no expiry last', () => {
    const out = sortProfiles([
      profile({ uid: 'admin', role: 'admin', expiresAt: null }),
      profile({ uid: 'late', expiresAt: NOW + 50 * DAY_MS }),
      profile({ uid: 'soon', expiresAt: NOW + DAY_MS }),
    ], 'all');
    expect(out.map(p => p.uid)).toEqual(['soon', 'late', 'admin']);
  });
});

describe('buildApprove', () => {
  const form = { role: 'personal' as const, until: '2027-01-31', modules: { workout: true, nutrition: false }, seatLimit: 0 };

  it('builds a personal approval', () => {
    expect(buildApprove('u1', form, NOW)).toEqual({
      uid: 'u1', role: 'personal', expiresAt: midnight(2027, 2, 1), modules: { workout: true, nutrition: false },
    });
  });

  it('builds a trainer approval with plan modules and seats', () => {
    expect(buildApprove('u1', { ...form, role: 'trainer', seatLimit: 5 }, NOW)).toEqual({
      uid: 'u1', role: 'trainer', expiresAt: midnight(2027, 2, 1),
      planModules: { workout: true, nutrition: false }, seatLimit: 5,
    });
  });

  it('rejects a past date, no modules, or a bad seat limit', () => {
    expect(buildApprove('u1', { ...form, until: '2026-12-01' }, NOW)).toMatch(/past/);
    expect(buildApprove('u1', { ...form, until: '' }, NOW)).toMatch(/Pick/);
    expect(buildApprove('u1', { ...form, modules: { workout: false, nutrition: false } }, NOW)).toMatch(/module/);
    expect(buildApprove('u1', { ...form, role: 'trainer', seatLimit: -1 }, NOW)).toMatch(/Seat/);
    expect(buildApprove('u1', { ...form, role: 'trainer', seatLimit: 1.5 }, NOW)).toMatch(/Seat/);
  });

  it('allows today as the last day', () => {
    expect(buildApprove('u1', { ...form, until: '2026-12-10' }, NOW)).toMatchObject({ expiresAt: midnight(2026, 12, 11) });
  });
});

describe('buildUpdate', () => {
  it('returns null when nothing changed', () => {
    const p = profile();
    expect(buildUpdate(p, editFormFor(p))).toBeNull();
  });

  it('sends only changed fields', () => {
    const p = profile();
    const f = { ...editFormFor(p), until: '2027-06-30', status: 'disabled' as const };
    expect(buildUpdate(p, f)).toEqual({ uid: 'u1', expiresAt: midnight(2027, 7, 1), status: 'disabled' });
  });

  it('a free trial ending mid-day keeps its exact end unless the admin picks another day', () => {
    // Signed up at 15:20: the trial ends 14 days later at 15:20, not at midnight.
    const p = profile({ trial: true, expiresAt: new Date(2026, 11, 24, 15, 20).getTime() });
    expect(buildUpdate(p, editFormFor(p))).toBeNull();
    expect(buildUpdate(p, { ...editFormFor(p), status: 'disabled' })).toEqual({ uid: 'u1', status: 'disabled' });
    expect(buildUpdate(p, { ...editFormFor(p), until: '2027-01-31' })).toEqual({ uid: 'u1', expiresAt: midnight(2027, 2, 1) });
  });

  it('includes trainer plan and seats only for trainers', () => {
    const t = profile({ role: 'trainer', planModules: { workout: true, nutrition: true }, seatLimit: 3 });
    const f = { ...editFormFor(t), planModules: { workout: true, nutrition: false }, seatLimit: 4 };
    expect(buildUpdate(t, f)).toEqual({ uid: 'u1', planModules: { workout: true, nutrition: false }, seatLimit: 4 });

    const p = profile();
    expect(buildUpdate(p, { ...editFormFor(p), seatLimit: 9 })).toBeNull();
  });

  it('never sends an expiry for admins', () => {
    const a = profile({ role: 'admin', expiresAt: null });
    const f = { ...editFormFor(a), modules: { workout: false, nutrition: true } };
    expect(buildUpdate(a, f)).toEqual({ uid: 'u1', modules: { workout: false, nutrition: true } });
  });

  it('rejects an empty date for non-admins', () => {
    const p = profile();
    expect(buildUpdate(p, { ...editFormFor(p), until: '' })).toMatch(/Pick/);
  });
});

describe('role changes', () => {
  it('offers trainer to personal users and trainees, personal to trainers, nothing to pending users or admins', () => {
    expect(roleChangeFor(profile())).toBe('to-trainer');
    expect(roleChangeFor(profile({ role: 'trainee' }))).toBe('to-trainer');
    expect(roleChangeFor(profile({ status: 'disabled' }))).toBe('to-trainer');
    expect(roleChangeFor(profile({ role: 'trainer' }))).toBe('to-personal');
    expect(roleChangeFor(profile({ status: 'pending' }))).toBeNull();
    expect(roleChangeFor(profile({ role: 'admin', expiresAt: null }))).toBeNull();
  });

  it('keeps a paid end date ahead, starts a trial or ended access at a month', () => {
    expect(makeTrainerFormFor(profile(), NOW).until).toBe('2026-12-31');
    expect(makeTrainerFormFor(profile({ trial: true, expiresAt: midnight(2026, 12, 20) }), NOW).until).toBe('2027-01-10');
    expect(makeTrainerFormFor(profile({ expiresAt: midnight(2026, 12, 1) }), NOW).until).toBe('2027-01-10');
  });

  it('builds the trainer payload with the approve checks', () => {
    const form = { until: '2027-03-31', planModules: { workout: true, nutrition: false }, seatLimit: 4 };
    expect(buildMakeTrainer('u1', form, NOW)).toEqual({
      uid: 'u1', role: 'trainer', expiresAt: midnight(2027, 4, 1), planModules: { workout: true, nutrition: false }, seatLimit: 4,
    });
    expect(buildMakeTrainer('u1', { ...form, until: '2026-12-01' }, NOW)).toBe('The last day of access is in the past.');
    expect(buildMakeTrainer('u1', { ...form, planModules: { workout: false, nutrition: false } }, NOW)).toBe('Turn on at least one module.');
    expect(typeof buildMakeTrainer('u1', { ...form, seatLimit: -1 }, NOW)).toBe('string');
  });
});
