import { getDb, idbGet, idbGetAll, idbPut, idbDelete, idbGetByIndex } from './connection';
import type { Session } from '../types';

export async function getAllSessions(): Promise<Session[]> {
  const db = await getDb();
  const all = await idbGetAll<Session>(db, 'sessions');
  return all.sort((a, b) => b.startedAt - a.startedAt);
}

export async function getSession(id: string): Promise<Session | undefined> {
  const db = await getDb();
  return idbGet<Session>(db, 'sessions', id);
}

export async function getSessionsByDate(date: string): Promise<Session[]> {
  const db = await getDb();
  return idbGetByIndex<Session>(db, 'sessions', 'date', date);
}

export async function putSession(session: Session): Promise<void> {
  const db = await getDb();
  await idbPut<Session>(db, 'sessions', session);
}

export async function deleteSession(id: string): Promise<void> {
  const db = await getDb();
  await idbDelete(db, 'sessions', id);
}
