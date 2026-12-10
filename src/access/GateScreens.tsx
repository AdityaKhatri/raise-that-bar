import { useState } from 'react';
import type { ReactNode } from 'react';
import { LogoFull } from '../components/Logo/Logo';
import { signInWithGoogle, signOut } from './auth';
import type { AccessProfile } from './types';
import './AuthGate.css';

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="gate-root">
      <div className="gate-step">
        <div>
          <LogoFull markSize={60} />
          <p className="gate-tagline">Strength training tracker</p>
        </div>
        {children}
      </div>
    </div>
  );
}

function SignOutButton() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn ghost btn-sm"
      disabled={busy}
      onClick={() => { setBusy(true); signOut().finally(() => setBusy(false)); }}
    >
      Sign out
    </button>
  );
}

export function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <polyline points="12 7 12 12 15 14" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function formatDate(ms: number | null | undefined): string | null {
  if (!ms) return null;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// ─── Screens ─────────────────────────────────────────────────────────────────

export function SignInScreen({ redirectError }: { redirectError: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shownError = busy ? null : error ?? redirectError;

  async function handleSignIn() {
    setError(null);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <button className="gate-google" onClick={handleSignIn} disabled={busy}>
        {busy ? <span className="gate-spinner" aria-label="Signing in" /> : <GoogleIcon />}
        Continue with Google
      </button>
      <p className="gate-note">New accounts are reviewed before they can log workouts.</p>
      {shownError && <div className="gate-error" role="alert">{shownError}</div>}
    </Shell>
  );
}

export function PendingScreen({ email }: { email: string | null | undefined }) {
  return (
    <Shell>
      <div className="gate-panel">
        <div className="gate-panel__icon"><ClockIcon /></div>
        <span className="gate-title">Your account is awaiting approval</span>
        <p className="gate-text">This screen moves on by itself once you're approved. You can close the app and come back later.</p>
        {email && <span className="gate-email">{email}</span>}
      </div>
      <div className="gate-actions"><SignOutButton /></div>
    </Shell>
  );
}

export function DisabledScreen({ email }: { email: string | null | undefined }) {
  return (
    <Shell>
      <div className="gate-panel">
        <div className="gate-panel__icon gate-panel__icon--muted"><LockIcon /></div>
        <span className="gate-title">This account is disabled</span>
        <p className="gate-text">Contact Raise That Bar if you think this is a mistake.</p>
        {email && <span className="gate-email">{email}</span>}
      </div>
      <div className="gate-actions"><SignOutButton /></div>
    </Shell>
  );
}

/** Placeholder until the read-only app lands in Phase 3. */
export function ExpiredScreen({ profile }: { profile: AccessProfile | null }) {
  const isTrainee = profile?.role === 'trainee';
  const ownExpiry = formatDate(profile?.expiresAt);
  return (
    <Shell>
      <div className="gate-panel">
        <div className="gate-panel__icon gate-panel__icon--muted"><ClockIcon /></div>
        <span className="gate-title">Your access has expired</span>
        <p className="gate-text">
          {isTrainee
            ? `Your access through ${profile?.trainerName || 'your trainer'} has ended. Ask your trainer to renew it.`
            : 'Renew your subscription to keep logging. Your history is safe.'}
        </p>
        {!isTrainee && ownExpiry && <span className="gate-email">Expired {ownExpiry}</span>}
        <p className="gate-note">Read-only access to your history is coming soon.</p>
      </div>
      <div className="gate-actions"><SignOutButton /></div>
    </Shell>
  );
}

export function LoadingScreen({ offline }: { offline: boolean }) {
  return (
    <Shell>
      <div className="gate-panel">
        <span className="gate-spinner" aria-label="Loading" />
        <span className="gate-title">Checking your account</span>
        {offline && <p className="gate-text">You're offline. Connect to the internet to finish signing in.</p>}
      </div>
      <div className="gate-actions"><SignOutButton /></div>
    </Shell>
  );
}

export function ErrorScreen({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Shell>
      <div className="gate-error" role="alert">{message}</div>
      <div className="gate-actions">
        {onRetry && <button className="btn outline btn-sm" onClick={onRetry}>Try again</button>}
        <SignOutButton />
      </div>
    </Shell>
  );
}
