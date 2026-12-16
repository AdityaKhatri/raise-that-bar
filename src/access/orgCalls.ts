import { httpsCallable } from 'firebase/functions';
import { firebase } from '../lib/firebase';
import type { NutrientSet } from '../lib/nutrients';
import { inviteErrorMessage } from './invites';
import type { Modules, OrgDoc, OrgRole } from './types';

// Callables for organizations (ADR 0005, spec §3): the manager's (the admin
// passes `orgId`), a coach's own, and the admin's. Firebase is imported here,
// so only the trainer chunk and the admin page load it.

async function call<T>(name: string, data: unknown): Promise<T> {
  try {
    return (await httpsCallable<unknown, T>(firebase().functions, name)(data)).data;
  } catch (e) {
    throw new Error(inviteErrorMessage(e), { cause: e });
  }
}

export interface OrgEdit {
  name?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  /** data:image/... URL, or null to remove the logo. */
  logo?: string | null;
}

export const orgUpdate = (data: OrgEdit & { orgId?: string }) => call<{ org: OrgDoc }>('orgUpdate', data);
export const orgSetCoachRole = (data: { uid: string; orgRole: OrgRole; orgId?: string }) => call<{ ok: true }>('orgSetCoachRole', data);
export const orgRemoveCoach = (data: { uid: string; orgId?: string }) => call<{ ok: true }>('orgRemoveCoach', data);
export const leaveOrg = () => call<{ ok: true }>('leaveOrg', {});
export const trainerSetLeadCoach = (data: { uid: string; coachUid: string | null }) => call<{ ok: true }>('trainerSetLeadCoach', data);

export interface NewOrgFields {
  name: string;
  expiresAt: number;
  planModules: Modules;
  seatLimit: number;
  coachLimit: number;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  /** What the org's clients see next to calories, unless a coach sets theirs (docs/spec/nutrition.md §1). */
  nutrients?: NutrientSet;
}

export const adminCreateOrg = (data: NewOrgFields) => call<{ orgId: string }>('adminCreateOrg', data);
export const adminUpdateOrg = (data: { orgId: string; status?: 'active' | 'disabled' } & Partial<NewOrgFields> & OrgEdit) =>
  call<{ org: OrgDoc; clientsUpdated: number }>('adminUpdateOrg', data);
export const adminCloseOrg = (orgId: string) =>
  call<{ coachesConverted: number; clientsConverted: number; invitesRevoked: number }>('adminCloseOrg', { orgId });
export const adminMigrateOrgs = () =>
  call<{ orgsCreated: number; coachesMoved: number; clientsMoved: number; invitesUpdated: number; invitesRevoked: number }>('adminMigrateOrgs', {});

// ─── Logo ────────────────────────────────────────────────────────────────────

/** Longest side of a logo, in pixels. */
export const LOGO_SIZE = 256;
/** The callable refuses longer data URLs (functions/src/validate.ts MAX_LOGO_CHARS). */
const MAX_LOGO_CHARS = 150_000;

/**
 * An image file as a small square logo: cropped to the centre square, resized
 * to LOGO_SIZE, as WebP (PNG where WebP is not supported), lowering quality
 * until it fits.
 */
export async function logoFromFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Pick an image file.');
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(LOGO_SIZE, side);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not read the image.');
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const q of [0.9, 0.8, 0.65, 0.5]) {
    const url = canvas.toDataURL('image/webp', q);
    const ok = url.startsWith('data:image/webp') ? url : canvas.toDataURL('image/png');
    if (ok.length <= MAX_LOGO_CHARS) return ok;
  }
  throw new Error('That image is too detailed for a logo. Try a simpler one.');
}
