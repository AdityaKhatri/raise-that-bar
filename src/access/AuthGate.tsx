import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useOnline } from '../hooks/useOnline';
import { hideSplash } from '../lib/splash';
import { consumeRedirectError, requestAccess } from './auth';
import { useAccess } from './useAccess';
import {
  SignInScreen, PendingScreen, DisabledScreen, LoadingScreen, ErrorScreen,
} from './GateScreens';
import { AccountSync } from './AccountSync';
import { InviteScreen } from './InviteScreen';
import { MyInvites } from './MyInvites';
import { getPendingInvite } from '../lib/invite';

interface Props {
  /** True when a legacy install is going through the claim flow (requestAccess source). */
  legacy: boolean;
  children: ReactNode;
}

/**
 * Account-mode gate (spec §6, handoff Phase 1). Lazy-loaded, so legacy
 * installs never download Firebase. Active, grace and read-only users see
 * the app (read-only: history visible, writes blocked); everyone else sees a
 * gate screen. Approval moves the user past the gate
 * live, through the profile snapshot.
 */
export default function AuthGate({ legacy, children }: Props) {
  const access = useAccess();
  const online = useOnline();
  const [redirectError, setRedirectError] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<{ uid: string; message: string } | null>(null);
  const requestedFor = useRef<string | null>(null);
  // An invite link opened on this device (stored by main.tsx), until it is used or dropped.
  const [invite, setInvite] = useState(getPendingInvite);

  const uid = access.user?.uid ?? null;
  const authReady = access.user !== undefined;

  useEffect(() => {
    consumeRedirectError().then(setRedirectError);
  }, []);

  useEffect(() => {
    if (authReady) hideSplash();
  }, [authReady]);

  // First sign-in: the server confirmed there is no profile, so create the pending one.
  useEffect(() => {
    // With an invite waiting, accepting it creates the profile instead.
    if (!uid || invite || !access.profileMissing || requestedFor.current === uid) return;
    requestedFor.current = uid;
    requestAccess(legacy)
      .catch((e: Error) => setRequestError({ uid, message: e.message }))
      // Only guards against duplicate calls in flight; if the profile goes missing again later, ask again.
      .finally(() => { requestedFor.current = null; });
  }, [uid, invite, access.profileMissing, legacy]);

  function retryRequest() {
    if (!uid) return;
    setRequestError(null);
    requestAccess(legacy).catch((e: Error) => setRequestError({ uid, message: e.message }));
  }

  if (!authReady) return null; // splash stays up while Firebase restores the session

  if (access.state === 'signed-out') return <SignInScreen redirectError={redirectError} invited={!!invite} />;

  if (access.error) return <ErrorScreen message={access.error} onRetry={() => window.location.reload()} />;

  if (invite) {
    return (
      <InviteScreen invite={invite} email={access.user?.email} profile={access.profile} onDone={() => setInvite(null)} />
    );
  }

  const currentRequestError = requestError && requestError.uid === uid ? requestError.message : null;
  if (!access.profile && currentRequestError) {
    return <ErrorScreen message={currentRequestError} onRetry={retryRequest} />;
  }

  if (!access.profile) return <LoadingScreen offline={!online} />;

  switch (access.state) {
    case 'active':
    case 'grace':
    case 'read-only':
      return <AccountSync access={access}>{children}</AccountSync>;
    case 'disabled':
      return <DisabledScreen email={access.user?.email} />;
    default:
      return (
        <PendingScreen email={access.user?.email}>
          <MyInvites onOpen={inviteId => setInvite({ inviteId })} />
        </PendingScreen>
      );
  }
}
