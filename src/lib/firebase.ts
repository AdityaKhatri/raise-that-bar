import { initializeApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import {
  getAuth, connectAuthEmulator, initializeAuth, inMemoryPersistence,
  onAuthStateChanged, signOut, updateCurrentUser,
} from 'firebase/auth';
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

/** Emulator host: set VITE_FIREBASE_EMULATOR_HOST to a LAN IP to test from a phone (and bind the emulators to it). */
const emulatorHost = () => env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1';

export function firebase(): FirebaseHandles {
  if (handles) return handles;
  if (!config.apiKey || !config.projectId) {
    throw new Error('Firebase is not configured (VITE_FIREBASE_* env vars are missing).');
  }

  const app = initializeApp(config);
  const auth = getAuth(app);
  // Persistent cache so the last known profile is available offline (spec §5).
  const db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
  // Must match setGlobalOptions({ region }) in functions/src/setup.ts.
  const functions = getFunctions(app, 'europe-west1');

  if (useEmulators) {
    const host = emulatorHost();
    connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, 8080);
    connectFunctionsEmulator(functions, host, 5001);
  }

  handles = { app, auth, db, functions };
  return handles;
}

let admin: { auth: Auth; db: Firestore } | null = null;

/**
 * Firestore for the admin view (ADR 0006): a second, named app whose cache is
 * memory only and whose auth is in memory, so no other user's profile, org or
 * invite is written to the device. It is signed in as the app's user (copied
 * with updateCurrentUser) and follows the app's sign-in and sign-out. Resolves
 * once it is signed in; rejects when the app has no signed-in user.
 */
export async function adminFirestore(): Promise<Firestore> {
  const main = firebase().auth;
  if (!admin) {
    const app = initializeApp(config, 'admin');
    const auth = initializeAuth(app, { persistence: inMemoryPersistence });
    const db = initializeFirestore(app, { localCache: memoryLocalCache() });
    if (useEmulators) {
      const host = emulatorHost();
      connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
      connectFirestoreEmulator(db, host, 8080);
    }
    // For as long as the page lives: a sign-out or another account in the app applies here too.
    onAuthStateChanged(main, user => {
      (user ? updateCurrentUser(auth, user) : signOut(auth)).catch(() => { /* the next adminFirestore() call tries again */ });
    });
    admin = { auth, db };
  }
  await main.authStateReady();
  const user = main.currentUser;
  if (!user) throw new Error('Sign in to the app first.');
  if (admin.auth.currentUser?.uid !== user.uid) await updateCurrentUser(admin.auth, user);
  return admin.db;
}
