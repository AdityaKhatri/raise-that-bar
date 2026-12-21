import '../setup.js';
import { getFirestore } from 'firebase-admin/firestore';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions';
import { localParts } from '../shared/push.js';
import { commentCopy, dayFoodLabel } from '../shared/pushCopy.js';
import type { CommentOn } from '../shared/pushCopy.js';
import { pushTargetRef, sendToTokens } from './send.js';
import type { PushTarget } from './send.js';

// A coach's comment reaches the client (docs/spec/notifications.md §6).
// Comments only go from coach to client. Every comment notification has the
// tag `comments`, so a new one replaces the last; within BURST_MS of the
// previous it counts them ("Subina left 3 comments").

const db = getFirestore();
const BURST_MS = 10 * 60 * 1000;
const TTL_SECONDS = 3 * 24 * 60 * 60;

interface CommentDoc {
  text?: unknown;
  authorId?: unknown;
  authorName?: unknown;
  sessionId?: unknown;
  date?: unknown;
  deleted?: unknown;
}

async function notify(uid: string, comment: CommentDoc, on: (t: PushTarget, now: number) => Promise<{ on: CommentOn; open: string }>) {
  if (comment.deleted === true || typeof comment.text !== 'string' || !comment.text.trim()) return;
  const author = typeof comment.authorName === 'string' ? comment.authorName : '';
  const now = Date.now();

  // Count the burst in a transaction: two comments seconds apart both see the right count.
  const result = await db.runTransaction(async tx => {
    const ref = pushTargetRef(uid);
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const t = snap.data() as PushTarget;
    if (t.enabled === false || !t.comments || Object.keys(t.tokens ?? {}).length === 0) return null;
    const prev = t.commentBurst;
    const inBurst = !!prev && now - prev.since < BURST_MS;
    const burst = {
      count: inBurst ? prev!.count + 1 : 1,
      // '' marks a burst from more than one coach.
      authorName: inBurst && prev!.authorName !== author ? '' : author,
      since: now,
    };
    tx.update(ref, { commentBurst: burst });
    return { t, burst };
  });
  if (!result) return;

  const { t, burst } = result;
  const target = await on(t, now);
  const copy = commentCopy(author, target.on, comment.text, { count: burst.count, sameAuthor: burst.authorName !== '' });
  await sendToTokens(uid, t.tokens, { ...copy, tag: 'comments', open: target.open }, TTL_SECONDS);
}

export const pushOnSessionComment = onDocumentCreated('users/{uid}/sessionComments/{id}', async event => {
  const comment = (event.data?.data() ?? {}) as CommentDoc;
  const { uid } = event.params;
  await notify(uid, comment, async () => {
    const sessionId = typeof comment.sessionId === 'string' ? comment.sessionId : '';
    const session = sessionId ? await db.collection('users').doc(uid).collection('sessions').doc(sessionId).get() : null;
    const workoutName = session?.get('workoutName');
    return {
      on: { kind: 'session', workoutName: typeof workoutName === 'string' ? workoutName : '' },
      open: sessionId ? `session/${sessionId}` : 'today',
    };
  }).catch(e => logger.error('session comment push failed', { uid, error: String(e) }));
});

export const pushOnNutritionComment = onDocumentCreated('users/{uid}/nutritionComments/{id}', async event => {
  const comment = (event.data?.data() ?? {}) as CommentDoc;
  const { uid } = event.params;
  await notify(uid, comment, async (t, now) => {
    const date = typeof comment.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(comment.date) ? comment.date : null;
    const today = localParts(now, t.timeZone).date;
    return {
      on: { kind: 'day', label: date ? dayFoodLabel(date, today) : "today's food" },
      open: date ? `nutrition/${date}` : 'today',
    };
  }).catch(e => logger.error('nutrition comment push failed', { uid, error: String(e) }));
});
