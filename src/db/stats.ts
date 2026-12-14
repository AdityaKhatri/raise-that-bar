import { getDb, idbGetAll } from './connection';
import type { StatsDoc } from '../stats/derive';

// Read-only here: Cloud Functions keep these and account sync pulls them in
// (src/sync/stores.ts marks the store readOnly). Empty in legacy mode.

export async function getAllStatsDocs(): Promise<StatsDoc[]> {
  const db = await getDb();
  return idbGetAll<StatsDoc>(db, 'stats');
}
