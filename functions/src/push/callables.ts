import '../setup.js';
import { createHash } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { asObject, requireVerifiedUser } from '../validate.js';
import { isValidTimeZone } from '../shared/push.js';
import { dueAt, pushTargetRef, sendToTokens } from './send.js';
import type { PushTarget } from './send.js';

// Push tokens and switches (docs/spec/notifications.md §2). Only these write
// pushTargets/{uid}; the user reads it for the Profile card.

const db = getFirestore();

/** Devices kept per user; the ones seen longest ago go first. */
export const MAX_TOKENS = 10;
const PLATFORMS = new Set(['android', 'ios', 'desktop', 'other']);

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function parseToken(v: unknown): string {
  if (typeof v !== 'string' || v.length < 20 || v.length > 4096) {
    throw new HttpsError('invalid-argument', '`token` must be a push token.');
  }
  return v;
}

function optBool(data: Record<string, unknown>, key: string): boolean | undefined {
  const v = data[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') throw new HttpsError('invalid-argument', `\`${key}\` must be true or false.`);
  return v;
}

/** Adds or refreshes this device's token and the user's time zone. The first one turns every switch on. */
export const registerPushToken = onCall(async req => {
  const { uid } = requireVerifiedUser(req);
  const data = asObject(req.data);
  const token = parseToken(data.token);
  if (!isValidTimeZone(data.timeZone)) throw new HttpsError('invalid-argument', '`timeZone` must be an IANA time zone.');
  const timeZone = data.timeZone;
  const platform = typeof data.platform === 'string' && PLATFORMS.has(data.platform) ? data.platform : 'other';
  const hash = hashToken(token);
  const now = Date.now();

  await db.runTransaction(async tx => {
    const ref = pushTargetRef(uid);
    const snap = await tx.get(ref);
    const cur = snap.exists ? (snap.data() as PushTarget) : null;
    const tokens = { ...(cur?.tokens ?? {}) };
    tokens[hash] = { token, platform, addedAt: tokens[hash]?.addedAt ?? now, lastSeenAt: now };
    const kept = Object.entries(tokens).sort((a, b) => b[1].lastSeenAt - a[1].lastSeenAt).slice(0, MAX_TOKENS);
    const next: PushTarget = {
      ...cur,
      tokens: Object.fromEntries(kept),
      timeZone,
      enabled: cur?.enabled ?? true,
      water: cur?.water ?? true,
      food: cur?.food ?? true,
      comments: cur?.comments ?? true,
      sent: cur?.sent ?? {},
      nextDueAt: null,
      updatedAt: now,
    };
    next.nextDueAt = dueAt(next, now);
    tx.set(ref, next);
  });
  return { ok: true };
});

/** Forgets this device (sign-out, or "Turn off on this device"). */
export const unregisterPushToken = onCall(async req => {
  const { uid } = requireVerifiedUser(req);
  const hash = hashToken(parseToken(asObject(req.data).token));
  await db.runTransaction(async tx => {
    const ref = pushTargetRef(uid);
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const tokens = { ...(snap.data() as PushTarget).tokens };
    if (!(hash in tokens)) return;
    delete tokens[hash];
    tx.update(ref, { tokens, updatedAt: Date.now() });
  });
  return { ok: true };
});

/** "All notifications" and the Water, Food and Comments switches. */
export const setPushSettings = onCall(async req => {
  const { uid } = requireVerifiedUser(req);
  const data = asObject(req.data);
  const change = { enabled: optBool(data, 'enabled'), water: optBool(data, 'water'), food: optBool(data, 'food'), comments: optBool(data, 'comments') };
  const now = Date.now();
  await db.runTransaction(async tx => {
    const ref = pushTargetRef(uid);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('failed-precondition', 'Turn on notifications on this device first.');
    const cur = snap.data() as PushTarget;
    const next = {
      enabled: change.enabled ?? cur.enabled ?? true,
      water: change.water ?? cur.water,
      food: change.food ?? cur.food,
      comments: change.comments ?? cur.comments,
    };
    tx.update(ref, { ...next, nextDueAt: dueAt({ ...cur, ...next }, now), updatedAt: now });
  });
  return { ok: true };
});

/** "Send a test": to every device of the caller. */
export const sendTestPush = onCall(async req => {
  const { uid } = requireVerifiedUser(req);
  const snap = await pushTargetRef(uid).get();
  const tokens = snap.exists ? (snap.data() as PushTarget).tokens : {};
  if (Object.keys(tokens ?? {}).length === 0) {
    throw new HttpsError('failed-precondition', 'Turn on notifications on this device first.');
  }
  const sent = await sendToTokens(uid, tokens, {
    title: 'Notifications are on',
    body: 'Reminders will show up like this.',
    tag: 'test',
    open: 'today',
  }, 600);
  return { sent };
});
