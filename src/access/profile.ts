import type { DocumentData } from 'firebase/firestore';
import type { AccessProfile, OrgDoc } from './types';

function plain(data: DocumentData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    out[k] = v && typeof v === 'object' && typeof (v as { toMillis?: unknown }).toMillis === 'function'
      ? (v as { toMillis(): number }).toMillis()
      : v;
  }
  return out;
}

/** Converts a `users/{uid}` doc to plain data: every Firestore Timestamp becomes epoch ms. */
export function toProfile(data: DocumentData): AccessProfile {
  return plain(data) as unknown as AccessProfile;
}

/** Converts an `orgs/{orgId}` doc to plain data (ADR 0005). */
export function toOrg(id: string, data: DocumentData): OrgDoc {
  const o = plain(data);
  return {
    contactName: '', contactEmail: '', contactPhone: '', logo: null, seatLimit: 0, coachLimit: 1,
    ...o, id,
  } as unknown as OrgDoc;
}
