import '../setup.js';
import { getFirestore } from 'firebase-admin/firestore';
import type { DocumentSnapshot } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions';
import { dueSlot, zonedTimeToUtc } from '../shared/push.js';
import type { ReminderSlot } from '../shared/push.js';
import {
  DEFAULT_BOTTLE, foodEveningCopy, foodNoonCopy, usualMeals, waterBehindCopy, waterNothingCopy,
} from '../shared/pushCopy.js';
import type { BottleLike, Diet, PushCopy } from '../shared/pushCopy.js';
import type { Org, Profile } from '../types.js';
import { canLogNutrition, visibleNutrients } from './access.js';
import { dueAt, sendToTokens } from './send.js';
import type { PushTarget } from './send.js';

// Water and food reminders (docs/spec/notifications.md §4). Every 15 minutes,
// since Nepal (UTC+5:45) would never land on 12:00 with an hourly run. Reads
// only the users whose next reminder is due, marks the slot as sent first (a
// crash never sends twice), then checks today's logs and sends if needed.

const db = getFirestore();
const TTL_SECONDS = 2 * 60 * 60;
const BATCH = 500;
const PARALLEL = 10;

export const pushReminders = onSchedule({ schedule: 'every 15 minutes', timeZone: 'Etc/UTC', retryCount: 0 }, async () => {
  await runReminders(Date.now());
});

export async function runReminders(now: number): Promise<number> {
  const due = await db.collection('pushTargets').where('nextDueAt', '<=', now).limit(BATCH).get();
  const queue = [...due.docs];
  let sent = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let doc = queue.shift(); doc; doc = queue.shift()) {
      try {
        sent += await handle(doc, now);
      } catch (e) {
        logger.error('reminder failed', { uid: doc.id, error: String(e) });
      }
    }
  }));
  if (due.size === BATCH) logger.warn('reminders: batch full, the rest go in the next run');
  return sent;
}

async function handle(doc: DocumentSnapshot, now: number): Promise<number> {
  const t = doc.data() as PushTarget;
  const enabled = t.enabled !== false;
  const slot = enabled ? dueSlot(t, now) : null;
  const sent = slot ? { ...t.sent, [slot.id]: slot.date } : t.sent ?? {};
  await doc.ref.update({ sent, nextDueAt: dueAt({ ...t, enabled, sent }, now), updatedAt: now });
  if (!slot || Object.keys(t.tokens ?? {}).length === 0) return 0;

  const copy = await reminderFor(doc.id, t, slot, now);
  if (!copy) return 0;
  return sendToTokens(doc.id, t.tokens, { ...copy, tag: slot.category, open: slot.category === 'food' ? `nutrition/${slot.date}` : 'today' }, TTL_SECONDS);
}

const live = (d: DocumentSnapshot) => d.get('deleted') !== true;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export async function reminderFor(uid: string, t: PushTarget, slot: ReminderSlot & { date: string }, now: number): Promise<PushCopy | null> {
  const user = db.collection('users').doc(uid);
  const profileSnap = await user.get();
  const profile = profileSnap.exists ? (profileSnap.data() as Profile) : null;
  const org = profile?.orgId ? ((await db.collection('orgs').doc(profile.orgId).get()).data() as Org | undefined) ?? null : null;
  if (!canLogNutrition(profile, org, now)) return null;

  const date = slot.date;
  const seed = { uid, date };
  const [body, target] = await Promise.all([user.collection('bodyProfile').doc('profile').get(), activeTarget(uid, date)]);

  if (slot.category === 'water') {
    const logs = (await user.collection('waterLogs').where('date', '==', date).get()).docs.filter(live);
    const sofar = logs.reduce((sum, d) => sum + num(d.get('ml')), 0);
    // waterGoalFor in src/lib/hydration.ts: a coach's goal on the target wins over the user's own.
    const goal = target?.get('setByRole') === 'trainer' && num(target.get('waterMl')) > 0
      ? num(target.get('waterMl')) : num(body.get('waterGoalMl')) || null;
    if (slot.id === 'water1') return logs.length === 0 ? waterNothingCopy(goal, seed) : null;
    if (!goal || sofar >= goal / 2) return null;
    return waterBehindCopy(sofar, goal, await firstBottle(uid), seed);
  }

  const meals = (await user.collection('foodLogs').where('date', '==', date).get()).docs.filter(live);
  if (slot.id === 'food1') return meals.length === 0 ? foodNoonCopy(seed) : null;

  const afternoon = zonedTimeToUtc(date, '15:00', t.timeZone);
  const loggedSinceAfternoon = meals.some(m => {
    const created = Date.parse(String(m.get('createdAt') ?? ''));
    return Number.isFinite(created) && created >= afternoon;
  });
  const pending = meals.filter(m => m.get('estimateState') === 'pending').length;
  const proteinTarget = num(target?.get('proteinG'));
  const showProtein = visibleNutrients(profile, org).protein && proteinTarget > 0;
  const diet = body.get('diet') as Diet | null | undefined;
  return foodEveningCopy({
    meals: meals.length,
    pending,
    loggedSinceAfternoon,
    protein: showProtein ? {
      eaten: meals.reduce((sum, m) => sum + num(m.get('protein')), 0),
      target: proteinTarget,
      diet: diet === 'veg' || diet === 'egg' || diet === 'nonveg' ? diet : null,
      usual: await usual(uid, date),
    } : null,
  }, seed);
}

/** The target in force on `date` (latest date on or before it), as getActiveGoalForDate picks it. */
async function activeTarget(uid: string, date: string): Promise<DocumentSnapshot | null> {
  const snap = await db.collection('users').doc(uid).collection('targets')
    .where('date', '<=', date).orderBy('date', 'desc').limit(5).get();
  const docs = snap.docs.filter(live);
  docs.sort((a, b) => String(b.get('date')).localeCompare(String(a.get('date'))) || num(b.get('updatedAt')) - num(a.get('updatedAt')));
  return docs[0] ?? null;
}

/** The first bottle on the user's shelf, else the default 500 ml bottle. */
async function firstBottle(uid: string): Promise<BottleLike> {
  const snap = await db.collection('users').doc(uid).collection('bottles').get();
  const shelf = snap.docs.filter(d => live(d) && d.get('archived') !== true && num(d.get('ml')) > 0)
    .sort((a, b) => num(a.get('order')) - num(b.get('order')));
  const b = shelf[0];
  return b ? { ml: num(b.get('ml')), kind: String(b.get('kind') || 'bottle') } : DEFAULT_BOTTLE;
}

/** Meals the user often has, from the daily top meals in the stats docs (§8). */
async function usual(uid: string, date: string) {
  const stats = db.collection('users').doc(uid).collection('stats');
  const year = Number(date.slice(0, 4));
  const ids = [`nutrition_${year}`];
  // The last 30 days reach into last year's doc in January.
  if (date.slice(5) <= '01-31') ids.push(`nutrition_${year - 1}`);
  const snaps = await Promise.all(ids.map(id => stats.doc(id).get()));
  const days = Object.assign({}, ...snaps.map(s => (s.get('days') ?? {}) as Record<string, { top?: { name?: unknown; protein?: unknown } }>));
  return usualMeals(days, date);
}
