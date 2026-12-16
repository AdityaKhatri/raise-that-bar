import { useEffect, useState } from 'react';
import { useAccount } from '../access/accountContext';
import { getPreferences, setPreferences } from '../db/meta';
import { DEFAULT_NUTRIENTS, visibleNutrients } from '../lib/nutrients';
import type { NutrientSet } from '../lib/nutrients';

const CHANGED = 'rtb:nutrients-changed';

/**
 * The nutrients this user sees (docs/spec/nutrition.md §1). Account mode: the
 * profile's set, else the org's, else the default. Legacy mode: the user's own
 * choice in Profile (meta.preferences.nutrients).
 */
export function useNutrients(): NutrientSet {
  const account = useAccount();
  const [legacy, setLegacy] = useState<NutrientSet>(DEFAULT_NUTRIENTS);

  useEffect(() => {
    if (account) return;
    const load = () => { getPreferences().then(p => setLegacy({ ...DEFAULT_NUTRIENTS, ...(p.nutrients ?? {}) })); };
    load();
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [account]);

  return account ? visibleNutrients(account.profile, account.org) : legacy;
}

/** Legacy mode: save the user's choice. */
export async function saveLegacyNutrients(nutrients: NutrientSet): Promise<void> {
  const prefs = await getPreferences();
  await setPreferences({ ...prefs, nutrients });
  window.dispatchEvent(new Event(CHANGED));
}
