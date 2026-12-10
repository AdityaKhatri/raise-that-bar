import { lazy, Suspense, useEffect, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { hideSplash } from '../lib/splash';
import { resolveMode, LEGACY_MODE_ENABLED, FIREBASE_CONFIGURED } from './mode';
import type { AppMode } from './mode';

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
  if (!gated) return <>{children}</>;

  return (
    <Suspense fallback={null}>
      <AuthGate legacy={mode === 'legacy'}>{children}</AuthGate>
    </Suspense>
  );
}
