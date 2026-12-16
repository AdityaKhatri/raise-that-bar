import { useEffect, useState } from 'react';
import { clearPendingInvite } from '../lib/invite';
import type { PendingInvite } from '../lib/invite';
import { Shell, SignOutButton } from './GateScreens';
import { acceptInvite, declineInvite, previewInvite } from './invites';
import type { InvitePreview } from './invites';
import type { AccessProfile, Modules } from './types';
import { OrgLogo } from '../components/OrgLogo/OrgLogo';

interface Props {
  invite: PendingInvite;
  email: string | null | undefined;
  /** The caller's current profile, if any: an existing trainer link changes the wording. */
  profile: AccessProfile | null;
  /** The invite is finished with (accepted, declined or unusable). */
  onDone: () => void;
}

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; preview: InvitePreview }
  | { kind: 'error'; message: string };

/** Accept screen for an invite link (spec §3: previewInvite, acceptInvite, declineInvite). */
export function InviteScreen({ invite, email, profile, onDone }: Props) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    previewInvite(invite).then(
      preview => { if (!cancelled) setLoad({ kind: 'ready', preview }); },
      (e: Error) => { if (!cancelled) setLoad({ kind: 'error', message: e.message }); },
    );
    return () => { cancelled = true; };
  }, [invite]);

  function finish() {
    clearPendingInvite();
    onDone();
  }

  async function act(kind: 'accept' | 'decline') {
    setBusy(kind);
    setActionError(null);
    try {
      if (kind === 'accept') await acceptInvite(invite);
      else await declineInvite(invite);
      finish();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      setBusy(null);
    }
  }

  if (load.kind === 'loading') {
    return (
      <Shell>
        <div className="gate-panel">
          <span className="gate-spinner" aria-label="Loading" />
          <span className="gate-title">Opening your invite</span>
        </div>
      </Shell>
    );
  }

  if (load.kind === 'error') {
    return (
      <Shell>
        <div className="gate-panel">
          <span className="gate-title">This invite can't be used</span>
          <p className="gate-text">{load.message}</p>
        </div>
        <div className="gate-actions">
          <button className="btn primary btn-sm" onClick={finish}>Continue</button>
          <SignOutButton />
        </div>
      </Shell>
    );
  }

  const p = load.preview;
  return (
    <Shell>
      <div className="gate-panel">
        {p.orgName && (
          <div className="gate-org">
            <OrgLogo org={{ name: p.orgName, logo: p.orgLogo }} size={48} />
            <span className="gate-org__name">{p.orgName}</span>
          </div>
        )}
        <span className="gate-title">{headline(p)}</span>
        <p className="gate-text">{details(p)}</p>
        <ul className="gate-facts">
          <li>{p.role === 'trainer' ? 'Team subscription' : 'Access'} until {formatDate(p.accessExpiresAt)}</li>
          <li>{modulesText(p.modules)}</li>
        </ul>
        {p.role === 'trainee' && (
          <p className="gate-note">
            The coaches of {p.orgName ?? 'the team'} will be able to see your workouts, meals and body data while you train with them.
          </p>
        )}
        {p.role === 'trainer' && (
          <p className="gate-note">
            You will see and coach every client of {p.orgName ?? 'the team'}{p.orgRole === 'manager' ? ', and manage the team and its coaches' : ''}.
          </p>
        )}
        {profile?.status === 'active' && p.role !== 'trainee' && (
          <p className="gate-note">This replaces your current plan.</p>
        )}
        {email && <span className="gate-email">Accepting as {email}</span>}
      </div>
      {actionError && <div className="gate-error" role="alert">{actionError}</div>}
      <div className="gate-actions">
        <button className="btn primary btn-sm" onClick={() => act('accept')} disabled={busy !== null}>
          {busy === 'accept' ? 'Accepting…' : 'Accept invite'}
        </button>
        <button className="btn outline btn-sm" onClick={() => act('decline')} disabled={busy !== null}>
          {busy === 'decline' ? 'Declining…' : 'Decline'}
        </button>
        <SignOutButton />
      </div>
    </Shell>
  );
}

function headline(p: InvitePreview): string {
  switch (p.role) {
    case 'trainee': return `${p.inviterName} invited you to train with ${p.orgName ?? 'them'}`;
    case 'trainer': return `You are invited to join ${p.orgName ?? 'a team'} as a ${p.orgRole === 'manager' ? 'manager' : 'coach'}`;
    default: return 'You are invited to Raise That Bar';
  }
}

function details(p: InvitePreview): string {
  switch (p.role) {
    case 'trainee': return 'Accept to start logging. Your coaches can follow your progress and plan with you.';
    case 'trainer': return `${p.inviterName} invited you to coach clients on Raise That Bar.`;
    default: return `${p.inviterName} invited you. Accept to start logging straight away.`;
  }
}

function modulesText(m: Modules): string {
  const on = [m.workout && 'Workouts', m.nutrition && 'Nutrition'].filter(Boolean);
  return on.length ? on.join(' and ') : 'No modules';
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
