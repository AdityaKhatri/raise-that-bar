// Hooks between the IndexedDB layer and account-mode sync. Legacy installs
// never install a guard or listener, so this costs them nothing.
//
// - Write guard: account mode blocks writes to synced stores when access is
//   read-only or a module is off (spec "FirestoreSync design").
// - Change listener: every successful local write is handed to the sync engine.
// - Data-changed event: the sync engine announces records it pulled, so the
//   views showing them can reload.

type Rec = Record<string, unknown>;

export interface LocalChange {
  store: string;
  puts: Rec[];
  /** Deleted keys, with the record as it was before the delete (if any). */
  deletes: { key: string; previous: Rec | undefined }[];
}

/** Thrown by a write the account's access does not allow. */
export class WriteBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WriteBlockedError';
  }
}

type Guard = (store: string, records: Rec[]) => string | null;
type Listener = (change: LocalChange) => void;

let guard: Guard | null = null;
let listener: Listener | null = null;
const blockedListeners = new Set<(message: string) => void>();

export function setWriteGuard(g: Guard | null): void {
  guard = g;
}

export function setChangeListener(l: Listener | null): void {
  listener = l;
}

export function hasWriteHooks(): boolean {
  return guard !== null || listener !== null;
}

/** Throws WriteBlockedError (and tells onWriteBlocked listeners) if the guard refuses. */
export function checkWrite(store: string, records: Rec[]): void {
  const reason = guard?.(store, records) ?? null;
  if (reason === null) return;
  for (const cb of blockedListeners) cb(reason);
  throw new WriteBlockedError(reason);
}

export function emitChange(change: LocalChange): void {
  listener?.(change);
}

export function onWriteBlocked(cb: (message: string) => void): () => void {
  blockedListeners.add(cb);
  return () => { blockedListeners.delete(cb); };
}

// ─── Data changed (remote → local) ────────────────────────────────────────────

const DATA_CHANGED = 'rtb:data-changed';

export function notifyDataChanged(stores: string[]): void {
  if (stores.length === 0) return;
  window.dispatchEvent(new CustomEvent<string[]>(DATA_CHANGED, { detail: stores }));
}

/** Calls cb when synced records in any of `stores` changed from another device. */
export function onDataChanged(stores: readonly string[], cb: () => void): () => void {
  const handler = (e: Event) => {
    const changed = (e as CustomEvent<string[]>).detail;
    if (changed.some(s => stores.includes(s))) cb();
  };
  window.addEventListener(DATA_CHANGED, handler);
  return () => window.removeEventListener(DATA_CHANGED, handler);
}
