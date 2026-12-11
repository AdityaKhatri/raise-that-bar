// How users reach the person who runs Raise That Bar (to start or renew access).
// VITE_CONTACT_EMAIL is set at build time; without it the app says "contact us"
// and shows no address.

export const CONTACT_EMAIL = ((import.meta.env.VITE_CONTACT_EMAIL as string | undefined) ?? '').trim() || null;

export function contactMailto(email: string, subject = 'Raise That Bar access'): string {
  return `mailto:${email}?subject=${encodeURIComponent(subject)}`;
}
