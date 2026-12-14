import { useCallback, useEffect, useState } from 'react';
import { getAllSessionComments } from '../db/sessionComments';
import type { SessionComment } from '../types';
import { useDataChanged } from './useDataChanged';

/** The trainer's comments, by session id, oldest first. Always empty in legacy mode. */
export function useSessionComments(): Map<string, SessionComment[]> {
  const [bySession, setBySession] = useState<Map<string, SessionComment[]>>(new Map());
  const load = useCallback(() => {
    getAllSessionComments().then(all => {
      const m = new Map<string, SessionComment[]>();
      for (const c of [...all].sort((a, b) => a.createdAt - b.createdAt)) {
        m.set(c.sessionId, [...(m.get(c.sessionId) ?? []), c]);
      }
      setBySession(m);
    });
  }, []);
  useEffect(load, [load]);
  useDataChanged(['sessionComments'], load);
  return bySession;
}
