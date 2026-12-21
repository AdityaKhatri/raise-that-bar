import type { Modules, NutrientSet, Org, Profile } from '../types.js';
import { DEFAULT_NUTRIENTS } from '../validate.js';

// Who gets reminders (docs/spec/notifications.md §4): users who can write their
// nutrition logs. Mirrors canWrite / moduleOn in firestore.rules, as
// computeAccess (src/access/computeAccess.ts) does for the app.

/** Personal users and clients keep writing 7 days after access ends; a free trial and coaches don't. */
const GRACE_MS = 7 * 24 * 60 * 60 * 1000;

const ms = (t: { toMillis(): number } | null | undefined) => (t ? t.toMillis() : null);

/** True when the user can write and has the nutrition module, as the rules decide. */
export function canLogNutrition(profile: Profile | null, org: Org | null, now: number): boolean {
  if (!profile || profile.status !== 'active') return false;
  const own = ms(profile.expiresAt);
  const nutrition = (m: Modules | undefined) => m?.nutrition === true;
  switch (profile.role) {
    case 'admin':
      return nutrition(profile.modules);
    case 'personal':
      return own !== null && now < own + (profile.trial === true ? 0 : GRACE_MS) && nutrition(profile.modules);
    case 'trainer':
      return !!profile.orgId && !!org && org.status === 'active' && now < org.expiresAt.toMillis() && nutrition(profile.modules);
    case 'trainee': {
      if (own === null || !profile.orgId || !org || org.status !== 'active') return false;
      return now < Math.min(own, org.expiresAt.toMillis()) + GRACE_MS
        && nutrition(profile.modules) && nutrition(org.planModules);
    }
    default:
      return false;
  }
}

/** visibleNutrients in src/lib/nutrients.ts: the profile's, else the org's, else the default. */
export function visibleNutrients(profile: Profile | null, org: Org | null): NutrientSet {
  return { ...DEFAULT_NUTRIENTS, ...(org?.nutrients ?? {}), ...(profile?.nutrients ?? {}) };
}
