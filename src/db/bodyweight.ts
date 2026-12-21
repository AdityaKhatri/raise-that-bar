import { getDb, idbGetAll, idbPut } from './connection';
import type { Bodyweight } from '../types';

export async function getAllBodyweight(): Promise<Bodyweight[]> {
  const db = await getDb();
  const all = await idbGetAll<Bodyweight>(db, 'bodyweight');
  return all.sort((a, b) => a.date.localeCompare(b.date));
}

export async function putBodyweight(entry: Bodyweight): Promise<void> {
  const db = await getDb();
  await idbPut<Bodyweight>(db, 'bodyweight', entry);
}
