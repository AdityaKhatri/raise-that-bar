import { useEffect, useState } from 'react';
import { ensureHistory } from '../sync/history';

/**
 * Makes sure this device holds every record of `stores` dated `from` or later
 * (account mode fetches older history on demand; legacy mode holds it all).
 * Pass null to skip. The data hooks reload through useDataChanged when records
 * arrive.
 */
export function useHistory(stores: readonly string[], from: string | null): { loading: boolean; error: string | null } {
  const key = from === null ? null : `${stores.join(',')}@${from}`;
  const [done, setDone] = useState<{ key: string; error: string | null } | null>(null);
  useEffect(() => {
    if (key === null || from === null) return;
    let cancelled = false;
    ensureHistory(key.slice(0, key.lastIndexOf('@')).split(','), from).then(
      () => { if (!cancelled) setDone({ key, error: null }); },
      (e: unknown) => {
        if (!cancelled) setDone({ key, error: e instanceof Error ? e.message : 'Could not load older history.' });
      },
    );
    return () => { cancelled = true; };
  }, [key, from]);
  const settled = key === null || done?.key === key;
  return { loading: !settled, error: settled && done?.key === key ? done.error : null };
}
