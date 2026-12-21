// Push reminder times (docs/spec/notifications.md §4), shared by the Cloud
// Functions that send them and the app that lists them in Profile. Pure
// TypeScript with no imports, so it compiles in both projects.

export type ReminderCategory = 'water' | 'food';
export type SlotId = 'food1' | 'water1' | 'water2' | 'food2';

export interface ReminderSlot {
  id: SlotId;
  /** Local wall-clock time, "HH:MM". */
  time: string;
  category: ReminderCategory;
}

/** In the order they come in a day. */
export const REMINDER_SLOTS: readonly ReminderSlot[] = [
  { id: 'food1', time: '12:00', category: 'food' },
  { id: 'water1', time: '14:00', category: 'water' },
  { id: 'water2', time: '18:00', category: 'water' },
  { id: 'food2', time: '19:30', category: 'food' },
];

/** A slot that comes due later than this (an outage) is skipped, not sent late. */
export const LATE_MS = 60 * 60 * 1000;

/** What decides a user's next reminder: their time zone, switches, and the slots already sent. */
export interface ReminderState {
  timeZone: string;
  water: boolean;
  food: boolean;
  /** Slot → the local date it last went out. */
  sent: Partial<Record<SlotId, string>>;
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

interface WallClock { year: number; month: number; day: number; hour: number; minute: number; second: number }

function wallClock(ms: number, timeZone: string): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value ?? 0);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The local date ("YYYY-MM-DD") and minutes past midnight at `ms` in `timeZone`. */
export function localParts(ms: number, timeZone: string): { date: string; minutes: number } {
  const w = wallClock(ms, timeZone);
  return { date: `${w.year}-${pad(w.month)}-${pad(w.day)}`, minutes: w.hour * 60 + w.minute };
}

/** How far `timeZone` is ahead of UTC at `ms`. */
function offsetMs(ms: number, timeZone: string): number {
  const w = wallClock(ms, timeZone);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(ms / 1000) * 1000;
}

/** The instant a local date and "HH:MM" happen in `timeZone`. */
export function zonedTimeToUtc(date: string, time: string, timeZone: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, min);
  let at = wall - offsetMs(wall, timeZone);
  // Once more from the first guess: right across a daylight-saving change.
  const second = wall - offsetMs(at, timeZone);
  if (second !== at) at = second;
  return at;
}

export function nextIsoDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

/**
 * When the user's next reminder is due (ms), or null with both switches off.
 * Skips slots already sent on their date and slots over LATE_MS in the past.
 */
export function nextReminderAt(s: ReminderState, now: number): number | null {
  if (!s.water && !s.food) return null;
  const today = localParts(now, s.timeZone).date;
  let best: number | null = null;
  for (const date of [today, nextIsoDate(today)]) {
    for (const slot of REMINDER_SLOTS) {
      if (!s[slot.category] || s.sent[slot.id] === date) continue;
      const at = zonedTimeToUtc(date, slot.time, s.timeZone);
      if (at + LATE_MS < now) continue;
      if (best === null || at < best) best = at;
    }
  }
  return best;
}

/** A slot that is due now: its time has come, it is under LATE_MS late, and it has not gone out on its date. */
export function dueSlot(s: ReminderState, now: number): (ReminderSlot & { date: string }) | null {
  const today = localParts(now, s.timeZone).date;
  for (const slot of REMINDER_SLOTS) {
    if (!s[slot.category] || s.sent[slot.id] === today) continue;
    const at = zonedTimeToUtc(today, slot.time, s.timeZone);
    if (at <= now && at + LATE_MS >= now) return { ...slot, date: today };
  }
  return null;
}
