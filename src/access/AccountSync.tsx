import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { firebase } from '../lib/firebase';
import { hideSplash } from '../lib/splash';
import { getDb, idbGetAll } from '../db/connection';
import { onWriteBlocked, setWriteGuard } from '../db/changes';
import { getOnboardingDone, setOnboardingDone } from '../db/meta';
import { FirestoreSync, claimLocalData } from '../sync/firestoreSync';
import type { SyncStatus } from '../sync/firestoreSync';
import { STORE_SPECS, specFor, syncs, writeBlockReason } from '../sync/stores';
import { AccountContext } from './accountContext';
import type { AccountInfo } from './accountContext';
import { ErrorScreen, SyncingScreen } from './GateScreens';
import type { AccessResult } from './useAccess';
import './AccountSync.css';

/** How long the first launch waits for the server before showing local data. */
const READY_TIMEOUT_MS = 8000;

interface Props {
  access: AccessResult;
  children: ReactNode;
}

/**
 * Account mode, signed in with a usable profile (active, grace or read-only):
 * runs Firestore sync for this user, blocks writes the account may not make,
 * and tells the app what it may show (spec "FirestoreSync design").
 */
export function AccountSync({ access, children }: Props) {
  const uid = access.user!.uid;
  const { canWrite, modules, state, profile } = access;
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ uid: string; message: string } | null>(null);
  const [status, setStatus] = useState<SyncStatus>({ ready: false, unsynced: 0, error: null });
  const syncRef = useRef<FirestoreSync | null>(null);
  const ready = readyFor === uid;

  // Start sync for this user; show the app once the first server snapshot is in
  // (or after a timeout / straight away when offline, with what is stored here).
  useEffect(() => {
    let cancelled = false;
    let sync: FirestoreSync | null = null;
    (async () => {
      await claimLocalData(uid);
      if (cancelled) return;
      sync = new FirestoreSync(firebase().db, uid);
      syncRef.current = sync;
      sync.subscribe(setStatus);
      sync.start();
      const wait = navigator.onLine ? READY_TIMEOUT_MS : 0;
      await Promise.race([sync.ready, new Promise(r => setTimeout(r, wait))]);
      if (cancelled) return;
      await adoptOnboarding();
      if (!cancelled) setReadyFor(uid);
    })().catch((e: unknown) => {
      if (!cancelled) setFailure({ uid, message: e instanceof Error ? e.message : String(e) });
    });
    return () => {
      cancelled = true;
      sync?.stop();
      if (syncRef.current === sync) syncRef.current = null;
    };
  }, [uid]);

  useEffect(() => { hideSplash(); }, []);

  // Block writes the rules would refuse, before they reach IndexedDB.
  const { workout, nutrition } = modules;
  const targetsSetBy = profile?.targetsSetBy;
  useEffect(() => {
    const current = { canWrite, modules: { workout, nutrition }, targetsSetBy };
    setWriteGuard((store, records) => {
      const spec = specFor(store);
      if (!spec) return null;
      // e.g. a library import into `exercises`: nothing in it syncs.
      if (spec.include && !records.some(r => syncs(spec, r))) return null;
      return writeBlockReason(spec, current);
    });
    return () => setWriteGuard(null);
  }, [canWrite, workout, nutrition, targetsSetBy]);

  // Access may allow refused changes now.
  useEffect(() => {
    if (ready && canWrite) void syncRef.current?.retryOutbox();
  }, [ready, canWrite, workout, nutrition]);

  const info = useMemo<AccountInfo>(() => ({
    uid, state, canWrite, modules: { workout, nutrition }, profile,
    unsynced: status.unsynced, syncError: status.error,
  }), [uid, state, canWrite, workout, nutrition, profile, status.unsynced, status.error]);

  if (failure && failure.uid === uid) {
    return <ErrorScreen message={failure.message} onRetry={() => window.location.reload()} />;
  }
  if (!ready) return <SyncingScreen />;

  return (
    <AccountContext.Provider value={info}>
      {children}
      <AccountBanners info={info} />
    </AccountContext.Provider>
  );
}

/** A second device starts with this user's data but no local onboarding flag. */
async function adoptOnboarding(): Promise<void> {
  if (await getOnboardingDone()) return;
  const db = await getDb();
  for (const spec of STORE_SPECS) {
    const records = await idbGetAll<Record<string, unknown>>(db, spec.store);
    if (records.some(r => syncs(spec, r))) {
      await setOnboardingDone();
      return;
    }
  }
}

// ─── Banners ─────────────────────────────────────────────────────────────────

function AccountBanners({ info }: { info: AccountInfo }) {
  const [blocked, setBlocked] = useState<string | null>(null);
  const [readOnlyDismissed, setReadOnlyDismissed] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onWriteBlocked(message => {
      setBlocked(message);
      clearTimeout(timer);
      timer = setTimeout(() => setBlocked(null), 5000);
    });
    return () => { off(); clearTimeout(timer); };
  }, []);

  // A blocked write is the app trying to save; don't leave it as an unhandled error.
  useEffect(() => {
    const handler = (e: PromiseRejectionEvent) => {
      if (e.reason instanceof Error && e.reason.name === 'WriteBlockedError') e.preventDefault();
    };
    window.addEventListener('unhandledrejection', handler);
    return () => window.removeEventListener('unhandledrejection', handler);
  }, []);

  const readOnly = info.state === 'read-only';
  const items: { key: string; text: string; tone: 'warn' | 'info'; onClose?: () => void }[] = [];
  if (blocked) items.push({ key: 'blocked', text: blocked, tone: 'warn', onClose: () => setBlocked(null) });
  else if (readOnly && !readOnlyDismissed) {
    items.push({ key: 'ro', text: readOnlyText(info), tone: 'info', onClose: () => setReadOnlyDismissed(true) });
  }
  if (info.unsynced > 0) {
    items.push({
      key: 'unsynced', tone: 'warn',
      text: `${info.unsynced} ${info.unsynced === 1 ? 'change is' : 'changes are'} saved on this device but not synced. They will sync when your access allows it.`,
    });
  }
  if (items.length === 0) return null;

  return (
    <div className="acct-banners" role="status">
      {items.map(i => (
        <div key={i.key} className={`acct-banner acct-banner--${i.tone}`}>
          <span>{i.text}</span>
          {i.onClose && (
            <button className="acct-banner__close" aria-label="Dismiss" onClick={i.onClose}>×</button>
          )}
        </div>
      ))}
    </div>
  );
}

function readOnlyText(info: AccountInfo): string {
  const p = info.profile;
  if (p?.role === 'trainee') {
    return `Read-only: your access through ${p.trainerName || 'your trainer'} has ended. Ask your trainer to renew it. Your history stays visible.`;
  }
  return 'Read-only: your access has ended. Renew to keep logging. Your history stays visible.';
}
