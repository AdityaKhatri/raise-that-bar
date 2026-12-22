import { describe, expect, it } from 'vitest';
import {
  addMonthsInput, applyFilters, buildApprove, buildUpdate, canBulkExpire, dateInputFromExpiry,
  DEFAULT_FILTERS, editFormFor, expiryFromDateInput, isExpiringSoon, relativeDays, orgMembers,
  sortProfiles, DAY_MS, buildMakeTrainer, makeTrainerFormFor, roleChangeFor, accessState, endOf,
  personalOutcome, unmigratedTrainers,
  roleLabel,
} from './model';
import type { AdminProfile, OrgChoiceForm, OrgsById } from './model';
import type { OrgDoc } from '../access/types';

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

function org(over: Partial<OrgDoc> = {}): OrgDoc {
  return {
    id: 'o1', name: "Subina's team", contactName: '', contactEmail: '', contactPhone: '', logo: null,
    status: 'active', expiresAt: midnight(2027, 3, 1), planModules: { workout: true, nutrition: true },
    seatLimit: 10, coachLimit: 3, createdAt: 0, updatedAt: 0, ...over,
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

  it('groups coaches and clients by team; trainers with no team are counted for the move', () => {
    const list = [
      profile({ uid: 't', role: 'trainer', orgId: 'o1', orgRole: 'manager', expiresAt: null }),
      profile({ uid: 'a', role: 'trainee', orgId: 'o1' }),
      profile({ uid: 'b', role: 'trainee', orgId: 'o1', status: 'disabled' }),
      profile({ uid: 'c', role: 'trainee', orgId: 'o2' }),
      profile({ uid: 'old', role: 'trainer' }),
      profile({ uid: 'p' }),
    ];
    const m = orgMembers(list);
    expect(m.get('o1')?.coaches.map(p => p.uid)).toEqual(['t']);
    expect(m.get('o1')?.clients.map(p => p.uid)).toEqual(['a', 'b']);
    expect(m.get('o2')?.clients.map(p => p.uid)).toEqual(['c']);
    expect(unmigratedTrainers(list)).toBe(1);
  });

  it("takes a coach's end and state from their team, and a client's from the earlier of theirs and the team's", () => {
    const orgs: OrgsById = new Map([['o1', org({ expiresAt: NOW + 5 * DAY_MS })]]);
    const coach = profile({ role: 'trainer', orgId: 'o1', orgRole: 'coach', expiresAt: null });
    expect(endOf(coach, orgs)).toBe(NOW + 5 * DAY_MS);
    expect(accessState(coach, orgs, NOW)).toBe('active');
    expect(accessState(coach, new Map(), NOW)).toBe('read-only');
    expect(isExpiringSoon(coach, NOW, orgs)).toBe(true);
    const client = profile({ role: 'trainee', orgId: 'o1', expiresAt: NOW + 40 * DAY_MS });
    expect(endOf(client, orgs)).toBe(NOW + 5 * DAY_MS);
  });

  it('allows bulk expiry only for approved personal users and clients', () => {
    expect(canBulkExpire(profile())).toBe(true);
    expect(canBulkExpire(profile({ role: 'trainee', orgId: 'o1' }))).toBe(true);
    expect(canBulkExpire(profile({ status: 'pending' }))).toBe(false);
    expect(canBulkExpire(profile({ role: 'admin', expiresAt: null }))).toBe(false);
    expect(canBulkExpire(profile({ role: 'trainer', orgId: 'o1', expiresAt: null }))).toBe(false);
  });
});

describe('filters and sorting', () => {
  const list = [
    profile({ uid: 'p1', status: 'pending', createdAt: 2, email: 'zed@x.com' }),
    profile({ uid: 'p2', status: 'pending', createdAt: 1, email: 'amy@x.com' }),
    profile({ uid: 'a1', role: 'trainee', orgId: 'o1', expiresAt: NOW + 3 * DAY_MS, email: 'client@x.com' }),
    profile({ uid: 'a2', expiresAt: NOW + 90 * DAY_MS, displayName: 'Bea Strong' }),
    profile({ uid: 'd1', status: 'disabled' }),
  ];

  it('pending tab shows pending only, oldest first', () => {
    const out = sortProfiles(applyFilters(list, DEFAULT_FILTERS, NOW), 'pending');
    expect(out.map(p => p.uid)).toEqual(['p2', 'p1']);
  });

  it('all tab filters by role, status, expiring soon and search', () => {
    const all = { ...DEFAULT_FILTERS, tab: 'all' as const };
    expect(applyFilters(list, { ...all, role: 'trainee' }, NOW).map(p => p.uid)).toEqual(['a1']);
    expect(applyFilters(list, { ...all, search: 'subina' }, NOW, new Map([['o1', org()]])).map(p => p.uid)).toEqual(['a1']);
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
  const newTeam: OrgChoiceForm = {
    mode: 'new', name: " Bea's team ", until: '2027-01-31', planModules: { workout: true, nutrition: false }, seatLimit: 5, coachLimit: 2,
  };
  const form = { role: 'personal' as const, until: '2027-01-31', modules: { workout: true, nutrition: false }, org: newTeam };

  it('builds a personal approval', () => {
    expect(buildApprove('u1', form, NOW)).toEqual({
      uid: 'u1', role: 'personal', expiresAt: midnight(2027, 2, 1), modules: { workout: true, nutrition: false },
    });
  });

  it('builds a coach approval into a new team', () => {
    expect(buildApprove('u1', { ...form, role: 'trainer' }, NOW)).toEqual({
      uid: 'u1', role: 'trainer',
      newOrg: { name: "Bea's team", expiresAt: midnight(2027, 2, 1), planModules: { workout: true, nutrition: false }, seatLimit: 5, coachLimit: 2 },
    });
  });

  it('builds a coach approval into an existing team', () => {
    expect(buildApprove('u1', { ...form, role: 'trainer', org: { mode: 'existing', orgId: 'o1', orgRole: 'coach' } }, NOW))
      .toEqual({ uid: 'u1', role: 'trainer', orgId: 'o1', orgRole: 'coach' });
    expect(buildApprove('u1', { ...form, role: 'trainer', org: { mode: 'existing', orgId: '', orgRole: 'coach' } }, NOW)).toMatch(/team/);
  });

  it('rejects a past date, no modules, no name, or bad seats', () => {
    const coach = (o: Partial<Extract<OrgChoiceForm, { mode: 'new' }>>) =>
      buildApprove('u1', { ...form, role: 'trainer', org: { ...newTeam, ...o } as OrgChoiceForm }, NOW);
    expect(buildApprove('u1', { ...form, until: '2026-12-01' }, NOW)).toMatch(/past/);
    expect(buildApprove('u1', { ...form, until: '' }, NOW)).toMatch(/Pick/);
    expect(buildApprove('u1', { ...form, modules: { workout: false, nutrition: false } }, NOW)).toMatch(/module/);
    expect(coach({ until: '2026-12-01' })).toMatch(/past/);
    expect(coach({ name: '  ' })).toMatch(/Name the organization/);
    expect(coach({ planModules: { workout: false, nutrition: false } })).toMatch(/module/);
    expect(coach({ seatLimit: -1 })).toMatch(/Client seats/);
    expect(coach({ seatLimit: 1.5 })).toMatch(/Client seats/);
    expect(coach({ coachLimit: 0 })).toMatch(/Coach seats/);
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

  it("never sends a coach's end date: it is their team's", () => {
    const t = profile({ role: 'trainer', orgId: 'o1', orgRole: 'coach', expiresAt: null });
    expect(buildUpdate(t, editFormFor(t))).toBeNull();
    expect(buildUpdate(t, { ...editFormFor(t), status: 'disabled' })).toEqual({ uid: 'u1', status: 'disabled' });
  });

  it('never sends an expiry for admins', () => {
    const a = profile({ role: 'admin', expiresAt: null });
    const f = { ...editFormFor(a), modules: { workout: false, nutrition: true } };
    expect(buildUpdate(a, f)).toEqual({ uid: 'u1', modules: { workout: false, nutrition: true } });
  });

  it("sends a personal user's nutrients when they change, never a client's", () => {
    const p = profile();
    const noFat = { protein: true, carbs: true, fiber: true, fat: false };
    expect(buildUpdate(p, { ...editFormFor(p), nutrients: noFat })).toEqual({ uid: 'u1', nutrients: noFat });
    const withOwn = profile({ nutrients: noFat });
    expect(buildUpdate(withOwn, editFormFor(withOwn))).toBeNull();
    const c = profile({ role: 'trainee', orgId: 'o1' });
    expect(buildUpdate(c, { ...editFormFor(c), nutrients: noFat })).toBeNull();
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

  it('a client joins their own team as a coach; anyone else gets a new team, keeping a paid end date ahead', () => {
    expect(makeTrainerFormFor(profile({ role: 'trainee', orgId: 'o1' }), NOW)).toEqual({ mode: 'existing', orgId: 'o1', orgRole: 'coach' });
    const own = makeTrainerFormFor(profile({ displayName: 'Bea' }), NOW);
    expect(own).toMatchObject({ mode: 'new', name: "Bea's team", until: '2026-12-31', coachLimit: 1 });
    expect(makeTrainerFormFor(profile({ trial: true, expiresAt: midnight(2026, 12, 20) }), NOW)).toMatchObject({ until: '2027-01-10' });
    expect(makeTrainerFormFor(profile({ expiresAt: midnight(2026, 12, 1) }), NOW)).toMatchObject({ until: '2027-01-10' });
  });

  it('builds the coach payload with the approve checks', () => {
    const form: OrgChoiceForm = { mode: 'new', name: 'Team', until: '2027-03-31', planModules: { workout: true, nutrition: false }, seatLimit: 4, coachLimit: 1 };
    expect(buildMakeTrainer('u1', form, NOW)).toEqual({
      uid: 'u1', role: 'trainer',
      newOrg: { name: 'Team', expiresAt: midnight(2027, 4, 1), planModules: { workout: true, nutrition: false }, seatLimit: 4, coachLimit: 1 },
    });
    expect(buildMakeTrainer('u1', { ...form, until: '2026-12-01' }, NOW)).toBe('The last day of access is in the past.');
    expect(buildMakeTrainer('u1', { ...form, planModules: { workout: false, nutrition: false } }, NOW)).toBe('Turn on at least one module.');
    expect(typeof buildMakeTrainer('u1', { ...form, seatLimit: -1 }, NOW)).toBe('string');
    expect(buildMakeTrainer('u1', { mode: 'existing', orgId: 'o1', orgRole: 'manager' }, NOW))
      .toEqual({ uid: 'u1', role: 'trainer', orgId: 'o1', orgRole: 'manager' });
  });

  it('says what making a coach personal does to their team', () => {
    const coach = (uid: string, orgRole: 'manager' | 'coach') => profile({ uid, role: 'trainer', orgId: 'o1', orgRole, expiresAt: null });
    const m = (...coaches: AdminProfile[]) => ({ coaches, clients: [] });
    expect(personalOutcome(coach('a', 'manager'), m(coach('a', 'manager')))).toBe('closes');
    expect(personalOutcome(coach('a', 'manager'), m(coach('a', 'manager'), coach('b', 'coach')))).toBe('only-manager');
    expect(personalOutcome(coach('a', 'manager'), m(coach('a', 'manager'), coach('b', 'manager')))).toBe('leaves');
    expect(personalOutcome(coach('b', 'coach'), m(coach('a', 'manager'), coach('b', 'coach')))).toBe('leaves');
  });
});

describe('roleLabel', () => {
  it('names roles in sentence case, a coach by their org role', () => {
    expect(roleLabel('trainer', 'manager')).toBe('Manager');
    expect(roleLabel('trainer', 'coach')).toBe('Coach');
    expect(roleLabel('trainer')).toBe('Coach');
    expect(roleLabel('trainee')).toBe('Client');
    expect(roleLabel('personal')).toBe('Personal');
    expect(roleLabel('admin')).toBe('Admin');
  });
});
