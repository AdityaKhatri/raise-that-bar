import { initializeApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import type { Auth } from 'firebase/auth';
import {
  initializeFirestore, connectFirestoreEmulator,
  persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
} from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import type { Functions } from 'firebase/functions';

// Only imported from account-mode code (lazy chunk), so legacy installs never
// download the Firebase SDK. The config is public by design: security comes
// from firestore.rules and the Cloud Functions checks (spec §4a).

const env = import.meta.env;

const config = {
  apiKey: env.VITE_FIREBASE_API_KEY as string,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
};

const useEmulators = env.VITE_FIREBASE_USE_EMULATORS === 'true';

interface FirebaseHandles {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
}

let handles: FirebaseHandles | null = null;
let cacheMode: 'persistent' | 'memory' = 'persistent';

/**
 * Keep Firestore data in memory only (nothing written to IndexedDB). For the
 * admin page, which must not leave profiles on the device. Call before firebase().
 */
export function keepFirestoreInMemory(): void {
  if (handles) throw new Error('keepFirestoreInMemory() must be called before firebase().');
  cacheMode = 'memory';
}

export function firebase(): FirebaseHandles {
  if (handles) return handles;
  if (!config.apiKey || !config.projectId) {
    throw new Error('Firebase is not configured (VITE_FIREBASE_* env vars are missing).');
  }

  const app = initializeApp(config);
  const auth = getAuth(app);
  // Persistent cache so the last known profile is available offline (spec §5).
  const db = initializeFirestore(app, {
    localCache: cacheMode === 'memory'
      ? memoryLocalCache()
      : persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
  // Must match setGlobalOptions({ region }) in functions/src/index.ts.
  const functions = getFunctions(app, 'europe-west1');

  if (useEmulators) {
    // Set VITE_FIREBASE_EMULATOR_HOST to a LAN IP to test from a phone (and bind the emulators to it).
    const host = env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1';
    connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, 8080);
    connectFunctionsEmulator(functions, host, 5001);
  }

  handles = { app, auth, db, functions };
  return handles;
}
