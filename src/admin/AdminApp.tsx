import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { LogoFull } from '../components/Logo/Logo';
import { GoogleIcon } from '../access/GateScreens';
import { consumeRedirectError, signInWithGoogle, signOut } from '../access/auth';
import { useAdminAuth } from './data';
import { Dashboard } from './Dashboard';
import '../access/AuthGate.css';

/**
 * Admin view (spec §6a, Phase 5). A separate page at /admin/, desktop layout,
 * profiles only. Access needs the `admin: true` custom claim
 * (scripts/set-admin.ts); the rules and Cloud Functions enforce it, this page
 * only reflects it.
 */
export default function AdminApp() {
  const { auth, recheck } = useAdminAuth();
  const [redirectError, setRedirectError] = useState<string | null>(null);

  useEffect(() => {
    consumeRedirectError().then(setRedirectError);
  }, []);

  switch (auth.kind) {
    case 'loading':
      return <Centered><span className="gate-spinner" aria-label="Loading" /></Centered>;
    case 'signed-out':
      return <SignIn redirectError={redirectError} />;
    case 'error':
      return (
        <Centered>
          <div className="gate-error" role="alert">{auth.message}</div>
          <button className="btn outline btn-sm" onClick={recheck}>Try again</button>
        </Centered>
      );
    case 'not-admin':
      return (
        <Centered>
          <div className="gate-panel">
            <span className="gate-title">This account is not an admin</span>
            <p className="gate-text">
              Admin access comes from a flag on your sign-in, not from the role in your profile.
              Set it with <code>npm run set-admin -- {auth.user.uid} --key &lt;service-account.json&gt;</code>,
              then check again.
            </p>
            {auth.user.email && <span className="gate-email">{auth.user.email}</span>}
          </div>
          <div className="gate-actions">
            <button className="btn outline btn-sm" onClick={recheck}>Check again</button>
            <button className="btn ghost btn-sm" onClick={() => signOut()}>Sign out</button>
          </div>
        </Centered>
      );
    case 'admin':
      return <Dashboard user={auth.user} />;
  }
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="gate-root">
      <div className="gate-step">
        <div>
          <LogoFull markSize={60} />
          <p className="gate-tagline">Admin</p>
        </div>
        {children}
      </div>
    </div>
  );
}

function SignIn({ redirectError }: { redirectError: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = busy ? null : error ?? redirectError;

  async function handle() {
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
    <Centered>
      <button className="gate-google" onClick={handle} disabled={busy}>
        {busy ? <span className="gate-spinner" aria-label="Signing in" /> : <GoogleIcon />}
        Continue with Google
      </button>
      {shown && <div className="gate-error" role="alert">{shown}</div>}
    </Centered>
  );
}
