import { checkWrite, emitChange, hasWriteHooks } from './changes';

// Keep legacy name to preserve existing user data across the rename
export const DB_NAME = 'iron-log';
export const DB_VERSION = 8;

let dbPromise: Promise<IDBDatabase> | null = null;

function createStores(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains('exercises')) {
    const exStore = db.createObjectStore('exercises', { keyPath: 'id' });
    exStore.createIndex('muscleGroup', 'muscleGroup');
    exStore.createIndex('category', 'category');
    exStore.createIndex('archived', 'archived');
  }
  if (!db.objectStoreNames.contains('workouts')) {
    db.createObjectStore('workouts', { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains('plan')) {
    const planStore = db.createObjectStore('plan', { keyPath: 'date' });
    planStore.createIndex('date', 'date');
  }
  if (!db.objectStoreNames.contains('sessions')) {
    const sessStore = db.createObjectStore('sessions', { keyPath: 'id' });
    sessStore.createIndex('date', 'date');
  }
  if (!db.objectStoreNames.contains('bodyweight')) {
    db.createObjectStore('bodyweight', { keyPath: 'date' });
  }
  if (!db.objectStoreNames.contains('meta')) {
    db.createObjectStore('meta', { keyPath: 'key' });
  }
  // v3 stores
  if (!db.objectStoreNames.contains('profile')) {
    db.createObjectStore('profile', { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains('nutritionLog')) {
    const nlStore = db.createObjectStore('nutritionLog', { keyPath: 'id' });
    nlStore.createIndex('date', 'date');
  }
  if (!db.objectStoreNames.contains('calorieGoalLog')) {
    const cgStore = db.createObjectStore('calorieGoalLog', { keyPath: 'id' });
    cgStore.createIndex('date', 'date');
  }
  // v4: workouts the trainer planned (account mode, pulled only)
  if (!db.objectStoreNames.contains('assignedWorkouts')) {
    const awStore = db.createObjectStore('assignedWorkouts', { keyPath: 'id' });
    awStore.createIndex('date', 'date');
  }
  if (!db.objectStoreNames.contains('sessionComments')) {
    const scStore = db.createObjectStore('sessionComments', { keyPath: 'id' });
    scStore.createIndex('sessionId', 'sessionId');
  }
  // v6: per-user stats the server keeps (account mode, pulled only)
  if (!db.objectStoreNames.contains('stats')) {
    db.createObjectStore('stats', { keyPath: 'id' });
  }
  // v7: the trainer's comments on days of eating (account mode, pulled only)
  if (!db.objectStoreNames.contains('nutritionComments')) {
    const ncStore = db.createObjectStore('nutritionComments', { keyPath: 'id' });
    ncStore.createIndex('date', 'date');
  }
  // v8: hydration (docs/spec/nutrition.md §6)
  if (!db.objectStoreNames.contains('bottles')) {
    db.createObjectStore('bottles', { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains('waterLog')) {
    const wlStore = db.createObjectStore('waterLog', { keyPath: 'id' });
    wlStore.createIndex('date', 'date');
  }
}

export function getDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (e: IDBVersionChangeEvent) => {
        const db = (e.target as IDBOpenDBRequest).result;
        createStores(db);
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

// ─── Private IDB helpers ──────────────────────────────────────────────────────

export function idbGet<T>(db: IDBDatabase, store: string, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

export function idbGetAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

export function idbGetByIndex<T>(
  db: IDBDatabase,
  store: string,
  indexName: string,
  key: IDBValidKey
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const req = db
      .transaction(store, 'readonly')
      .objectStore(store)
      .index(indexName)
      .getAll(key);
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

// Writes go through the account-mode hooks in ./changes (no-ops in legacy
// mode). The *Quiet variants skip them: only the sync engine uses those, to
// store records it pulled without pushing them straight back.

type Rec = Record<string, unknown>;

export async function idbPut<T>(db: IDBDatabase, store: string, value: T): Promise<void> {
  checkWrite(store, [value as Rec]);
  await idbPutQuiet(db, store, value);
  emitChange({ store, puts: [value as Rec], deletes: [] });
}

export async function idbDelete(db: IDBDatabase, store: string, key: IDBValidKey): Promise<void> {
  if (!hasWriteHooks()) return idbDeleteQuiet(db, store, key);
  const previous = await idbGet<Rec>(db, store, key);
  checkWrite(store, previous ? [previous] : []);
  await idbDeleteQuiet(db, store, key);
  emitChange({ store, puts: [], deletes: [{ key: String(key), previous }] });
}

/** Bulk put many records in a single transaction */
export async function idbPutMany<T>(db: IDBDatabase, store: string, values: T[]): Promise<void> {
  checkWrite(store, values as Rec[]);
  await idbPutManyQuiet(db, store, values);
  emitChange({ store, puts: values as Rec[], deletes: [] });
}

export function idbPutQuiet<T>(db: IDBDatabase, store: string, value: T): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readwrite').objectStore(store).put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export function idbDeleteQuiet(db: IDBDatabase, store: string, key: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readwrite').objectStore(store).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export function idbPutManyQuiet<T>(db: IDBDatabase, store: string, values: T[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const st = tx.objectStore(store);
    values.forEach(v => st.put(v));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function idbClearQuiet(db: IDBDatabase, store: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readwrite').objectStore(store).clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
