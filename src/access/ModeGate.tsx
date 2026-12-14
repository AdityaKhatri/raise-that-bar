import { lazy, Suspense, useEffect, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { hideSplash } from '../lib/splash';
import { resolveMode, LEGACY_MODE_ENABLED, FIREBASE_CONFIGURED } from './mode';
import type { AppMode } from './mode';
import { clearPendingInvite, getPendingInvite } from '../lib/invite';

/** Shown if the gate chunk can't be fetched (e.g. first account-mode launch while offline). */
function GateLoadError() {
  useEffect(() => { hideSplash(); }, []);
  return (
    <div style={{
      position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', gap: 16,
      alignItems: 'center', justifyContent: 'center', padding: 24, background: 'var(--bg)',
      color: 'var(--fg-dim)', fontFamily: 'var(--body)', fontSize: 14, textAlign: 'center',
    }}>
      <p>Couldn't load sign-in. Check your connection.</p>
      <button className="btn outline btn-sm" onClick={() => window.location.reload()}>Try again</button>
    </div>
  );
}

const AuthGate = lazy<ComponentType<{ legacy: boolean; children: ReactNode }>>(() =>
  import('./AuthGate').catch(() => ({ default: GateLoadError })),
);

/**
 * Decides legacy vs account mode before the app renders (spec §6).
 * Legacy: the app exactly as before. Account: the sign-in gate.
 */
export function ModeGate({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<AppMode | null>(null);

  useEffect(() => {
    // If IndexedDB can't be read, fall back to today's behaviour.
    resolveMode().then(setMode, () => setMode('legacy'));
  }, []);

  if (mode === null) return null; // splash stays up

  const gated = FIREBASE_CONFIGURED && (mode === 'account' || !LEGACY_MODE_ENABLED);
  if (!gated) return <>{children}<LegacyInviteNotice /></>;

  return (
    <Suspense fallback={null}>
      <AuthGate legacy={mode === 'legacy'}>{children}</AuthGate>
    </Suspense>
  );
}

/**
 * An invite opened on an install that runs without an account (legacy mode).
 * Accepting needs this device's data moved to an account, which comes with
 * the legacy migration (spec §7, Phase 8), so the invite is only explained.
 */
function LegacyInviteNotice() {
  const [shown, setShown] = useState(() => FIREBASE_CONFIGURED && getPendingInvite() !== null);
  if (!shown) return null;
  return (
    <div role="status" style={{
      position: 'fixed', left: 12, right: 12, top: 'calc(var(--safe-top, 0px) + 8px)', zIndex: 450,
      display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', borderRadius: 10,
      background: 'var(--surface)', border: '1px solid var(--line)', color: 'var(--fg)',
      fontFamily: 'var(--body)', fontSize: 13, lineHeight: 1.4, boxShadow: '0 6px 20px rgba(0,0,0,0.25)',
    }}>
      <span style={{ flex: 1 }}>
        You opened an invite, but this device uses the app without an account. Open the link in a browser
        where you haven't used the app yet to accept it. Moving this device's data to an account is coming soon.
      </span>
      <button
        aria-label="Dismiss"
        onClick={() => { clearPendingInvite(); setShown(false); }}
        style={{ background: 'none', border: 'none', color: 'var(--fg-dim)', fontSize: 18, cursor: 'pointer' }}
      >×</button>
    </div>
  );
}
