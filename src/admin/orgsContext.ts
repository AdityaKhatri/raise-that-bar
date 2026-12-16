import { createContext, useContext } from 'react';
import type { OrgsById } from './model';

/** Every organization, for badges and rows that depend on a member's org (ADR 0005). */
export const OrgsContext = createContext<OrgsById>(new Map());

export function useOrgsById(): OrgsById {
  return useContext(OrgsContext);
}
