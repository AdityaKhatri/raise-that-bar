import { getDb, idbGetAll, idbPut } from './connection';
import type { Bottle } from '../types';

// The user's bottles (docs/spec/nutrition.md §6.1). Defaults are not stored
// until changed: read the shelf through shelfBottles / mergeBottles.

export async function getStoredBottles(): Promise<Bottle[]> {
  const db = await getDb();
  return idbGetAll<Bottle>(db, 'bottles');
}

/** Saves a bottle (new or changed, defaults included under their fixed id). */
export async function saveBottle(b: Bottle): Promise<Bottle> {
  const db = await getDb();
  const record: Bottle = { ...b, updatedAt: Date.now() };
  await idbPut(db, 'bottles', record);
  return record;
}

export function newBottleId(): string {
  return `bt_${Date.now()}`;
}
