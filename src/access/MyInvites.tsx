import { useEffect, useState } from 'react';
import { listMyInvites } from './invites';
import type { MyInvite } from './invites';

function what(i: MyInvite): string {
  if (i.role === 'personal') return 'to train on your own';
  const team = i.orgName ?? 'their team';
  return i.role === 'trainer' ? `to coach with ${team}` : `to train with ${team}`;
}

/**
 * Invites sent to this account's email (spec §3, listMyInvites): for someone
 * who never got the link or lost it. Opening one shows the usual accept screen.
 */
export function MyInvites({ onOpen }: { onOpen: (inviteId: string) => void }) {
  const [invites, setInvites] = useState<MyInvite[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Quietly empty on failure: the pending screen still works without the list.
    listMyInvites().then(
      list => { if (!cancelled) setInvites(list); },
      () => { if (!cancelled) setInvites([]); },
    );
    return () => { cancelled = true; };
  }, []);

  if (!invites || invites.length === 0) return null;

  return (
    <div className="gate-panel gate-invites">
      <span className="gate-title">{invites.length === 1 ? 'You have an invite' : `You have ${invites.length} invites`}</span>
      {invites.map(i => (
        <div key={i.inviteId} className="gate-invite">
          <div className="gate-invite__text">
            <span><strong>{i.inviterName}</strong> invited you {what(i)}</span>
            <span className="gate-note">
              Open until {new Date(i.linkExpiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
            </span>
          </div>
          <button className="btn primary btn-sm" onClick={() => onOpen(i.inviteId)}>Open</button>
        </div>
      ))}
    </div>
  );
}
