import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Firestore } from 'firebase/firestore';
import { Topbar } from '../components/Topbar/Topbar';
import { useAccount } from '../access/accountContext';
import { useOnline } from '../hooks/useOnline';
import { adminFirestore } from '../lib/firebase';
import { THEME_PAIRS } from '../lib/theme';
import { errorMessage, OFFLINE_MESSAGE } from './data';
import { Dashboard } from './Dashboard';
import '../access/AuthGate.css';
import './admin.css';

/**
 * The admin view (ADR 0006, spec §6a): a lazy view opened from More by an
 * account whose profile has role 'admin' and status 'active'. Its reads go
 * through a memory-only Firestore, so nothing is stored on the device, and it
 * needs a connection. The rules and Cloud Functions enforce admin rights; this
 * view only reflects them.
 */
export default function AdminView() {
  const account = useAccount();
  const online = useOnline();
  const [attempt, setAttempt] = useState(0);
  const [conn, setConn] = useState<{ db: Firestore } | { error: string } | null>(null);
  const profile = account?.profile;
  const isAdmin = profile?.role === 'admin' && profile.status === 'active';

  useEffect(() => {
    if (!isAdmin || !online) return;
    let live = true;
    adminFirestore().then(
      db => { if (live) setConn({ db }); },
      e => { if (live) setConn({ error: errorMessage(e) }); },
    );
    return () => { live = false; };
  }, [isAdmin, online, attempt]);

  let body;
  if (!isAdmin) {
    body = (
      <State title="This account is not an admin">
        Admin access comes from your profile: <code>role</code> set to <code>admin</code> and <code>status</code> to <code>active</code>.
      </State>
    );
  } else if (conn && 'db' in conn) {
    body = (
      <>
        {!online && <div className="adm-offline" role="status">{OFFLINE_MESSAGE} What is shown may be out of date.</div>}
        <Dashboard db={conn.db} />
      </>
    );
  } else if (!online) {
    body = <State title="You're offline">The admin view loads everything fresh and keeps nothing on this device. Reconnect to open it.</State>;
  } else if (conn && 'error' in conn) {
    body = (
      <State title="Couldn't open the admin view">
        {conn.error}
        <button className="btn outline btn-sm" onClick={() => { setConn(null); setAttempt(a => a + 1); }}>Try again</button>
      </State>
    );
  } else {
    body = <State><span className="gate-spinner" aria-label="Connecting" /></State>;
  }

  return (
    <div className="adm" style={{ colorScheme: themeScheme() }}>
      <Topbar title="Admin" />
      {body}
    </div>
  );
}

/** Light or dark, from the app's theme: native date pickers and selects follow it. */
function themeScheme(): 'light' | 'dark' {
  const key = Array.from(document.documentElement.classList).find(c => c.startsWith('theme-'))?.slice('theme-'.length);
  return THEME_PAIRS.some(p => p.light.key === key) ? 'light' : 'dark';
}

function State({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="adm-state" role="status">
      {title && <span className="adm-state__title">{title}</span>}
      {children}
    </div>
  );
}
