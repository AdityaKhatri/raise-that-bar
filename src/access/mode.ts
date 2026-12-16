import { getDb } from '../db/connection';
import { getMeta, setMeta } from '../db/meta';

// Spec §6. Decides once per install whether this device runs in legacy mode
// (IndexedDB + Drive, no account) or account mode (Firebase sign-in gate).

export type AppMode = 'legacy' | 'account';

/** Build-time flag. Set VITE_LEGACY_MODE_ENABLED=false to make legacy users go through the claim flow. */
export const LEGACY_MODE_ENABLED = import.meta.env.VITE_LEGACY_MODE_ENABLED !== 'false';

/** True when the build has a Firebase config. Without one, account mode cannot work. */
export const FIREBASE_CONFIGURED = !!(
  import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID
);

/**
 * Stores whose contents mean "someone already uses this install".
 * `exercises` is excluded: it is seeded from library.csv for everyone.
 * The spec lists sessions, workouts, plan and bodyweight; nutritionLog,
 * calorieGoalLog and profile are user-entered too (the spec left their
 * location as an open item), so they count as well, as do meta.onboarding_done
 * and meta.activeSession below.
 */
const USER_DATA_STORES = ['sessions', 'workouts', 'plan', 'bodyweight', 'nutritionLog', 'calorieGoalLog', 'profile', 'bottles', 'waterLog'] as const;

function countStore(db: IDBDatabase, store: string): Promise<number> {
  if (!db.objectStoreNames.contains(store)) return Promise.resolve(0);
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function hasExistingData(): Promise<boolean> {
  // Mode is decided before this version can run onboarding, so a finished
  // onboarding means a previous version was used here (it could finish with
  // nothing in the stores below, e.g. profile skipped, only custom exercises).
  if ((await getMeta('onboarding_done')) === true) return true;
  // A Drive sync config means a legacy user, even if local stores were cleared.
  if (await getMeta('sync')) return true;
  // An in-progress workout lives in meta, not in a store.
  if (await getMeta('activeSession')) return true;
  const db = await getDb();
  for (const store of USER_DATA_STORES) {
    if ((await countStore(db, store)) > 0) return true;
  }
  return false;
}

/**
 * Reads `meta.mode`, setting it on first run of this version.
 * Returns 'legacy' without saving anything when the build has no Firebase
 * config, so a deploy made before the config exists keeps working as before
 * and the real decision happens once it does.
 */
export async function resolveMode(): Promise<AppMode> {
  const stored = await getMeta<AppMode>('mode');
  if (stored === 'legacy' || stored === 'account') return stored;
  if (!FIREBASE_CONFIGURED) return 'legacy';
  const mode: AppMode = (await hasExistingData()) ? 'legacy' : 'account';
  await setMeta('mode', mode);
  return mode;
}
