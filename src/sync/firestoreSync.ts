// Account-mode sync between IndexedDB and Firestore (docs/spec/subscriptions.md,
// "FirestoreSync design"). IndexedDB stays the app's data layer; this engine
// mirrors the synced stores to users/{uid}/... and back.
//
// - Push: every local write to a synced store is written through (debounced
//   per record). Deletes become tombstones. The Firestore SDK queues writes
//   while offline.
// - Pull: one live listener per collection. A remote doc newer than the local
//   record replaces it; a tombstone deletes it. Once a collection has a server
//   snapshot, local records missing remotely are pushed.
// - Rejected writes go to an outbox in meta and are retried when access allows.

import { collection, doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import type { DocumentData, Firestore, QuerySnapshot, Unsubscribe } from 'firebase/firestore';
import { FirebaseError } from 'firebase/app';
import {
  getDb, idbClearQuiet, idbDeleteQuiet, idbGet, idbGetAll, idbPutQuiet,
} from '../db/connection';
import { notifyDataChanged, setChangeListener } from '../db/changes';
import type { LocalChange } from '../db/changes';
import { getMeta, setMeta } from '../db/meta';
import {
  STORE_SPECS, decide, fromDoc, isTombstone, keyOf, specFor, syncs, toDoc, tombstone, updatedAtOf,
} from './stores';
import type { StoreSpec } from './stores';

type Rec = Record<string, unknown>;

export interface SyncStatus {
  /** Every collection has had a snapshot from the server. */
  ready: boolean;
  /** Changes the server refused, waiting in the outbox. */
  unsynced: number;
  /** Last listener or write error, for display. */
  error: string | null;
}

interface OutboxItem {
  store: string;
  key: string;
  /** Set when the change was a delete: the tombstone's updatedAt. */
  deletedAt?: number;
}

const OUTBOX_KEY = 'syncOutbox';
const OWNER_KEY = 'syncUid';
const PUSH_DELAY_MS = 800;

/** meta keys that belong to the signed-in user's data, cleared when another user signs in. */
const USER_META_KEYS = ['onboarding_done', 'activeSession', OUTBOX_KEY];

/**
 * Makes this install's IndexedDB belong to `uid`. If another account's data is
 * here, it is removed first so it can never be pushed into this account.
 * Returns true if data was removed.
 */
export async function claimLocalData(uid: string): Promise<boolean> {
  const owner = await getMeta<string>(OWNER_KEY);
  if (owner === uid) return false;
  const db = await getDb();
  let cleared = false;
  if (owner) {
    for (const spec of STORE_SPECS) {
      if (spec.store === 'exercises') {
        // Keep the shared library; remove the other account's custom exercises.
        const all = await idbGetAll<Rec>(db, 'exercises');
        for (const r of all) if (syncs(spec, r)) await idbDeleteQuiet(db, 'exercises', keyOf(spec, r));
      } else {
        await idbClearQuiet(db, spec.store);
      }
    }
    for (const key of USER_META_KEYS) await idbDeleteQuiet(db, 'meta', key);
    cleared = true;
  }
  await setMeta(OWNER_KEY, uid);
  return cleared;
}

export class FirestoreSync {
  private unsubs: Unsubscribe[] = [];
  private serverSeen = new Set<string>();
  private timers = new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>();
  private queue: Promise<void> = Promise.resolve();
  private status: SyncStatus = { ready: false, unsynced: 0, error: null };
  private listeners = new Set<(s: SyncStatus) => void>();
  private readyResolve!: () => void;
  readonly ready: Promise<void> = new Promise(resolve => { this.readyResolve = resolve; });
  private stopped = false;

  private readonly db: Firestore;
  private readonly uid: string;

  constructor(db: Firestore, uid: string) {
    this.db = db;
    this.uid = uid;
  }

  start(): void {
    setChangeListener(change => this.onLocalChange(change));
    for (const spec of STORE_SPECS) {
      this.unsubs.push(onSnapshot(
        collection(this.db, 'users', this.uid, spec.collection),
        { includeMetadataChanges: true },
        snap => this.enqueue(() => this.onSnapshot(spec, snap)),
        e => this.setStatus({ error: describe(e) }),
      ));
    }
    document.addEventListener('visibilitychange', this.flushOnHide);
    void getMeta<OutboxItem[]>(OUTBOX_KEY).then(items => this.setStatus({ unsynced: items?.length ?? 0 }));
  }

  stop(): void {
    this.stopped = true;
    this.flush();
    setChangeListener(null);
    document.removeEventListener('visibilitychange', this.flushOnHide);
    for (const u of this.unsubs) u();
    this.unsubs = [];
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  subscribe(cb: (s: SyncStatus) => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  /** Re-sends changes the server refused. Call when access may allow them now. */
  retryOutbox(): Promise<void> {
    return this.enqueue(async () => {
      const items = (await getMeta<OutboxItem[]>(OUTBOX_KEY)) ?? [];
      if (items.length === 0) return;
      const db = await getDb();
      for (const item of items) {
        const spec = specFor(item.store);
        if (!spec) continue;
        const local = await idbGet<Rec>(db, spec.store, item.key);
        if (local && syncs(spec, local)) this.push(spec, item.key, toDoc(spec, local, this.uid), true);
        else if (!local && item.deletedAt !== undefined) this.push(spec, item.key, tombstone(item.deletedAt), true);
      }
    });
  }

  // ─── Local → remote ────────────────────────────────────────────────────────

  private onLocalChange(change: LocalChange): void {
    if (this.stopped) return;
    const spec = specFor(change.store);
    if (!spec) return;
    if (spec.readOnly) return;
    for (const r of change.puts) {
      if (syncs(spec, r)) this.push(spec, keyOf(spec, r), toDoc(spec, r, this.uid));
    }
    for (const d of change.deletes) {
      if (d.previous && syncs(spec, d.previous)) this.push(spec, d.key, tombstone(Date.now()));
    }
  }

  /** Debounced per record: typing into a field sends one write, not one per key. */
  private push(spec: StoreSpec, key: string, data: Rec, immediate = false): void {
    const id = `${spec.store}/${key}`;
    const pending = this.timers.get(id);
    if (pending) clearTimeout(pending.timer);
    const send = () => {
      this.timers.delete(id);
      this.write(spec, key, data);
    };
    if (immediate) { send(); return; }
    this.timers.set(id, { timer: setTimeout(send, PUSH_DELAY_MS), send });
  }

  private flush = (): void => {
    for (const { timer, send } of [...this.timers.values()]) {
      clearTimeout(timer);
      send();
    }
  };

  private flushOnHide = (): void => {
    if (document.visibilityState === 'hidden') this.flush();
  };

  private write(spec: StoreSpec, key: string, data: Rec): void {
    const ref = doc(this.db, 'users', this.uid, spec.collection, key);
    // syncedAt: the commit time, which other devices sync changes from (rules: == request.time).
    setDoc(ref, { ...data, syncedAt: serverTimestamp() }).then(
      () => this.enqueue(() => this.removeFromOutbox(spec.store, key)),
      (e: unknown) => this.enqueue(() => this.onWriteRefused(spec, key, data, e)),
    );
  }

  private async onWriteRefused(spec: StoreSpec, key: string, data: Rec, e: unknown): Promise<void> {
    // Refused because the server already has a newer version: that version wins
    // (it arrives through the listener), so there is nothing to keep.
    try {
      const remote = await getDoc(doc(this.db, 'users', this.uid, spec.collection, key));
      if (remote.exists() && updatedAtOf(remote.data()) >= updatedAtOf(data)) {
        await this.removeFromOutbox(spec.store, key);
        return;
      }
    } catch {
      // Unknown remote state: keep the change.
    }
    const item: OutboxItem = { store: spec.store, key };
    if (data.deleted === true) item.deletedAt = updatedAtOf(data);
    const items = ((await getMeta<OutboxItem[]>(OUTBOX_KEY)) ?? [])
      .filter(i => !(i.store === item.store && i.key === item.key));
    items.push(item);
    await setMeta(OUTBOX_KEY, items);
    this.setStatus({ unsynced: items.length, error: describe(e) });
  }

  private async removeFromOutbox(store: string, key: string): Promise<void> {
    const items = (await getMeta<OutboxItem[]>(OUTBOX_KEY)) ?? [];
    const kept = items.filter(i => !(i.store === store && i.key === key));
    if (kept.length === items.length) return;
    await setMeta(OUTBOX_KEY, kept);
    this.setStatus({ unsynced: kept.length, error: kept.length ? this.status.error : null });
  }

  // ─── Remote → local ────────────────────────────────────────────────────────

  private async onSnapshot(spec: StoreSpec, snap: QuerySnapshot<DocumentData>): Promise<void> {
    if (this.stopped) return;
    const db = await getDb();
    let changed = false;

    for (const c of snap.docChanges()) {
      // Our own writes not yet acknowledged: nothing new to learn.
      if (c.type === 'removed' || c.doc.metadata.hasPendingWrites) continue;
      changed = (await this.reconcile(db, spec, c.doc.id, c.doc.data())) || changed;
    }

    // First server snapshot: everything remote is known, so push what only exists here.
    if (!snap.metadata.fromCache && !this.serverSeen.has(spec.store)) {
      const remoteIds = new Set(snap.docs.map(d => d.id));
      for (const local of await idbGetAll<Rec>(db, spec.store)) {
        const key = keyOf(spec, local);
        if (remoteIds.has(key) || !syncs(spec, local)) continue;
        // Pull-only: the server is the truth, so a record it doesn't have goes.
        if (spec.readOnly) {
          await idbDeleteQuiet(db, spec.store, key);
          changed = true;
        } else {
          this.push(spec, key, toDoc(spec, local, this.uid), true);
        }
      }
      this.serverSeen.add(spec.store);
      if (this.serverSeen.size === STORE_SPECS.length) {
        this.setStatus({ ready: true });
        this.readyResolve();
      }
    }

    if (changed) notifyDataChanged([spec.store]);
  }

  /** Applies one remote doc. Returns true if the local store changed. */
  private async reconcile(db: IDBDatabase, spec: StoreSpec, id: string, remote: Rec): Promise<boolean> {
    const local = await idbGet<Rec>(db, spec.store, id);
    // Same key as a local record that never syncs (e.g. a library exercise): leave it.
    if (local && !syncs(spec, local)) return false;
    // Pull-only: take whatever the server has.
    if (spec.readOnly) {
      if (isTombstone(remote)) {
        if (!local) return false;
        await idbDeleteQuiet(db, spec.store, id);
        return true;
      }
      if (local && updatedAtOf(local) === updatedAtOf(remote)) return false;
      await idbPutQuiet(db, spec.store, fromDoc(spec, id, remote));
      return true;
    }
    switch (decide(local, remote)) {
      case 'pull':
        await idbPutQuiet(db, spec.store, fromDoc(spec, id, remote));
        return true;
      case 'delete-local':
        await idbDeleteQuiet(db, spec.store, id);
        return true;
      case 'push':
        this.push(spec, id, toDoc(spec, local!, this.uid), true);
        return false;
      default:
        return false;
    }
  }

  // ─── Plumbing ──────────────────────────────────────────────────────────────

  /** Runs async work one item at a time, so reconciles never interleave. */
  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task).catch(e => this.setStatus({ error: describe(e) }));
    this.queue = next;
    return next;
  }

  private setStatus(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const cb of this.listeners) cb(this.status);
  }
}

function describe(e: unknown): string {
  if (e instanceof FirebaseError && e.code === 'permission-denied') {
    return 'The server refused a change (access or module).';
  }
  return e instanceof Error ? e.message : String(e);
}
