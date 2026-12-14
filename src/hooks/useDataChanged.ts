import { useEffect, useRef } from 'react';
import { onDataChanged } from '../db/changes';

/**
 * Calls `cb` when account sync pulls changes into any of `stores` (made on
 * another device). Never fires in legacy mode.
 */
export function useDataChanged(stores: readonly string[], cb: () => void): void {
  const latest = useRef(cb);
  useEffect(() => { latest.current = cb; });
  const key = stores.join(',');
  useEffect(() => onDataChanged(key.split(','), () => latest.current()), [key]);
}
