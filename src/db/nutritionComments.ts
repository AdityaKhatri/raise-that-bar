import { getDb, idbGetAll } from './connection';
import type { NutritionComment } from '../types';

// Read-only here: the trainer writes these and account sync pulls them in
// (src/sync/stores.ts marks the store readOnly, so the write guard blocks writes).

export async function getAllNutritionComments(): Promise<NutritionComment[]> {
  const db = await getDb();
  return idbGetAll<NutritionComment>(db, 'nutritionComments');
}
