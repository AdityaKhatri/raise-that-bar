import { useState } from 'react';
import type { Firestore } from 'firebase/firestore';
import { InviteLink } from '../components/InviteLink/InviteLink';
import { buildInviteUrl } from '../lib/invite';
import { adminInvite, adminRevokeInvite, emailFields, emailStatus, inviteState, looksLikeEmail, useSentInvites } from '../access/invites';
import type { CreatedInvite, SentInvite } from '../access/invites';
import type { Modules, OrgDoc, OrgRole } from '../access/types';
import { addMonthsInput, expiryFromDateInput, formatDate, roleLabel } from './model';
import type { AdminProfile } from './model';
import { ModuleChips } from './Badges';
import { ModulesField, OrgRoleField, UntilField } from './Fields';

const ALL: Modules = { workout: true, nutrition: true };

const INVITE_STATE_LABEL: Record<ReturnType<typeof inviteState>, string> = {
  open: 'Open', expired: 'Expired', accepted: 'Accepted', declined: 'Declined', revoked: 'Revoked',
};

/** Admin invites (Phase 4, ADR 0005): create coach or personal links, see every invite, revoke open ones. */
export function InvitesView({ db, profiles, orgs, now }: { db: Firestore; profiles: AdminProfile[]; orgs: OrgDoc[]; now: number }) {
  const sent = useSentInvites(null, true, db);
  const { items: invites, loaded, error } = sent;
  const names = new Map(profiles.map(p => [p.uid, p.displayName || p.email]));
  const orgNames = new Map(orgs.map(o => [o.id, o.name]));

  return (
    <div className="adm-invites">
      <section className="adm-invites__form">
        <CreateInvite now={now} orgs={orgs} />
      </section>
      <section className="adm-invites__list">
        {error && <div className="adm-banner adm-banner--error" role="alert">{error}</div>}
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Role</th>
                <th>Organization</th>
                <th>Sent by</th>
                <th className="adm-cell-wide">Modules</th>
                <th>Access until</th>
                <th>State</th>
                <th className="adm-cell-wide">Sent</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {invites.map(i => <InviteRow key={i.id} invite={i} sender={names.get(i.invitedBy) ?? i.invitedByName ?? i.invitedBy} team={i.orgId ? orgNames.get(i.orgId) ?? '—' : ''} now={now} />)}
            </tbody>
          </table>
          {(sent.more || sent.loadingMore) && (
            <button className="btn ghost btn-sm" disabled={sent.loadingMore} onClick={sent.loadMore}>
              {sent.loadingMore ? 'Loading…' : 'Show older invites'}
            </button>
          )}
          {loaded && invites.length === 0 && <p className="adm-empty">No invites yet.</p>}
          {!loaded && <p className="adm-empty">Loading invites…</p>}
        </div>
      </section>
    </div>
  );
}

function CreateInvite({ now, orgs }: { now: number; orgs: OrgDoc[] }) {
  const open = orgs.filter(o => o.status === 'active');
  const [role, setRole] = useState<'personal' | 'trainer'>(open.length ? 'trainer' : 'personal');
  const [orgId, setOrgId] = useState(open[0]?.id ?? '');
  const [orgRole, setOrgRole] = useState<OrgRole>('coach');
  const [until, setUntil] = useState(() => addMonthsInput(null, 1, now));
  const [modules, setModules] = useState<Modules>(ALL);
  const [linkDays, setLinkDays] = useState(7);
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedInvite | null>(null);

  async function submit() {
    const emailHint = email.trim();
    if (emailHint && !looksLikeEmail(emailHint)) { setError('That email address does not look right.'); return; }
    const hint = emailFields(emailHint);
    let payload: Parameters<typeof adminInvite>[0];
    if (role === 'trainer') {
      if (!orgId) { setError('Pick an organization. Create one in Organizations first.'); return; }
      payload = { role, orgId, orgRole, linkDays, ...hint };
    } else {
      const accessExpiresAt = expiryFromDateInput(until);
      if (accessExpiresAt === null) { setError('Pick an access end date.'); return; }
      if (!modules.workout && !modules.nutrition) { setError('Turn on at least one module.'); return; }
      payload = { role, accessExpiresAt, modules, linkDays, ...hint };
    }
    setBusy(true);
    setError(null);
    try {
      setCreated(await adminInvite(payload));
      setSentTo(emailHint);
      setEmail('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <div className="adm-section">
        <h3 className="adm-section__title">Invite link</h3>
        <InviteLink url={buildInviteUrl(created.inviteId, created.token)} expiresAt={created.linkExpiresAt} onDone={() => setCreated(null)}
          {...emailStatus(created, sentTo)} />
      </div>
    );
  }

  return (
    <div className="adm-section">
      <h3 className="adm-section__title">New invite</h3>
      <div className="adm-field">
        <span className="adm-label">Invite as</span>
        <div className="adm-seg" role="radiogroup" aria-label="Invite role">
          {(['trainer', 'personal'] as const).map(r => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={role === r}
              className={`adm-seg__opt ${role === r ? 'is-on' : ''}`}
              onClick={() => setRole(r)}
            >
              {r === 'personal' ? 'Personal' : 'Coach'}
            </button>
          ))}
        </div>
      </div>
      {role === 'trainer' ? (
        <>
          <div className="adm-field">
            <label className="adm-label" htmlFor="adm-invite-org">Organization</label>
            <select id="adm-invite-org" className="adm-input" value={orgId} onChange={e => setOrgId(e.target.value)}>
              {open.length === 0 && <option value="">No active organizations: create one in Organizations</option>}
              {open.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
            <span className="adm-hint">The coach gets the organization's plan and end date.</span>
          </div>
          <OrgRoleField id="adm-invite-role" value={orgRole} onChange={setOrgRole} />
        </>
      ) : (
        <>
          <UntilField value={until} onChange={setUntil} current={null} now={now} />
          <ModulesField label="Modules" value={modules} onChange={setModules} />
        </>
      )}
      <div className="adm-field">
        <label className="adm-label" htmlFor="adm-link-days">Link works for</label>
        <select id="adm-link-days" className="adm-input adm-input--narrow" value={linkDays} onChange={e => setLinkDays(Number(e.target.value))}>
          {[1, 3, 7, 14, 30].map(d => <option key={d} value={d}>{d} day{d === 1 ? '' : 's'}</option>)}
        </select>
      </div>
      <div className="adm-field">
        <label className="adm-label" htmlFor="adm-invite-email">Email (optional)</label>
        <input
          id="adm-invite-email"
          className="adm-input"
          type="email"
          placeholder="name@example.com"
          autoComplete="off"
          value={email}
          onChange={e => setEmail(e.target.value)}
        />
        <span className="adm-hint">Their Google account email: we email them the invite, and they also find it in the app after signing in.</span>
      </div>
      {error && <div className="gate-error" role="alert">{error}</div>}
      <button className="btn btn-primary" disabled={busy} onClick={submit}>
        {busy ? 'Creating…' : 'Create invite link'}
      </button>
    </div>
  );
}

function InviteRow({ invite, sender, team, now }: { invite: SentInvite; sender: string; team: string; now: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = inviteState(invite, now);

  async function revoke() {
    setBusy(true);
    setError(null);
    try {
      await adminRevokeInvite(invite.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <tr>
      <td className="adm-cell-main">{roleLabel(invite.role, invite.role === 'trainer' ? invite.orgRole ?? 'coach' : null)}</td>
      <td>{team}</td>
      <td className="adm-dim">{sender}</td>
      <td className="adm-cell-wide"><ModuleChips modules={invite.modules} /></td>
      <td>{formatDate(invite.accessExpiresAt - 1)}</td>
      <td>
        <span className={`adm-invite-state adm-invite-state--${state}`}>{INVITE_STATE_LABEL[state]}</span>
        {invite.acceptedEmail && <div className="adm-dim">{invite.acceptedEmail}</div>}
        {error && <div className="adm-dim" role="alert">{error}</div>}
      </td>
      <td className="adm-dim adm-cell-wide">{formatDate(invite.createdAt)}</td>
      <td>
        {state === 'open' && (
          <button className="btn ghost btn-sm" disabled={busy} onClick={revoke}>{busy ? 'Revoking…' : 'Revoke'}</button>
        )}
      </td>
    </tr>
  );
}
