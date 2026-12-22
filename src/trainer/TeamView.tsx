import { useState } from 'react';
import { buildInviteUrl } from '../lib/invite';
import { InviteLink } from '../components/InviteLink/InviteLink';
import { OrgLogo } from '../components/OrgLogo/OrgLogo';
import { emailFields, emailStatus, inviteState, looksLikeEmail, orgInviteCoach, trainerRevokeInvite, useOpenOrgInvites, useSentInvites } from '../access/invites';
import type { CreatedInvite, SentInvite } from '../access/invites';
import { leaveOrg, logoFromFile, orgRemoveCoach, orgSetCoachRole, orgUpdate } from '../access/orgCalls';
import type { OrgDoc, OrgRole } from '../access/types';
import { clientName } from './data';
import type { Client } from './data';
import { formatDay } from './model';
import type { Notice } from './ClientsView';

interface Props {
  org: OrgDoc;
  me: string;
  isManager: boolean;
  coaches: Client[];
  clientCount: number;
  canWrite: boolean;
  onNotice: (n: Notice) => void;
}

/**
 * The coach's organization (ADR 0005, spec §6a "Team"): its name, logo and
 * contact person, subscription and seats, and its coaches. Managers edit the
 * org, invite coaches, change their role and remove them; every coach can leave.
 */
export function TeamView({ org, me, isManager, coaches, clientCount, canWrite, onNotice }: Props) {
  const [now] = useState(() => Date.now());
  const open = useOpenOrgInvites(org.id, now);
  const managers = coaches.filter(c => c.orgRole === 'manager').length;
  const amOnlyManager = isManager && managers <= 1;

  return (
    <div className="cl-team">
      <section className="cl-card">
        <div className="cl-team__head">
          <OrgLogo org={org} size={56} />
          <div className="cl-team__who">
            <span className="cl-client__name">{org.name}</span>
            <span className="cl-item__meta">
              {org.status === 'active' ? `Subscription until ${formatDay(org.expiresAt - 1)}` : 'Not active'}
            </span>
          </div>
        </div>
        <div className="cl-team__seats">
          <span>Clients: {clientCount + (open?.clients ?? 0)} of {org.seatLimit}{open?.clients ? ` (${open.clients} invited)` : ''}</span>
          <span>Coaches: {coaches.length + (open?.coaches ?? 0)} of {org.coachLimit}{open?.coaches ? ` (${open.coaches} invited)` : ''}</span>
        </div>
        {(org.contactName || org.contactEmail || org.contactPhone) && (
          <span className="cl-item__meta">
            Clients contact {[org.contactName, org.contactEmail, org.contactPhone].filter(Boolean).join(' · ')} about their access.
          </span>
        )}
      </section>

      {isManager && <OrgDetailsCard org={org} canEdit={org.status !== 'closed'} onNotice={onNotice} />}

      <section className="cl-card">
        <div className="cl-card__title">Coaches</div>
        <div className="cl-team__coaches">
          {coaches.map(c => (
            <CoachRow
              key={c.uid}
              coach={c}
              me={me}
              isManager={isManager}
              lastManager={c.orgRole === 'manager' && managers <= 1}
              onNotice={onNotice}
            />
          ))}
        </div>
        {isManager && canWrite && (
          <CoachInvite org={org} full={coaches.length + (open?.coaches ?? 0) >= org.coachLimit} />
        )}
      </section>

      {isManager && <CoachInvites orgId={org.id} me={me} now={now} />}

      <LeaveCard org={org} onlyCoach={coaches.length <= 1} onlyManager={amOnlyManager} onNotice={onNotice} />
    </div>
  );
}

function OrgDetailsCard({ org, canEdit, onNotice }: { org: OrgDoc; canEdit: boolean; onNotice: (n: Notice) => void }) {
  const [name, setName] = useState(org.name);
  const [contactName, setContactName] = useState(org.contactName);
  const [contactEmail, setContactEmail] = useState(org.contactEmail);
  const [contactPhone, setContactPhone] = useState(org.contactPhone);
  const [logo, setLogo] = useState<string | null>(org.logo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changed = name.trim() !== org.name || contactName.trim() !== org.contactName
    || contactEmail.trim() !== org.contactEmail || contactPhone.trim() !== org.contactPhone || logo !== org.logo;
  const emailBad = contactEmail.trim() !== '' && !looksLikeEmail(contactEmail.trim());
  const nameBad = name.trim() === '';

  async function pickLogo(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      setLogo(await logoFromFile(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the image.');
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await orgUpdate({
        name: name.trim(), contactName: contactName.trim(), contactEmail: contactEmail.trim(), contactPhone: contactPhone.trim(),
        ...(logo !== org.logo ? { logo } : {}),
      });
      onNotice({ text: 'Saved the team details.' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="cl-card">
      <div className="cl-card__title">Team details</div>
      <div className="cl-team__logo-row">
        <OrgLogo org={{ name: name || org.name, logo }} size={64} />
        <div className="cl-row-inline">
          <label className={`btn outline btn-sm${canEdit ? '' : ' is-disabled'}`}>
            {logo ? 'Change logo' : 'Add logo'}
            <input type="file" accept="image/*" hidden disabled={!canEdit} onChange={e => void pickLogo(e.target.files?.[0])} />
          </label>
          {logo && <button className="btn ghost btn-sm" disabled={!canEdit} onClick={() => setLogo(null)}>Remove</button>}
        </div>
      </div>
      <span className="cl-item__meta">Shown to your clients. Square images work best; it is cropped to a square.</span>

      <label className="cl-field">
        <span className="cl-label">Team name</span>
        <input className="input" value={name} maxLength={80} disabled={!canEdit} onChange={e => setName(e.target.value)} />
      </label>
      <div className="cl-field">
        <span className="cl-label">Contact person</span>
        <span className="cl-item__meta">Clients are told to contact them when their access ends.</span>
        <input className="input" placeholder="Name" value={contactName} maxLength={80} disabled={!canEdit} onChange={e => setContactName(e.target.value)} aria-label="Contact name" />
        <input className="input" type="email" placeholder="Email" value={contactEmail} maxLength={254} disabled={!canEdit} onChange={e => setContactEmail(e.target.value)} aria-label="Contact email" />
        <input className="input" type="tel" placeholder="Phone (optional)" value={contactPhone} maxLength={40} disabled={!canEdit} onChange={e => setContactPhone(e.target.value)} aria-label="Contact phone" />
      </div>
      {emailBad && <div className="cl-hint cl-hint--error">That doesn't look like an email address.</div>}
      {error && <div className="cl-hint cl-hint--error">{error}</div>}
      <button className="btn btn-primary btn-sm" disabled={!canEdit || busy || !changed || emailBad || nameBad} onClick={save}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </section>
  );
}

function CoachRow({ coach, me, isManager, lastManager, onNotice }: {
  coach: Client;
  me: string;
  isManager: boolean;
  lastManager: boolean;
  onNotice: (n: Notice) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const manager = coach.orgRole === 'manager';
  const self = coach.uid === me;

  async function run(p: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await p();
      onNotice({ text: done });
      setConfirm(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const name = clientName(coach);
  return (
    <div className="cl-team__coach">
      <div className="cl-row__main">
        <span className="cl-row__name">{name}{self ? ' (you)' : ''}</span>
        <span className="cl-row__email">{coach.email}</span>
        {error && <span className="cl-hint cl-hint--error">{error}</span>}
      </div>
      <span className={`cl-badge cl-badge--${manager ? 'note' : 'ok'}`}>{manager ? 'Manager' : 'Coach'}</span>
      {isManager && !self && (
        confirm ? (
          <div className="cl-row-inline">
            <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => run(() => orgRemoveCoach({ uid: coach.uid }), `${name} has left the team.`)}>
              {busy ? 'Removing…' : 'Remove'}
            </button>
            <button className="btn ghost btn-sm" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
          </div>
        ) : (
          <div className="cl-row-inline">
            <button
              className="btn ghost btn-sm"
              disabled={busy || (manager && lastManager)}
              onClick={() => run(
                () => orgSetCoachRole({ uid: coach.uid, orgRole: (manager ? 'coach' : 'manager') as OrgRole }),
                manager ? `${name} is now a coach.` : `${name} is now a manager.`,
              )}
            >{manager ? 'Make coach' : 'Make manager'}</button>
            <button className="btn ghost btn-sm" disabled={busy || lastManager} onClick={() => setConfirm(true)}>Remove…</button>
          </div>
        )
      )}
    </div>
  );
}

function CoachInvite({ org, full }: { org: OrgDoc; full: boolean }) {
  const [role, setRole] = useState<OrgRole>('coach');
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const hint = email.trim();
  const emailBad = hint !== '' && !looksLikeEmail(hint);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      setCreated(await orgInviteCoach({ orgRole: role, ...emailFields(hint) }));
      setSentTo(hint);
      setEmail('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the invite.');
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return <InviteLink url={buildInviteUrl(created.inviteId, created.token)} expiresAt={created.linkExpiresAt} onDone={() => setCreated(null)}
      {...emailStatus(created, sentTo)} />;
  }
  if (full) {
    return <span className="cl-item__meta">All {org.coachLimit} coach seats are in use. Ask the admin for more.</span>;
  }
  return (
    <div className="cl-field">
      <span className="cl-label">Invite a coach</span>
      <div className="cl-row-inline">
        <select className="input cl-select" value={role} onChange={e => setRole(e.target.value as OrgRole)} aria-label="Role">
          <option value="coach">As a coach</option>
          <option value="manager">As a manager</option>
        </select>
        <input
          className="input"
          type="email"
          placeholder="Their Google email (optional)"
          value={email}
          onChange={e => setEmail(e.target.value)}
          aria-label="Their Google email (optional)"
        />
      </div>
      {emailBad && <div className="cl-hint cl-hint--error">That doesn't look like an email address.</div>}
      {error && <div className="cl-hint cl-hint--error">{error}</div>}
      <button className="btn btn-primary btn-sm" disabled={busy || emailBad} onClick={create}>
        {busy ? 'Creating…' : 'Create invite link'}
      </button>
      <span className="cl-item__meta">Coaches see and coach every client of the team. Managers also edit the team and its coaches. With an email, we email them the invite too.</span>
    </div>
  );
}

/** The org's coach invites (open first), with Revoke for open ones. */
function CoachInvites({ orgId, me, now }: { orgId: string; me: string; now: number }) {
  const sent = useSentInvites({ orgId });
  const invites = sent.items.filter(i => i.role === 'trainer');
  if (!sent.loaded || invites.length === 0) return null;
  return (
    <section className="cl-card">
      <div className="cl-card__title">Coach invites</div>
      {invites.map(i => <CoachInviteRow key={i.id} invite={i} me={me} now={now} />)}
      {sent.more && (
        <button className="btn ghost btn-sm" disabled={sent.loadingMore} onClick={sent.loadMore}>
          {sent.loadingMore ? 'Loading…' : 'Show older invites'}
        </button>
      )}
    </section>
  );
}

function CoachInviteRow({ invite, me, now }: { invite: SentInvite; me: string; now: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = inviteState(invite, now);
  const label = state === 'accepted' ? invite.acceptedEmail ?? 'Accepted'
    : state === 'open' ? `Open invite (${invite.orgRole === 'manager' ? 'manager' : 'coach'})`
    : state[0]!.toUpperCase() + state.slice(1);

  async function revoke() {
    setBusy(true);
    setError(null);
    try {
      await trainerRevokeInvite(invite.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not revoke.');
      setBusy(false);
    }
  }

  return (
    <div className="cl-team__coach">
      <div className="cl-row__main">
        <span className="cl-row__name">{label}</span>
        <span className="cl-row__meta">
          Sent {new Date(invite.createdAt).toLocaleDateString()} by {invite.invitedBy === me ? 'you' : invite.invitedByName || 'the admin'}
          {invite.emailHint ? ` · for ${invite.emailHint}` : ''}
        </span>
        {error && <span className="cl-hint cl-hint--error">{error}</span>}
      </div>
      {state === 'open' && <button className="btn ghost btn-sm" disabled={busy} onClick={revoke}>{busy ? 'Revoking…' : 'Revoke'}</button>}
    </div>
  );
}

function LeaveCard({ org, onlyCoach, onlyManager, onNotice }: {
  org: OrgDoc;
  onlyCoach: boolean;
  onlyManager: boolean;
  onNotice: (n: Notice) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = onlyCoach
    ? 'You are the only coach. To stop, ask the admin to close the team.'
    : onlyManager ? 'You are the only manager. Make another coach a manager first.' : null;

  async function leave() {
    setBusy(true);
    setError(null);
    try {
      await leaveOrg();
      onNotice({ text: `You have left ${org.name}.` });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not leave.');
      setBusy(false);
    }
  }

  return (
    <section className="cl-card cl-card--danger">
      <div className="cl-card__title">Leave {org.name}</div>
      <p className="cl-item__meta">
        You stop coaching the team's clients and lose access to their data at once. Your own training stays yours;
        your account waits for the admin to give you access of your own.
      </p>
      {blocked ? <span className="cl-item__meta">{blocked}</span> : confirm ? (
        <div className="cl-row-inline">
          <button className="btn btn-danger btn-sm" disabled={busy} onClick={leave}>{busy ? 'Leaving…' : 'Yes, leave'}</button>
          <button className="btn ghost btn-sm" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
        </div>
      ) : (
        <button className="btn outline btn-sm" onClick={() => setConfirm(true)}>Leave team…</button>
      )}
      {error && <div className="cl-hint cl-hint--error">{error}</div>}
    </section>
  );
}
