import { getDb, idbGetAll } from './connection';
import type { SessionComment } from '../types';

// Read-only here: the trainer writes these and account sync pulls them in
// (src/sync/stores.ts marks the store readOnly, so the write guard blocks writes).

export async function getAllSessionComments(): Promise<SessionComment[]> {
  const db = await getDb();
  return idbGetAll<SessionComment>(db, 'sessionComments');
}
