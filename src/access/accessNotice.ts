// What the app tells an account about its access: the free trial's days left,
// the grace after access ends, and read-only once it has. Pure (no Firebase),
// unit-tested; AccountSync shows it as a banner and Profile in the Account card.

import { GRACE_MS, computeAccess } from './computeAccess';
import type { AccessProfile, OrgDoc } from './types';

/** What a notice needs of the org (ADR 0005). */
export type NoticeOrg = Pick<OrgDoc, 'name' | 'contactName' | 'contactEmail' | 'contactPhone' | 'status' | 'expiresAt' | 'planModules'>;

const DAY = 24 * 60 * 60 * 1000;
/** Paid personal access: say it is ending this many days before. */
export const EXPIRING_DAYS = 7;

export interface AccessNotice {
  kind: 'trial' | 'trial-ended' | 'expiring' | 'grace' | 'ended';
  tone: 'info' | 'warn';
  /** One or two sentences, without the contact line. */
  text: string;
  /**
   * Who to contact: the app's owner by email, 'keep' (to keep using the app
   * after a trial) or 'renew'; or 'org', the client's organization (its contact
   * person). null when there is nobody to name.
   */
  contact: 'keep' | 'renew' | 'org' | null;
  /** Short form for the Profile screen. */
  short: string;
}

export function formatDay(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * null when there is nothing to say (paid access running, admin, pending,
 * disabled). `org` is the org of a coach or client.
 */
export function accessNotice(
  profile: AccessProfile | null, org: NoticeOrg | null, now: number, fmt: (ms: number) => string = formatDay,
): AccessNotice | null {
  if (!profile) return null;
  const access = computeAccess(profile, org, now);
  const trainee = profile.role === 'trainee';
  const team = org?.name || 'your team';
  const who = org?.contactName || team;
  const orgContact = org && (org.contactEmail || org.contactPhone) ? 'org' as const : null;

  if (profile.role === 'trainer' && org && access.state === 'active' && org.expiresAt - now <= EXPIRING_DAYS * DAY) {
    const days = Math.max(1, Math.ceil((org.expiresAt - now) / DAY));
    return {
      kind: 'expiring', tone: 'info', contact: 'renew',
      text: `${team}'s subscription ends on ${fmt(org.expiresAt - 1)} (${plural(days, 'day')} left).`,
      short: `Until ${fmt(org.expiresAt - 1)}, ${plural(days, 'day')} left`,
    };
  }
  if (profile.role === 'trainer' && access.state === 'read-only') {
    return {
      kind: 'ended', tone: 'info', contact: 'renew',
      text: org && org.status === 'active'
        ? `Read-only: ${team}'s subscription ended on ${fmt(org.expiresAt - 1)}. Your clients' history stays visible.`
        : `Read-only: ${team} is not active. Your clients' history stays visible.`,
      short: 'Ended (read-only)',
    };
  }

  if (profile.role === 'personal' && profile.trial === true && profile.expiresAt !== null) {
    if (access.state === 'active') {
      const days = Math.max(1, Math.ceil((profile.expiresAt - now) / DAY));
      return {
        kind: 'trial', tone: 'info', contact: 'keep',
        text: `Free trial: ${plural(days, 'day')} left (until ${fmt(profile.expiresAt - 1)}).`,
        short: `Free trial, ${plural(days, 'day')} left`,
      };
    }
    if (access.state === 'read-only') {
      return {
        kind: 'trial-ended', tone: 'warn', contact: 'keep',
        text: 'Your free trial has ended. Your history stays visible.',
        short: 'Free trial ended',
      };
    }
  }

  // Paid personal access ending soon: say who renews it.
  if (profile.role === 'personal' && access.state === 'active' && profile.expiresAt !== null
    && profile.expiresAt - now <= EXPIRING_DAYS * DAY) {
    const days = Math.max(1, Math.ceil((profile.expiresAt - now) / DAY));
    return {
      kind: 'expiring', tone: 'info', contact: 'renew',
      text: `Your access ends on ${fmt(profile.expiresAt - 1)} (${plural(days, 'day')} left).`,
      short: `Until ${fmt(profile.expiresAt - 1)}, ${plural(days, 'day')} left`,
    };
  }

  if (access.state === 'grace' && access.writableUntil !== null) {
    const ended = fmt(access.writableUntil - GRACE_MS - 1);
    const until = fmt(access.writableUntil - 1);
    return trainee
      ? {
          kind: 'grace', tone: 'warn', contact: orgContact,
          text: `Your access through ${team} ended on ${ended}. You can keep logging until ${until}. Ask ${who} to renew it.`,
          short: `Ended ${ended}, logging until ${until}`,
        }
      : {
          kind: 'grace', tone: 'warn', contact: 'renew',
          text: `Your access ended on ${ended}. You can keep logging until ${until}.`,
          short: `Ended ${ended}, logging until ${until}`,
        };
  }

  if (access.state === 'read-only') {
    return trainee
      ? {
          kind: 'ended', tone: 'info', contact: orgContact,
          text: `Read-only: your access through ${team} has ended. Ask ${who} to renew it. Your history stays visible.`,
          short: 'Ended (read-only)',
        }
      : {
          kind: 'ended', tone: 'info', contact: 'renew',
          text: 'Read-only: your access has ended. Your history stays visible.',
          short: 'Ended (read-only)',
        };
  }
  return null;
}
