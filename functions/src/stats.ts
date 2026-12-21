import './setup.js';
import { FieldPath, FieldValue, getFirestore } from 'firebase-admin/firestore';
import type { DocumentReference, DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions';
import {
  BODYWEIGHT_DOC, isIsoDate, nutritionDocId, storedSummary, summarizeDay, summarizeSession, topProteinMeal, trainingDocId,
} from './shared/stats.js';
import type { FoodLogLike, SessionLike } from './shared/stats.js';

// Per-user stats (docs/spec/subscriptions.md, "Per-user stats"): every write
// to a session, food log or bodyweight rebuilds the one stats entry it feeds,
// from the data as it is now (read inside the transaction). Retried or
// out-of-order events therefore converge; the event's `before` only says
// which other stats doc may hold an entry to remove (a changed date).
// Stats docs carry syncedAt like all synced data, and an updatedAt that
// always grows, so devices pick every change up.

const db = () => getFirestore();
/**
 * Triggers retry on failure (retry: true): a rebuild reads the current data,
 * so running one again is safe. Many writes at once (an import) contend on the
 * same stats doc, hence more transaction attempts than the default 5.
 */
const TX = { maxAttempts: 10 };

/** gRPC codes worth retrying: contention, overload, timeouts. */
const TRANSIENT = new Set([4, 8, 10, 13, 14, 'deadline-exceeded', 'resource-exhausted', 'aborted', 'internal', 'unavailable']);

/**
 * Runs a rebuild. Transient errors are thrown, so the event is retried; any
 * other error would fail the same way on every retry (for days), so it is
 * logged and the event dropped.
 */
async function rebuild(what: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'number' || typeof code === 'string') {
      if (TRANSIENT.has(code)) throw e;
    }
    logger.error(`stats: could not rebuild ${what}`, e);
  }
}
const userRef = (uid: string) => db().collection('users').doc(uid);

type Entry = Record<string, unknown> | null;

/**
 * Sets (or with null removes) `field.key` in each stats doc: the value goes
 * into `target`, and is removed from the other docs listed.
 */
async function putEntries(
  tx: Transaction,
  refs: DocumentReference[],
  field: string,
  key: string,
  target: { id: string; value: Entry; base: Record<string, unknown> } | null,
): Promise<void> {
  const snaps: DocumentSnapshot[] = await Promise.all(refs.map(r => tx.get(r)));
  const path = new FieldPath(field, key);
  refs.forEach((ref, i) => {
    const snap = snaps[i];
    const value = target && target.id === ref.id ? target.value : null;
    const present = snap.exists && snap.get(path) !== undefined;
    if (value === null && !present) return;
    const updatedAt = Math.max(Date.now(), (Number(snap.get('updatedAt')) || 0) + 1);
    if (snap.exists) {
      tx.update(ref, path, value ?? FieldValue.delete(), 'updatedAt', updatedAt, 'syncedAt', FieldValue.serverTimestamp());
    } else {
      tx.set(ref, {
        ...target!.base, id: ref.id, [field]: { [key]: value }, updatedAt, syncedAt: FieldValue.serverTimestamp(),
      });
    }
  });
}

export const statsOnSession = onDocumentWritten({ document: 'users/{uid}/sessions/{id}', retry: true }, async event => {
  const { uid, id } = event.params;
  const before = event.data?.before.get('date') as unknown;
  const user = userRef(uid);
  await rebuild(`session ${uid}/${id}`, () => db().runTransaction(async tx => {
    const current = await tx.get(user.collection('sessions').doc(id));
    const data = current.data();
    const summary = data ? summarizeSession({ ...(data as SessionLike), id }) : null;
    const ids = new Set<string>();
    if (isIsoDate(before)) ids.add(trainingDocId(before));
    if (isIsoDate(data?.date)) ids.add(trainingDocId(data.date));
    if (ids.size === 0) return;
    const refs = [...ids].map(d => user.collection('stats').doc(d));
    await putEntries(tx, refs, 'sessions', id, summary && {
      id: trainingDocId(summary.date),
      value: storedSummary(summary),
      base: { month: summary.date.slice(0, 7) },
    });
  }, TX));
});

export const statsOnFoodLog = onDocumentWritten({ document: 'users/{uid}/foodLogs/{id}', retry: true }, async event => {
  const { uid } = event.params;
  const dates = new Set<string>();
  for (const d of [event.data?.before.get('date'), event.data?.after.get('date')] as unknown[]) {
    if (isIsoDate(d)) dates.add(d);
  }
  const user = userRef(uid);
  // One transaction per day the log was or is on; each rebuilds that day from its logs.
  for (const date of dates) {
    await rebuild(`food day ${uid}/${date}`, () => db().runTransaction(async tx => {
      const logs = await tx.get(user.collection('foodLogs').where('date', '==', date));
      const docs = logs.docs.map(d => d.data() as FoodLogLike);
      const day = summarizeDay(docs);
      const top = topProteinMeal(docs);
      const docId = nutritionDocId(date);
      await putEntries(tx, [user.collection('stats').doc(docId)], 'days', date, day && {
        id: docId,
        value: top ? { ...day, top } : { ...day },
        base: { year: Number(date.slice(0, 4)) },
      });
    }, TX));
  }
});

export const statsOnBodyweight = onDocumentWritten({ document: 'users/{uid}/bodyweight/{date}', retry: true }, async event => {
  const { uid, date } = event.params;
  if (!isIsoDate(date)) return;
  const user = userRef(uid);
  await rebuild(`bodyweight ${uid}/${date}`, () => db().runTransaction(async tx => {
    const current = await tx.get(user.collection('bodyweight').doc(date));
    const d = current.data();
    const live = d && d.deleted !== true && typeof d.weight === 'number';
    await putEntries(tx, [user.collection('stats').doc(BODYWEIGHT_DOC)], 'entries', date, live ? {
      id: BODYWEIGHT_DOC,
      value: { weight: d.weight as number, unit: d.unit === 'lb' ? 'lb' : 'kg' },
      base: {},
    } : null);
  }, TX));
});
