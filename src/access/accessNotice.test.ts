import { describe, expect, it } from 'vitest';
import { accessNotice } from './accessNotice';
import { GRACE_MS } from './computeAccess';
import type { AccessProfile } from './types';

const NOW = Date.UTC(2026, 11, 11, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function profile(p: Partial<AccessProfile>): AccessProfile {
  return {
    email: 'a@example.com', displayName: 'A', role: 'personal', status: 'active', expiresAt: NOW + 60 * DAY,
    modules: { workout: true, nutrition: true }, source: 'self-signup', createdAt: NOW - DAY, ...p,
  };
}
const trainee = (p: Partial<AccessProfile> = {}) => profile({
  role: 'trainee', trainerId: 't1', trainerName: 'Subina', trainerStatus: 'active', trainerExpiresAt: NOW + 90 * DAY,
  trainerPlanModules: { workout: true, nutrition: true }, source: 'invite', ...p,
});
const notice = (p: AccessProfile) => accessNotice(p, NOW, iso);

describe('accessNotice', () => {
  it('nothing to say: paid access running, admin, pending, disabled', () => {
    expect(notice(profile({}))).toBeNull();
    expect(notice(profile({ role: 'admin', expiresAt: null }))).toBeNull();
    expect(notice(profile({ status: 'pending', expiresAt: null }))).toBeNull();
    expect(notice(profile({ status: 'disabled' }))).toBeNull();
    expect(notice(trainee())).toBeNull();
  });

  it('free trial: days left, last day, and to email to keep using the app', () => {
    const n = notice(profile({ trial: true, expiresAt: NOW + 14 * DAY }))!;
    expect(n).toMatchObject({ kind: 'trial', contact: 'keep', short: 'Free trial, 14 days left' });
    expect(n.text).toBe('Free trial: 14 days left (until 2026-12-25).');
    expect(notice(profile({ trial: true, expiresAt: NOW + 1000 }))!.text).toMatch(/^Free trial: 1 day left/);
  });

  it('free trial ended: read-only at once, no grace', () => {
    expect(notice(profile({ trial: true, expiresAt: NOW }))).toMatchObject({ kind: 'trial-ended', contact: 'keep' });
  });

  it('paid personal access ending within 7 days says to renew', () => {
    expect(notice(profile({ expiresAt: NOW + 3 * DAY }))).toMatchObject({ kind: 'expiring', contact: 'renew' });
    expect(notice(profile({ expiresAt: NOW + 8 * DAY }))).toBeNull();
  });

  it('personal grace: ended on, logging until, renew by email', () => {
    const n = notice(profile({ expiresAt: NOW - DAY }))!;
    expect(n).toMatchObject({ kind: 'grace', contact: 'renew' });
    expect(n.text).toBe(`Your access ended on ${iso(NOW - DAY - 1)}. You can keep logging until ${iso(NOW - DAY + GRACE_MS - 1)}.`);
  });

  it('trainee grace and end point to the trainer, not the email', () => {
    const g = notice(trainee({ expiresAt: NOW - DAY }))!;
    expect(g).toMatchObject({ kind: 'grace', contact: null });
    expect(g.text).toMatch(/through Subina ended on .* Ask Subina to renew it\./);
    // The trainer's subscription ending first starts the trainee's grace too.
    expect(notice(trainee({ trainerExpiresAt: NOW - DAY }))).toMatchObject({ kind: 'grace' });
    expect(notice(trainee({ expiresAt: NOW - 8 * DAY }))).toMatchObject({ kind: 'ended', contact: null });
  });

  it('personal read-only after the grace says to renew by email', () => {
    expect(notice(profile({ expiresAt: NOW - 8 * DAY }))).toMatchObject({ kind: 'ended', contact: 'renew' });
  });
});
