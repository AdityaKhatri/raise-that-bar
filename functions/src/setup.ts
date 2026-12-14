import { initializeApp } from 'firebase-admin/app';
import { setGlobalOptions } from 'firebase-functions/v2';

// Imported first by every module that defines functions: ES imports run before
// the importing module's body, so options set in index.ts would come too late
// for functions defined in other files.
initializeApp();
// Next to the Firestore database (eur3). The client must call the same region (src/lib/firebase.ts).
setGlobalOptions({ region: 'europe-west1', maxInstances: 10 });
