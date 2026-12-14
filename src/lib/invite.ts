// Invite links: `<origin>/#invite=<inviteId>.<token>` (spec §2, "invites").
// No Firebase here: main.tsx stores the link before the app decides its mode,
// and the token never leaves the fragment, so it is not sent to the host.

const STORAGE_KEY = 'rtb.pendingInvite';
const PREFIX = '#invite=';

export interface PendingInvite {
  inviteId: string;
  /** From a link. Absent for an invite picked from the in-app list (proof is the email it was sent to). */
  token?: string;
}

export function parseInviteFragment(hash: string): PendingInvite | null {
  if (!hash.startsWith(PREFIX)) return null;
  const m = /^([A-Za-z0-9]{10,40})\.([A-Za-z0-9_-]{20,100})$/.exec(hash.slice(PREFIX.length));
  return m ? { inviteId: m[1], token: m[2] } : null;
}

/** Moves an invite in the URL into storage (it survives the sign-in redirect) and cleans the URL. */
export function captureInviteFromUrl(): void {
  if (!window.location.hash.startsWith(PREFIX)) return;
  const invite = parseInviteFragment(window.location.hash);
  if (invite) localStorage.setItem(STORAGE_KEY, JSON.stringify(invite));
  history.replaceState(null, '', window.location.pathname + window.location.search);
}

export function getPendingInvite(): PendingInvite | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as PendingInvite | null;
    return v && typeof v.inviteId === 'string' && typeof v.token === 'string' ? v : null;
  } catch {
    return null;
  }
}

export function clearPendingInvite(): void {
  localStorage.removeItem(STORAGE_KEY);
}

/** The link to share. `base` is the app's root URL (defaults to this origin). */
export function buildInviteUrl(inviteId: string, token: string, base = window.location.origin): string {
  return `${base.replace(/\/$/, '')}/${PREFIX}${inviteId}.${token}`;
}
