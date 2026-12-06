import { getDb, idbGetAll, idbGetByIndex, idbPut, idbPutMany, idbDelete } from './connection';
import type { NutritionLog } from '../types';

function backfillLog(log: NutritionLog): NutritionLog {
  const raw = log as unknown as Record<string, unknown>;
  if (log.category === undefined) raw.category = 'misc';
  // Logs from before estimate tracking always had numbers entered
  if (log.estimateState === undefined) {
    raw.estimateState = 'user-updated';
    if (log.carbs === undefined) raw.carbs = 0;
  }
  if (log.updatedAt === undefined) raw.updatedAt = Date.parse(log.createdAt) || 0;
  return log;
}

export async function getAllNutritionLogs(): Promise<NutritionLog[]> {
  const db = await getDb();
  const all = await idbGetAll<NutritionLog>(db, 'nutritionLog');
  return all.map(backfillLog).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getNutritionLogsByDate(date: string): Promise<NutritionLog[]> {
  const db = await getDb();
  const logs = await idbGetByIndex<NutritionLog>(db, 'nutritionLog', 'date', date);
  return logs.map(backfillLog);
}

export async function getPendingNutritionLogs(): Promise<NutritionLog[]> {
  const all = await getAllNutritionLogs();
  return all.filter(l => l.estimateState === 'pending');
}

export async function addNutritionLog(entry: Omit<NutritionLog, 'id' | 'createdAt' | 'updatedAt'>): Promise<NutritionLog> {
  const db = await getDb();
  const record: NutritionLog = {
    ...entry,
    id: `nl_${Date.now()}`,
    createdAt: new Date().toISOString(),
    updatedAt: Date.now(),
  };
  await idbPut(db, 'nutritionLog', record);
  return record;
}

export async function deleteNutritionLog(id: string): Promise<void> {
  const db = await getDb();
  await idbDelete(db, 'nutritionLog', id);
}

export async function updateNutritionLog(entry: NutritionLog): Promise<NutritionLog> {
  const db = await getDb();
  const record = { ...entry, updatedAt: Date.now() };
  await idbPut(db, 'nutritionLog', record);
  return record;
}

export async function updateNutritionLogs(entries: NutritionLog[]): Promise<NutritionLog[]> {
  const db = await getDb();
  const now = Date.now();
  const records = entries.map(e => ({ ...e, updatedAt: now }));
  await idbPutMany(db, 'nutritionLog', records);
  return records;
}
