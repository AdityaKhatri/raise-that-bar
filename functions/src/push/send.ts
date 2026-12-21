import '../setup.js';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { logger } from 'firebase-functions';
import { nextReminderAt } from '../shared/push.js';
import type { SlotId } from '../shared/push.js';

// Sending pushes (docs/spec/notifications.md §1): data-only messages that
// public/sw.js draws itself. Tokens FCM reports as gone are removed.

/** What sw.js shows. `open` says where a tap goes (§3): "today", "nutrition/<date>", "session/<id>". */
export interface PushMessage {
  title: string;
  body: string;
  /** A new push with the same tag replaces the last one on the device. */
  tag: string;
  open: string;
}

export interface PushToken {
  token: string;
  platform: string;
  addedAt: number;
  lastSeenAt: number;
}

/** pushTargets/{uid} (§2). */
export interface PushTarget {
  tokens: Record<string, PushToken>;
  timeZone: string;
  /** "All notifications": off silences every category on every device, keeping their switches. */
  enabled: boolean;
  water: boolean;
  food: boolean;
  comments: boolean;
  nextDueAt: number | null;
  sent: Partial<Record<SlotId, string>>;
  commentBurst?: { count: number; authorName: string; since: number };
  updatedAt: number;
}

export const pushTargetRef = (uid: string) => getFirestore().collection('pushTargets').doc(uid);

/** FCM errors that mean the token will never work again. */
const GONE = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);

/** Sends to each of the user's tokens; returns how many devices took it. */
export async function sendToTokens(
  uid: string, tokens: Record<string, PushToken> | undefined, msg: PushMessage, ttlSeconds: number,
): Promise<number> {
  const entries = Object.entries(tokens ?? {});
  if (entries.length === 0) return 0;
  // The emulators have no FCM: log what would have gone out.
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    logger.info('push (emulator, not sent)', { uid, devices: entries.length, ...msg });
    return entries.length;
  }
  const res = await getMessaging().sendEachForMulticast({
    tokens: entries.map(([, t]) => t.token),
    data: { title: msg.title, body: msg.body, tag: msg.tag, open: msg.open },
    webpush: { headers: { TTL: String(ttlSeconds), Urgency: 'normal' } },
  });
  const gone: Record<string, FieldValue> = {};
  res.responses.forEach((r, i) => {
    if (r.success) return;
    const code = r.error?.code ?? '';
    if (GONE.has(code)) gone[`tokens.${entries[i][0]}`] = FieldValue.delete();
    else logger.warn('push failed', { uid, code, message: r.error?.message });
  });
  if (Object.keys(gone).length > 0) await pushTargetRef(uid).update(gone);
  return res.successCount;
}

/** When the next reminder is due: nothing with "All notifications" off. */
export function dueAt(t: Pick<PushTarget, 'timeZone' | 'enabled' | 'water' | 'food' | 'sent'>, now: number): number | null {
  return t.enabled ? nextReminderAt(t, now) : null;
}

/** Sends to every device of the user; 0 when they have none. */
export async function sendToUser(uid: string, msg: PushMessage, ttlSeconds: number): Promise<number> {
  const snap = await pushTargetRef(uid).get();
  if (!snap.exists) return 0;
  return sendToTokens(uid, (snap.data() as PushTarget).tokens, msg, ttlSeconds);
}
