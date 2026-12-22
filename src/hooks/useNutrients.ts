import { useEffect, useState } from 'react';
import { useAccount } from '../access/accountContext';
import { getPreferences } from '../db/meta';
import { getProfile } from '../db/profile';
import { visibleNutrients } from '../lib/nutrients';
import type { NutrientSet } from '../lib/nutrients';
import { useDataChanged } from './useDataChanged';

const CHANGED = 'rtb:nutrients-changed';

/** The user's own choice: the body profile's, else (older legacy installs) the preferences'. */
async function ownChoice(): Promise<NutrientSet | null> {
  const profile = await getProfile();
  if (profile.nutrients) return profile.nutrients;
  return (await getPreferences()).nutrients ?? null;
}

/**
 * The nutrients this user sees (docs/spec/nutrition.md §1): all four unless
 * hidden. A client's coaches choose theirs; everyone else chooses in Profile.
 */
export function useNutrients(): NutrientSet {
  const account = useAccount();
  const [own, setOwn] = useState<NutrientSet | null>(null);
  const [version, setVersion] = useState(0);
  useDataChanged(['profile'], () => setVersion(v => v + 1));

  useEffect(() => {
    let live = true;
    const load = () => { void ownChoice().then(n => { if (live) setOwn(n); }); };
    load();
    window.addEventListener(CHANGED, load);
    return () => { live = false; window.removeEventListener(CHANGED, load); };
  }, [version]);

  return visibleNutrients(account?.profile, account?.org, own);
}

/** After saving `nutrients` on the body profile: every useNutrients reloads. */
export function nutrientsChanged(): void {
  window.dispatchEvent(new Event(CHANGED));
}
