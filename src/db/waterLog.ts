import { getDb, idbGetAll, idbGetByIndex, idbPut, idbDelete } from './connection';
import type { WaterLog } from '../types';

// One record per tap of a bottle or typed amount (docs/spec/nutrition.md §6.1).

export async function getWaterLogsByDate(date: string): Promise<WaterLog[]> {
  const db = await getDb();
  const logs = await idbGetByIndex<WaterLog>(db, 'waterLog', 'date', date);
  return logs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getAllWaterLogs(): Promise<WaterLog[]> {
  const db = await getDb();
  return idbGetAll<WaterLog>(db, 'waterLog');
}

function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export async function addWaterLog(date: string, ml: number, bottleId: string | null): Promise<WaterLog> {
  const db = await getDb();
  const now = new Date();
  const record: WaterLog = {
    // Two quick taps in the same millisecond still get their own ids.
    id: `wl_${now.getTime()}${Math.random().toString(36).slice(2, 5)}`,
    date, ml: Math.round(ml), bottleId, time: hhmm(now),
    createdAt: now.toISOString(),
    updatedAt: now.getTime(),
  };
  await idbPut(db, 'waterLog', record);
  return record;
}

export async function deleteWaterLog(id: string): Promise<void> {
  const db = await getDb();
  await idbDelete(db, 'waterLog', id);
}
