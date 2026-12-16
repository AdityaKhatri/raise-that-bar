// Account-mode sync between IndexedDB and Firestore (docs/spec/subscriptions.md,
// "FirestoreSync design" and "Change-only sync"). IndexedDB stays the app's
// data layer; this engine mirrors the synced stores to users/{uid}/... and back.
//
// - Push: every local write to a synced store is written through (debounced
//   per record), stamped with syncedAt = server time. Deletes become
//   tombstones. Until the server confirms a write, its key stays in a "dirty"
//   list in meta, so a change made just before the app closed is sent on the
//   next start.
// - Pull: one live listener per collection, only for docs changed since this
//   device last synced (syncedAt > its watermark, kept per collection in meta).
//   A remote doc newer than the local record replaces it; a tombstone deletes it.
// - First start on a device: dated collections pull only recent history
//   (WINDOW_DAYS); older docs are fetched when a view asks (src/sync/history.ts).
// - Rejected writes go to an outbox in meta and are retried when access allows.

import {
  Timestamp, collection, doc, getDoc, getDocsFromServer, limit, onSnapshot, orderBy, query,
  serverTimestamp, setDoc, where,
} from 'firebase/firestore';
import type { DocumentData, Firestore, Query, QuerySnapshot, Unsubscribe } from 'firebase/firestore';
import { FirebaseError } from 'firebase/app';
import {
  getDb, idbClearQuiet, idbDeleteQuiet, idbGet, idbGetAll, idbPutQuiet,
} from '../db/connection';
import { notifyDataChanged, setChangeListener } from '../db/changes';
import type { LocalChange } from '../db/changes';
import { getMeta, setMeta } from '../db/meta';
import { addDays, today } from '../lib/date';
import { HISTORY_KEY, setHistoryFetcher } from './history';
import {
  STORE_SPECS, WINDOW_DAYS, decide, fromDoc, historyFromAfterPull, isTombstone, keyOf, maxSyncedAt, specFor,
  syncs, toDoc, tombstone, updatedAtOf,
} from './stores';
import type { StoreSpec } from './stores';

type Rec = Record<string, unknown>;

export interface SyncStatus {
  /** Every collection has had a snapshot from the server (and its first pull, on a new device). */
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
/** Changes sent but not yet confirmed by the server (OutboxItem[]). */
const DIRTY_KEY = 'syncDirty';
/** Per collection: the newest syncedAt (ms) this device has applied. */
const WATERMARKS_KEY = 'syncWatermarks';
/** Per collection: `newest` of a first start that has not finished (see startCollection). */
const FIRST_START_KEY = 'syncFirstStart';
const OWNER_KEY = 'syncUid';
const PUSH_DELAY_MS = 800;
/** Removing confirmed keys from the dirty list can wait; adding cannot. */
const DIRTY_SAVE_DELAY_MS = 2000;
/**
 * Listeners start a little before the watermark. A server snapshot is
 * consistent (it holds every change committed up to its newest syncedAt), so
 * this only covers rounding syncedAt to ms; re-applying a doc is a no-op.
 */
const MARGIN_MS = 1000;
const RETRY_MS = 15_000;

/** meta keys that belong to the signed-in user's data, cleared when another user signs in. */
const USER_META_KEYS = ['onboarding_done', 'activeSession', OUTBOX_KEY, DIRTY_KEY, WATERMARKS_KEY, HISTORY_KEY, FIRST_START_KEY];
/** How long an older-history fetch waits for a collection's first pull before giving up. */
const HISTORY_WAIT_MS = 30_000;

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
  /** Collections whose listener has had a snapshot from the server. */
  private serverSeen = new Set<string>();
  /** Collections whose first pull is done (or that need none). Their watermark may be saved. */
  private pulled = new Set<string>();
  /** Newest syncedAt applied from each listener's server snapshots. */
  private seenMax = new Map<string, number>();
  private watermarks: Record<string, number> = {};
  private historyFrom: Record<string, string> = {};
  /** Per windowed store: resolves once historyFrom says what the device holds. */
  private historyKnown = new Map<string, { promise: Promise<void>; resolve: () => void }>();
  private timers = new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>();
  private dirty = new Map<string, { item: OutboxItem; seq: number }>();
  private dirtySeq = 0;
  private dirtyTimer: ReturnType<typeof setTimeout> | undefined;
  private dirtyWrites: Promise<void> = Promise.resolve();
  private dirtyLoaded!: Promise<void>;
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
    // Installed first, so no local change is missed while meta loads.
    setChangeListener(change => this.onLocalChange(change));
    document.addEventListener('visibilitychange', this.flushOnHide);
    setHistoryFetcher((store, from) => this.fetchHistory(store, from));
    void getMeta<OutboxItem[]>(OUTBOX_KEY).then(items => this.setStatus({ unsynced: items?.length ?? 0 }));

    this.dirtyLoaded = getMeta<OutboxItem[]>(DIRTY_KEY).then(items => {
      // Changes made since start() are newer than what was saved: keep them.
      for (const item of items ?? []) {
        const id = `${item.store}/${item.key}`;
        if (!this.dirty.has(id)) this.dirty.set(id, { item, seq: 0 });
      }
    });

    void (async () => {
      const [watermarks, historyFrom] = await Promise.all([
        getMeta<Record<string, number>>(WATERMARKS_KEY),
        getMeta<Record<string, string>>(HISTORY_KEY),
        this.dirtyLoaded,
      ]);
      if (this.stopped) return;
      this.watermarks = watermarks ?? {};
      this.historyFrom = historyFrom ?? {};
      for (const spec of STORE_SPECS) {
        // Synced before: historyFrom is known. A first start records it after its first pull.
        if (spec.window && this.watermarks[spec.collection] !== undefined) this.knowHistory(spec.store);
      }
      for (const spec of STORE_SPECS) {
        this.startCollection(spec).catch(e => { if (!this.stopped) this.setStatus({ error: describe(e) }); });
      }
      await this.pushDirty();
    })().catch(e => this.setStatus({ error: describe(e) }));
  }

  stop(): void {
    this.stopped = true;
    // Let any fetch waiting on a first pull give up now.
    for (const spec of STORE_SPECS) if (spec.window) this.knowHistory(spec.store);
    this.flush();
    this.saveDirtyNow();
    setChangeListener(null);
    setHistoryFetcher(null);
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
      await this.resend(items);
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

  /** Sends the current local record (or the tombstone) for each item. */
  private async resend(items: OutboxItem[]): Promise<void> {
    if (items.length === 0) return;
    const db = await getDb();
    for (const item of items) {
      const spec = specFor(item.store);
      if (!spec || spec.readOnly) continue;
      const local = await idbGet<Rec>(db, spec.store, item.key);
      if (local && syncs(spec, local)) this.push(spec, item.key, toDoc(spec, local, this.uid), true);
      else if (!local && item.deletedAt !== undefined) this.push(spec, item.key, tombstone(item.deletedAt), true);
    }
  }

  /** Changes that were sent but never confirmed (e.g. the app closed first). */
  private async pushDirty(): Promise<void> {
    await this.dirtyLoaded;
    await this.enqueue(() => this.resend([...this.dirty.values()].filter(e => e.seq === 0).map(e => e.item)));
  }

  /** Debounced per record: typing into a field sends one write, not one per key. */
  private push(spec: StoreSpec, key: string, data: Rec, immediate = false): void {
    const id = `${spec.store}/${key}`;
    const seq = this.markDirty(spec.store, key, data.deleted === true ? updatedAtOf(data) : undefined);
    const pending = this.timers.get(id);
    if (pending) clearTimeout(pending.timer);
    const send = () => {
      this.timers.delete(id);
      this.write(spec, key, data, seq);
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
    if (document.visibilityState !== 'hidden') return;
    this.flush();
    this.saveDirtyNow();
  };

  private write(spec: StoreSpec, key: string, data: Rec, seq: number): void {
    const ref = doc(this.db, 'users', this.uid, spec.collection, key);
    // syncedAt: the commit time, which other devices sync changes from (rules: == request.time).
    setDoc(ref, { ...data, syncedAt: serverTimestamp() }).then(
      () => this.enqueue(async () => {
        this.clearDirty(spec.store, key, seq);
        await this.removeFromOutbox(spec.store, key);
      }),
      (e: unknown) => this.enqueue(() => this.onWriteRefused(spec, key, data, seq, e)),
    );
  }

  private async onWriteRefused(spec: StoreSpec, key: string, data: Rec, seq: number, e: unknown): Promise<void> {
    // The outbox takes over from here (or nothing needs keeping).
    this.clearDirty(spec.store, key, seq);
    // Refused because the server already has a version with a newer updatedAt.
    try {
      const remote = await getDoc(doc(this.db, 'users', this.uid, spec.collection, key));
      if (remote.exists() && updatedAtOf(remote.data()) >= updatedAtOf(data)) {
        await this.onServerNewer(spec, key, data, remote.data());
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

  /**
   * The server refused `data` because its copy has a newer updatedAt. That doc
   * may never reach a change-only listener again (it can be older than the
   * watermark), so settle it here:
   * - Its updatedAt is in the future (another device's clock runs ahead) and
   *   this device holds what it sent, or a newer edit of it (the user kept
   *   typing): ours is the later edit, so stamp the current record just after
   *   the server's and send it again.
   * - Otherwise the server's copy is the later edit: apply it locally (reconcile
   *   leaves a local record newer than it alone; that change is sent on its own).
   */
  private async onServerNewer(spec: StoreSpec, key: string, data: Rec, remote: Rec): Promise<void> {
    if (this.stopped) return;
    const db = await getDb();
    const local = await idbGet<Rec>(db, spec.store, key);
    const remoteAt = updatedAtOf(remote);
    const stillOurs = data.deleted === true ? !local : !!local && updatedAtOf(local) >= updatedAtOf(data);
    if (stillOurs && remoteAt > Date.now()) {
      const at = remoteAt + 1;
      if (data.deleted === true) {
        this.push(spec, key, tombstone(at), true);
      } else {
        const restamped = { ...local!, updatedAt: at };
        await idbPutQuiet(db, spec.store, restamped);
        this.push(spec, key, toDoc(spec, restamped, this.uid), true);
      }
      return;
    }
    if (await this.reconcile(db, spec, key, remote, false)) notifyDataChanged([spec.store]);
  }

  private async removeFromOutbox(store: string, key: string): Promise<void> {
    const items = (await getMeta<OutboxItem[]>(OUTBOX_KEY)) ?? [];
    const kept = items.filter(i => !(i.store === store && i.key === key));
    if (kept.length === items.length) return;
    await setMeta(OUTBOX_KEY, kept);
    this.setStatus({ unsynced: kept.length, error: kept.length ? this.status.error : null });
  }

  // ─── Dirty list (sent, not yet confirmed) ──────────────────────────────────

  /** Returns the change's sequence number; only a confirmation of the latest change clears it. */
  private markDirty(store: string, key: string, deletedAt?: number): number {
    const id = `${store}/${key}`;
    const prev = this.dirty.get(id);
    const item: OutboxItem = deletedAt === undefined ? { store, key } : { store, key, deletedAt };
    const seq = ++this.dirtySeq;
    this.dirty.set(id, { item, seq });
    // Save at once when the list gains an entry (or a delete): this is what survives a closed tab.
    if (!prev || prev.item.deletedAt !== item.deletedAt) this.saveDirtyNow();
    return seq;
  }

  private clearDirty(store: string, key: string, seq: number): void {
    // After stop() the next engine owns the saved list; a late confirmation must not overwrite it.
    if (this.stopped) return;
    const id = `${store}/${key}`;
    if (this.dirty.get(id)?.seq !== seq) return;
    this.dirty.delete(id);
    if (this.dirtyTimer === undefined) {
      this.dirtyTimer = setTimeout(() => this.saveDirtyNow(), DIRTY_SAVE_DELAY_MS);
    }
  }

  private saveDirtyNow(): void {
    clearTimeout(this.dirtyTimer);
    this.dirtyTimer = undefined;
    this.dirtyWrites = this.dirtyWrites
      .then(() => this.dirtyLoaded)
      .then(() => setMeta(DIRTY_KEY, [...this.dirty.values()].map(e => e.item)))
      .catch(() => undefined);
  }

  // ─── Remote → local ────────────────────────────────────────────────────────

  private async startCollection(spec: StoreSpec): Promise<void> {
    const coll = spec.collection;
    const ref = collection(this.db, 'users', this.uid, coll);
    const watermark = this.watermarks[coll];

    if (watermark !== undefined || !spec.window) {
      // Synced before (only changes since then), or a small collection pulled whole.
      this.pulled.add(coll);
      this.listen(spec, query(ref, where('syncedAt', '>', after(watermark ?? 0))));
      return;
    }

    // First start on this device for a dated collection. Note the newest
    // change now, listen from just before it, then fetch the recent window:
    // anything written meanwhile arrives through the listener.
    const latest = await this.retrying(async () => {
      const snap = await getDocsFromServer(query(ref, orderBy('syncedAt', 'desc'), limit(1)));
      return maxSyncedAt(snap.docs.map(d => d.data()));
    });
    if (this.stopped) return;
    // An earlier first start that did not finish may have applied changes from
    // its listener: listen from where it started, so later changes to those
    // records (deletes carry no date, so the window cannot return them) arrive.
    // Collections start in parallel: the marker's read-modify-write goes through the queue.
    let newest = latest;
    await this.enqueue(async () => {
      const started = (await getMeta<Record<string, number>>(FIRST_START_KEY)) ?? {};
      if (started[coll] !== undefined) newest = Math.min(latest, started[coll]);
      else await setMeta(FIRST_START_KEY, { ...started, [coll]: latest });
    });
    if (this.stopped) return;
    this.listen(spec, query(ref, where('syncedAt', '>', after(newest))));
    const cutoff = addDays(today(), -WINDOW_DAYS);
    const dates = await this.retrying(() => this.firstPull(spec, ref, cutoff));
    if (this.stopped) return;
    await this.enqueue(async () => {
      // A stopped engine skipped applying what it fetched: record nothing.
      if (this.stopped) return;
      this.historyFrom = { ...this.historyFrom, [spec.store]: historyFromAfterPull(spec, cutoff, dates) };
      await setMeta(HISTORY_KEY, this.historyFrom);
      this.pulled.add(coll);
      await this.saveWatermark(coll, Math.max(newest, this.seenMax.get(coll) ?? 0));
      const pending = { ...((await getMeta<Record<string, number>>(FIRST_START_KEY)) ?? {}) };
      delete pending[coll];
      await setMeta(FIRST_START_KEY, pending);
      this.knowHistory(spec.store);
      // Views merging server stats by historyFrom read it again.
      notifyDataChanged([spec.store]);
      this.checkReady();
    });
  }

  private historyEntry(store: string): { promise: Promise<void>; resolve: () => void } {
    let entry = this.historyKnown.get(store);
    if (!entry) {
      let resolve!: () => void;
      const promise = new Promise<void>(r => { resolve = r; });
      entry = { promise, resolve };
      this.historyKnown.set(store, entry);
    }
    return entry;
  }

  private knowHistory(store: string): void {
    this.historyEntry(store).resolve();
  }

  /** The recent docs a new device starts with. Returns the dates fetched. */
  private async firstPull(spec: StoreSpec, ref: Query<DocumentData>, cutoff: string): Promise<string[]> {
    const w = spec.window!;
    const queries = [w.latest !== undefined
      ? query(ref, orderBy('date', 'desc'), limit(w.latest))
      : query(ref, where('date', '>=', cutoff))];
    if (w.alsoEqual) queries.push(query(ref, where(w.alsoEqual.field, '==', w.alsoEqual.value)));
    const snaps = await Promise.all(queries.map(q => getDocsFromServer(q)));
    await this.enqueue(() => this.applyFetched(spec, snaps));
    return snaps[0].docs.map(d => String(d.get('date')));
  }

  /** Account mode's ensureHistory: fetches `store`'s docs dated from `from` up to what is held. */
  private async fetchHistory(store: string, from: string): Promise<void> {
    const spec = specFor(store);
    if (this.stopped || !spec?.window) return;
    // Before the first pull has recorded what this device holds, "nothing
    // recorded" would read as "holds everything": wait for it.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const known = await Promise.race([
      this.historyEntry(store).promise.then(() => true),
      new Promise<boolean>(r => { timer = setTimeout(() => r(false), HISTORY_WAIT_MS); }),
    ]);
    clearTimeout(timer);
    if (!known) throw new Error('Still loading your recent data. Try again when you are online.');
    if (this.stopped) return;
    const held = this.historyFrom[store];
    // Nothing recorded = this device holds all of it (synced before windows existed).
    if (!held || from >= held) return;
    const ref = collection(this.db, 'users', this.uid, spec.collection);
    // Tombstones carry no date, so this returns only live docs: nothing deleted comes back.
    const snap = await getDocsFromServer(query(ref, where('date', '>=', from), where('date', '<', held)));
    await this.enqueue(async () => {
      await this.applyFetched(spec, [snap]);
      // A stopped engine skipped applying the docs: record nothing.
      if (this.stopped || (this.historyFrom[store] ?? '') !== held) return;
      this.historyFrom = { ...this.historyFrom, [store]: from };
      await setMeta(HISTORY_KEY, this.historyFrom);
      notifyDataChanged([spec.store]);
    });
  }

  private async applyFetched(spec: StoreSpec, snaps: QuerySnapshot<DocumentData>[]): Promise<void> {
    if (this.stopped) return;
    const db = await getDb();
    let changed = false;
    for (const snap of snaps) {
      for (const d of snap.docs) {
        changed = (await this.reconcile(db, spec, d.id, d.data(), false)) || changed;
      }
    }
    if (changed) notifyDataChanged([spec.store]);
  }

  private listen(spec: StoreSpec, q: Query<DocumentData>): void {
    if (this.stopped) return;
    this.unsubs.push(onSnapshot(
      q,
      { includeMetadataChanges: true },
      snap => this.enqueue(() => this.onSnapshot(spec, snap)),
      e => this.setStatus({ error: describe(e) }),
    ));
  }

  private async onSnapshot(spec: StoreSpec, snap: QuerySnapshot<DocumentData>): Promise<void> {
    if (this.stopped) return;
    const coll = spec.collection;
    const db = await getDb();
    let changed = false;

    for (const c of snap.docChanges()) {
      // Our own writes not yet acknowledged: nothing new to learn. (A doc never
      // leaves a syncedAt > W query: syncedAt only grows and docs are never deleted.)
      if (c.type === 'removed' || c.doc.metadata.hasPendingWrites) continue;
      changed = (await this.reconcile(db, spec, c.doc.id, c.doc.data(), true)) || changed;
    }
    if (changed) notifyDataChanged([spec.store]);

    if (snap.metadata.fromCache) return;
    // A server snapshot is consistent: every change up to its newest syncedAt is in it.
    const newest = maxSyncedAt(snap.docs.filter(d => !d.metadata.hasPendingWrites).map(d => d.data()));
    if (newest > (this.seenMax.get(coll) ?? 0)) this.seenMax.set(coll, newest);
    if (this.pulled.has(coll)) await this.saveWatermark(coll, this.seenMax.get(coll) ?? 0);
    if (!this.serverSeen.has(coll)) {
      this.serverSeen.add(coll);
      this.checkReady();
    }
  }

  private async saveWatermark(coll: string, ms: number): Promise<void> {
    const current = this.watermarks[coll];
    if (current !== undefined && ms <= current) return;
    this.watermarks = { ...this.watermarks, [coll]: ms };
    await setMeta(WATERMARKS_KEY, this.watermarks);
  }

  private checkReady(): void {
    if (this.status.ready) return;
    if (STORE_SPECS.every(s => this.serverSeen.has(s.collection) && this.pulled.has(s.collection))) {
      this.setStatus({ ready: true });
      this.readyResolve();
    }
  }

  /**
   * Applies one remote doc. Returns true if the local store changed.
   * `mayPush`: a live change may answer with our newer local record; a fetched
   * (possibly older) copy never does: our own changes are pushed on their own.
   */
  private async reconcile(db: IDBDatabase, spec: StoreSpec, id: string, remote: Rec, mayPush: boolean): Promise<boolean> {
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
    switch (decide(local, remote, this.dirty.get(`${spec.store}/${id}`)?.item.deletedAt)) {
      case 'pull':
        await idbPutQuiet(db, spec.store, fromDoc(spec, id, remote));
        return true;
      case 'delete-local':
        await idbDeleteQuiet(db, spec.store, id);
        return true;
      case 'push':
        if (mayPush) this.push(spec, id, toDoc(spec, local!, this.uid), true);
        return false;
      default:
        return false;
    }
  }

  // ─── Plumbing ──────────────────────────────────────────────────────────────

  /** Retries `task` (offline, server unreachable) until it works or sync stops. */
  private async retrying<T>(task: () => Promise<T>): Promise<T> {
    for (;;) {
      try {
        return await task();
      } catch (e) {
        if (this.stopped) throw e;
        this.setStatus({ error: describe(e) });
        await new Promise<void>(resolve => {
          const done = () => { clearTimeout(timer); window.removeEventListener('online', done); resolve(); };
          const timer = setTimeout(done, RETRY_MS);
          window.addEventListener('online', done);
        });
      }
    }
  }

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

/** The listener's lower bound: just before the watermark. */
function after(watermarkMs: number): Timestamp {
  return Timestamp.fromMillis(Math.max(0, watermarkMs - MARGIN_MS));
}

function describe(e: unknown): string {
  if (e instanceof FirebaseError && e.code === 'permission-denied') {
    return 'The server refused a change (access or module).';
  }
  return e instanceof Error ? e.message : String(e);
}
