// Which part of each dated store's history this device holds, and fetching
// older docs when a view needs them (account mode; docs/spec/subscriptions.md,
// "Change-only sync"). No Firebase here, so views can import it: in legacy
// mode there is no fetcher and the device holds everything.
//
// A new device first pulls only the last WINDOW_DAYS days of sessions, food
// logs, plan days and planned workouts (the newest 60 bodyweights). The sync
// engine records, per store, the oldest date it holds every doc from
// ('' = all). ensureHistory(stores, from) fetches what is missing before it.

import { getMeta } from '../db/meta';
import { STORE_SPECS } from './stores';

export const HISTORY_KEY = 'syncHistoryFrom';

/** Fetches a store's docs dated from `from` up to what the device already holds. */
type Fetcher = (store: string, from: string) => Promise<void>;

let fetcher: Fetcher | null = null;
let chain: Promise<void> = Promise.resolve();

/** Set by the account-mode sync engine while it runs. */
export function setHistoryFetcher(f: Fetcher | null): void {
  fetcher = f;
}

/** The oldest date this device holds every doc of `store` from; '' = all of them. */
export async function historyFrom(store: string): Promise<string> {
  const all = await getMeta<Record<string, string>>(HISTORY_KEY);
  return all?.[store] ?? '';
}

/**
 * Makes sure the device holds every doc of `stores` dated `from` or later
 * ('' = all history). Resolves at once when it already does, or in legacy
 * mode. The views showing the stores reload through useDataChanged.
 * Calls run one at a time.
 */
export function ensureHistory(stores: readonly string[], from: string): Promise<void> {
  const run = chain.then(async () => {
    const f = fetcher;
    if (!f) return;
    for (const store of stores) await f(store, from);
  });
  chain = run.catch(() => undefined);
  return run;
}

/** Every dated store's whole history (e.g. before exporting a backup). */
export function ensureAllHistory(): Promise<void> {
  return ensureHistory(STORE_SPECS.filter(s => s.window).map(s => s.store), '');
}
