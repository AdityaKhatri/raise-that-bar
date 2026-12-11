// Pure helpers for the Clients tab: no Firebase, no IndexedDB, unit-tested.

import { getDaysInMonth, getFirstDayOfMonth } from '../lib/date';
import type { AccessProfile, Modules } from '../access/types';
import type { Session } from '../types';

const DAY = 24 * 60 * 60 * 1000;
export const EXPIRY_WARNING_DAYS = 14;

export interface AccessSummary {
  tone: 'ok' | 'warn' | 'off';
  /** For the list badge. */
  short: string;
  /** For the detail header. */
  long: string;
}

/** A client's access as the trainer should read it. */
export function accessSummary(c: Pick<AccessProfile, 'status' | 'expiresAt'>, now: number): AccessSummary {
  if (c.status === 'disabled') return { tone: 'off', short: 'Disabled', long: 'Account disabled by the admin' };
  if (c.expiresAt === null) return { tone: 'warn', short: 'No end date', long: 'No access end date set' };
  const until = formatDay(c.expiresAt - 1);
  if (c.expiresAt <= now) return { tone: 'off', short: 'Ended', long: `Access ended ${until} (read-only)` };
  const days = Math.ceil((c.expiresAt - now) / DAY);
  if (days <= EXPIRY_WARNING_DAYS) {
    return { tone: 'warn', short: `${days} day${days === 1 ? '' : 's'} left`, long: `Access until ${until}, ${days} day${days === 1 ? '' : 's'} left` };
  }
  return { tone: 'ok', short: `Until ${until}`, long: `Access until ${until}` };
}

/** Modules the client can use: on for them and in the trainer's plan. */
export function effectiveModules(client: Pick<AccessProfile, 'modules'>, plan: Modules): Modules {
  return {
    workout: !!client.modules?.workout && plan.workout,
    nutrition: !!client.modules?.nutrition && plan.nutrition,
  };
}

/** Month grid, Sunday first: null for the padding cells, else 'YYYY-MM-DD'. */
export function monthCells(year: number, month: number): (string | null)[] {
  const pad = getFirstDayOfMonth(year, month);
  const days = getDaysInMonth(year, month);
  const mm = String(month + 1).padStart(2, '0');
  return [
    ...Array<null>(pad).fill(null),
    ...Array.from({ length: days }, (_, i) => `${year}-${mm}-${String(i + 1).padStart(2, '0')}`),
  ];
}

export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const d = new Date(year, month + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() };
}

export function monthLabel(year: number, month: number): string {
  return new Date(year, month, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/** Total kg × reps over completed sets. */
export function sessionVolume(s: Session): number {
  let v = 0;
  for (const g of s.groups) for (const b of g.blocks) for (const st of b.sets) {
    if (st.completed && st.weight && st.reps) v += st.weight * st.reps;
  }
  return Math.round(v);
}

export function exerciseCount(s: Session): number {
  return s.groups.reduce((n, g) => n + g.blocks.filter(b => !b.skipped).length, 0);
}

/** A set as one short line: "80 kg × 8", "45 s", "2.5 km", plus RPE. */
export function formatSet(st: Session['groups'][number]['blocks'][number]['sets'][number]): string {
  const parts: string[] = [];
  if (st.weight != null && st.reps != null) parts.push(`${st.weight} kg × ${st.reps}`);
  else if (st.reps != null) parts.push(`${st.reps} reps`);
  else if (st.weight != null) parts.push(`${st.weight} kg`);
  if (st.time != null) parts.push(`${st.time} s`);
  if (st.distance != null) parts.push(st.distance >= 1000 ? `${(st.distance / 1000).toFixed(1)} km` : `${st.distance} m`);
  if (st.rpe != null) parts.push(`RPE ${st.rpe}`);
  return parts.join(' · ') || '—';
}

export function formatDay(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
