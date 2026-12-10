import type { DocumentData } from 'firebase/firestore';
import type { AccessProfile } from './types';

/** Converts a `users/{uid}` doc to plain data: every Firestore Timestamp becomes epoch ms. */
export function toProfile(data: DocumentData): AccessProfile {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    out[k] = v && typeof v === 'object' && typeof (v as { toMillis?: unknown }).toMillis === 'function'
      ? (v as { toMillis(): number }).toMillis()
      : v;
  }
  return out as unknown as AccessProfile;
}
