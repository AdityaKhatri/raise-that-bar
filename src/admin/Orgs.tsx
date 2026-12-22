import { useState } from 'react';
import { InviteLink } from '../components/InviteLink/InviteLink';
import { OrgLogo } from '../components/OrgLogo/OrgLogo';
import { buildInviteUrl } from '../lib/invite';
import { adminInvite, emailFields, emailStatus, looksLikeEmail } from '../access/invites';
import type { CreatedInvite } from '../access/invites';
import { adminCloseOrg, adminCreateOrg, adminMigrateOrgs, adminUpdateOrg, logoFromFile, orgRemoveCoach, orgSetCoachRole } from '../access/orgCalls';
import type { Modules, OrgDoc, OrgRole } from '../access/types';
import {
  addMonthsInput, buildNewOrg, coachLimitError, dateInputFromExpiry, expiryFromDateInput, formatExpiry, relativeDays, seatLimitError,
} from './model';
import type { AdminProfile, OrgMembers } from './model';
import { ModuleChips, StateBadge } from './Badges';
import { ModulesField, NewOrgFields, NumberField, NutrientsField, OrgRoleField, UntilField } from './Fields';
import { DEFAULT_NUTRIENTS, sameNutrients, visibleNutrients } from '../lib/nutrients';
import type { NutrientSet } from '../lib/nutrients';
import type { NewOrgValues } from './Fields';

const STATUS_LABEL = { active: 'Active', disabled: 'Disabled', closed: 'Closed' } as const;

/**
 * Admin: organizations of coaches (ADR 0005, spec §6a). The list with seats
 * and end dates, a new organization, and a panel per organization: details, plan, members,
 * coach invites and closing it. Also moves trainers who are not in an organization yet.
 */
export function OrgsView({ orgs, members, unmigrated, now, selectedId, onSelectOrg, onSelectUser }: {
  orgs: OrgDoc[];
  members: Map<string, OrgMembers>;
  unmigrated: number;
  now: number;
  selectedId: string | null;
  onSelectOrg: (id: string | null) => void;
  onSelectUser: (uid: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const selected = orgs.find(o => o.id === selectedId) ?? null;
  const shown = orgs.filter(o => showClosed || o.status !== 'closed');
  const closedCount = orgs.length - orgs.filter(o => o.status !== 'closed').length;

  return (
    <div className={`adm-body${creating || selected ? ' has-panel' : ''}`}>
      <section className="adm-main" aria-label="Organizations">
        {unmigrated > 0 && <MigrateBanner count={unmigrated} />}
        <div className="adm-toolbar adm-toolbar--row">
          <button className="btn btn-primary btn-sm" onClick={() => { setCreating(true); onSelectOrg(null); }}>New organization</button>
          {closedCount > 0 && (
            <label className="adm-check">
              <input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} />
              Show closed ({closedCount})
            </label>
          )}
        </div>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Organization</th>
                <th>Status</th>
                <th>Access until</th>
                <th className="adm-cell-wide">Plan</th>
                <th>Clients</th>
                <th>Coaches</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(o => {
                const m = members.get(o.id);
                return (
                  <tr key={o.id} className={o.id === selectedId ? 'is-selected' : ''} onClick={() => { setCreating(false); onSelectOrg(o.id); }}>
                    <td className="adm-cell-main">
                      <div className="adm-org">
                        <OrgLogo org={o} size={28} />
                        <span className="adm-user__name">{o.name}</span>
                      </div>
                    </td>
                    <td><span className={`adm-badge adm-badge--${o.status === 'active' ? 'active' : o.status === 'disabled' ? 'disabled' : 'read-only'}`}>{STATUS_LABEL[o.status]}</span></td>
                    <td>
                      <div className="adm-user">
                        <span>{formatExpiry(o.expiresAt)}</span>
                        <span className="adm-user__email">{relativeDays(o.expiresAt, now)}</span>
                      </div>
                    </td>
                    <td className="adm-cell-wide"><ModuleChips modules={o.planModules} /></td>
                    <td className="mono" title="Clients of the seat limit">{m?.clients.length ?? 0} / {o.seatLimit}<span className="adm-cell-unit"> clients</span></td>
                    <td className="mono" title="Coaches of the coach limit">{m?.coaches.length ?? 0} / {o.coachLimit}<span className="adm-cell-unit"> coaches</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {shown.length === 0 && <p className="adm-empty">No organizations yet. Create one, or approve a coach into a new organization.</p>}
        </div>
      </section>
      {/* Keyed by the pick, so each panel opens at its top. */}
      <aside className="adm-side" key={creating ? 'new' : selectedId ?? ''}>
        <button className="adm-back" onClick={() => { setCreating(false); onSelectOrg(null); }}>‹ Organizations</button>
        {creating
          ? <CreateOrg now={now} onDone={id => { setCreating(false); onSelectOrg(id); }} onCancel={() => setCreating(false)} />
          : selected
            ? <OrgPanel key={selected.id} org={selected} members={members.get(selected.id)} now={now} onSelectUser={onSelectUser} />
            : <p className="adm-empty">Select an organization to edit it.</p>}
      </aside>
    </div>
  );
}

function MigrateBanner({ count }: { count: number }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r = await adminMigrateOrgs();
      setResult(`Moved ${r.coachesMoved} ${r.coachesMoved === 1 ? 'trainer' : 'trainers'} and ${r.clientsMoved} ${r.clientsMoved === 1 ? 'client' : 'clients'} into ${r.orgsCreated} new ${r.orgsCreated === 1 ? 'organization' : 'organizations'}. ${r.invitesUpdated} open invites updated, ${r.invitesRevoked} revoked.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (result) return <div className="adm-banner" role="status">{result}</div>;
  return (
    <div className="adm-banner adm-banner--warn" role="status">
      <span>
        {count} {count === 1 ? 'trainer is' : 'trainers are'} not in an organization yet. Each becomes the manager of an organization of their own,
        with their end date, plan and seats, and their clients move with them.
      </span>
      <button className="btn btn-primary btn-sm" disabled={busy} onClick={run}>{busy ? 'Moving…' : 'Move trainers into organizations'}</button>
      {error && <span className="gate-error" role="alert">{error}</span>}
    </div>
  );
}

// ─── Create ──────────────────────────────────────────────────────────────────

function CreateOrg({ now, onDone, onCancel }: { now: number; onDone: (id: string) => void; onCancel: () => void }) {
  const [form, setForm] = useState<NewOrgValues & { contactName: string; contactEmail: string; contactPhone: string; nutrients: NutrientSet }>(() => ({
    name: '', until: addMonthsInput(null, 1, now), planModules: { workout: true, nutrition: true }, seatLimit: 10, coachLimit: 3,
    contactName: '', contactEmail: '', contactPhone: '', nutrients: DEFAULT_NUTRIENTS,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const org = buildNewOrg(form, Date.now());
    if (typeof org === 'string') { setError(org); return; }
    const email = form.contactEmail.trim();
    if (email && !looksLikeEmail(email)) { setError('The contact email does not look right.'); return; }
    setBusy(true);
    setError(null);
    try {
      const { orgId } = await adminCreateOrg({
        ...org, contactName: form.contactName.trim(), contactEmail: email, contactPhone: form.contactPhone.trim(),
        ...(sameNutrients(form.nutrients, DEFAULT_NUTRIENTS) ? {} : { nutrients: form.nutrients }),
      });
      onDone(orgId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <div className="adm-panel">
      <section className="adm-section">
        <h3 className="adm-section__title">New organization</h3>
        <NewOrgFields value={form} onChange={setForm} now={now} idPrefix="adm-new-org" />
        <ContactFields value={form} onChange={c => setForm(f => ({ ...f, ...c }))} idPrefix="adm-new-org" />
        <NutrientsField
          label="Nutrients shown to clients"
          value={form.nutrients}
          onChange={nutrients => setForm(f => ({ ...f, nutrients }))}
          hint="Next to calories. A coach can change it for one client."
        />
        <span className="adm-hint">Then invite its first manager from the organization's panel.</span>
        {error && <div className="gate-error" role="alert">{error}</div>}
        <div className="adm-actions">
          <button className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? 'Creating…' : 'Create organization'}</button>
          <button className="btn ghost btn-sm" disabled={busy} onClick={onCancel}>Cancel</button>
        </div>
      </section>
    </div>
  );
}

interface Contact { contactName: string; contactEmail: string; contactPhone: string }

function ContactFields({ value, onChange, idPrefix }: { value: Contact; onChange: (c: Contact) => void; idPrefix: string }) {
  return (
    <div className="adm-field">
      <span className="adm-label">Contact person</span>
      <input id={`${idPrefix}-cname`} className="adm-input" placeholder="Name" maxLength={80} aria-label="Contact name"
        value={value.contactName} onChange={e => onChange({ ...value, contactName: e.target.value })} />
      <input id={`${idPrefix}-cemail`} className="adm-input" type="email" placeholder="Email" maxLength={254} aria-label="Contact email"
        value={value.contactEmail} onChange={e => onChange({ ...value, contactEmail: e.target.value })} />
      <input id={`${idPrefix}-cphone`} className="adm-input" type="tel" placeholder="Phone (optional)" maxLength={40} aria-label="Contact phone"
        value={value.contactPhone} onChange={e => onChange({ ...value, contactPhone: e.target.value })} />
      <span className="adm-hint">Clients are told to contact them when their access ends.</span>
    </div>
  );
}

// ─── Panel ───────────────────────────────────────────────────────────────────

function OrgPanel({ org, members, now, onSelectUser }: {
  org: OrgDoc;
  members: OrgMembers | undefined;
  now: number;
  onSelectUser: (uid: string) => void;
}) {
  const [saved, setSaved] = useState<string | null>(null);
  const coaches = members?.coaches ?? [];
  const clients = members?.clients ?? [];
  const closed = org.status === 'closed';
  const formKey = JSON.stringify([org.updatedAt]);

  return (
    <div className="adm-panel">
      <div className="adm-panel__head adm-org">
        <OrgLogo org={org} size={48} />
        <div className="adm-user">
          <h2 className="adm-panel__name">{org.name}</h2>
          <code className="adm-uid" title="Organization id">{org.id}</code>
        </div>
      </div>

      {saved && <div className="adm-banner" role="status">{saved}</div>}

      {closed
        ? <p className="adm-dim">This organization is closed. Its coaches and clients were moved to personal accounts.</p>
        : <OrgEdit key={formKey} org={org} clients={clients.length} coaches={coaches.length} now={now} onDone={setSaved} />}

      <section className="adm-section">
        <h3 className="adm-section__title">Coaches ({coaches.length} of {org.coachLimit})</h3>
        {coaches.length === 0
          ? <p className="adm-dim">No coaches yet. Invite a manager below.</p>
          : (
            <ul className="adm-list">
              {coaches.map(c => (
                <CoachItem key={c.uid} org={org} coach={c} coaches={coaches} now={now} onSelect={() => onSelectUser(c.uid)} onDone={setSaved} />
              ))}
            </ul>
          )}
        {!closed && <InviteCoach org={org} />}
      </section>

      <section className="adm-section">
        <h3 className="adm-section__title">Clients ({clients.length} of {org.seatLimit})</h3>
        {clients.length === 0
          ? <p className="adm-dim">No clients yet. Coaches invite them from the Clients tab.</p>
          : (
            <ul className="adm-list">
              {clients.map(c => (
                <li key={c.uid}>
                  <button className="adm-link" onClick={() => onSelectUser(c.uid)}>{c.displayName || c.email}</button>
                  {c.leadCoachName && <span className="adm-dim">lead: {c.leadCoachName}</span>}
                  <StateBadge p={c} now={now} />
                </li>
              ))}
            </ul>
          )}
      </section>

      {!closed && <CloseOrg org={org} clients={clients.length} coaches={coaches.length} onDone={setSaved} />}
    </div>
  );
}

function OrgEdit({ org, clients, coaches, now, onDone }: {
  org: OrgDoc;
  clients: number;
  coaches: number;
  now: number;
  onDone: (msg: string) => void;
}) {
  const [name, setName] = useState(org.name);
  const [contact, setContact] = useState<Contact>({ contactName: org.contactName, contactEmail: org.contactEmail, contactPhone: org.contactPhone });
  const [logo, setLogo] = useState<string | null>(org.logo);
  const [until, setUntil] = useState(dateInputFromExpiry(org.expiresAt));
  const [planModules, setPlanModules] = useState<Modules>(org.planModules);
  const [seatLimit, setSeatLimit] = useState(org.seatLimit);
  const [coachLimit, setCoachLimit] = useState(org.coachLimit);
  const [status, setStatus] = useState<'active' | 'disabled'>(org.status === 'disabled' ? 'disabled' : 'active');
  const orgNutrients = visibleNutrients(null, org);
  const [nutrients, setNutrients] = useState<NutrientSet>(orgNutrients);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changes: Parameters<typeof adminUpdateOrg>[0] = { orgId: org.id };
  if (name.trim() !== org.name) changes.name = name.trim();
  if (contact.contactName.trim() !== org.contactName) changes.contactName = contact.contactName.trim();
  if (contact.contactEmail.trim() !== org.contactEmail) changes.contactEmail = contact.contactEmail.trim();
  if (contact.contactPhone.trim() !== org.contactPhone) changes.contactPhone = contact.contactPhone.trim();
  if (logo !== org.logo) changes.logo = logo;
  if (until !== dateInputFromExpiry(org.expiresAt)) changes.expiresAt = expiryFromDateInput(until) ?? NaN;
  if (planModules.workout !== org.planModules.workout || planModules.nutrition !== org.planModules.nutrition) changes.planModules = planModules;
  if (seatLimit !== org.seatLimit) changes.seatLimit = seatLimit;
  if (coachLimit !== org.coachLimit) changes.coachLimit = coachLimit;
  if (status !== org.status) changes.status = status;
  if (!sameNutrients(nutrients, orgNutrients)) changes.nutrients = nutrients;
  const dirty = Object.keys(changes).length > 1;

  function check(): string | null {
    if (!name.trim()) return 'Name the organization.';
    if (changes.expiresAt !== undefined && Number.isNaN(changes.expiresAt)) return 'Pick the last day of access.';
    if (!planModules.workout && !planModules.nutrition) return 'Turn on at least one module.';
    const email = contact.contactEmail.trim();
    if (email && !looksLikeEmail(email)) return 'The contact email does not look right.';
    return seatLimitError(seatLimit) ?? coachLimitError(coachLimit);
  }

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
    const problem = check();
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      const r = await adminUpdateOrg(changes);
      onDone(r.clientsUpdated > 0
        ? `Saved. A module was turned off for ${r.clientsUpdated} ${r.clientsUpdated === 1 ? 'client' : 'clients'}.`
        : 'Saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <section className="adm-section">
      <h3 className="adm-section__title">Organization</h3>
      <div className="adm-field">
        <label className="adm-label" htmlFor="adm-org-name">Name</label>
        <input id="adm-org-name" className="adm-input" maxLength={80} value={name} onChange={e => setName(e.target.value)} />
      </div>
      <div className="adm-field">
        <span className="adm-label">Logo</span>
        <div className="adm-org">
          <OrgLogo org={{ name: name || org.name, logo }} size={48} />
          <label className="btn outline btn-sm">
            {logo ? 'Change' : 'Add logo'}
            <input type="file" accept="image/*" hidden onChange={e => void pickLogo(e.target.files?.[0])} />
          </label>
          {logo && <button className="btn ghost btn-sm" onClick={() => setLogo(null)}>Remove</button>}
        </div>
      </div>
      <ContactFields value={contact} onChange={setContact} idPrefix="adm-org" />
      <UntilField id="adm-org-until" value={until} onChange={setUntil} current={org.expiresAt} now={now} />
      <ModulesField
        label="Plan modules"
        value={planModules}
        onChange={setPlanModules}
        hint="Turning a module off also turns it off for every client of the organization."
      />
      <NumberField id="adm-org-seats" label="Client seats" min={0} max={10000} value={seatLimit} onChange={setSeatLimit}
        hint={`${clients} in use. Lowering it removes no one.`} />
      <NumberField id="adm-org-coaches" label="Coach seats" min={1} max={1000} value={coachLimit} onChange={setCoachLimit}
        hint={`${coaches} in use. Lowering it removes no one.`} />
      <NutrientsField
        label="Nutrients shown to clients"
        value={nutrients}
        onChange={setNutrients}
        hint="Next to calories, for clients whose coaches haven't set their own."
      />
      <div className="adm-field">
        <label className="adm-label" htmlFor="adm-org-status">Status</label>
        <select id="adm-org-status" className="adm-input adm-input--narrow" value={status} onChange={e => setStatus(e.target.value as 'active' | 'disabled')}>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
        </select>
        <span className="adm-hint">A disabled organization's coaches lose the Clients tab; its clients become read-only.</span>
      </div>
      {error && <div className="gate-error" role="alert">{error}</div>}
      <div className="adm-actions">
        <button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
    </section>
  );
}

function CoachItem({ org, coach, coaches, now, onSelect, onDone }: {
  org: OrgDoc;
  coach: AdminProfile;
  coaches: AdminProfile[];
  now: number;
  onSelect: () => void;
  onDone: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const manager = coach.orgRole === 'manager';
  const lastManager = manager && coaches.filter(c => c.orgRole === 'manager').length <= 1;
  const last = coaches.length <= 1;
  const name = coach.displayName || coach.email || coach.uid;

  async function run(p: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await p();
      onDone(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  return (
    <li className="adm-coach">
      <button className="adm-link" onClick={onSelect}>{name}</button>
      <span className="adm-dim">{manager ? 'manager' : 'coach'}</span>
      <StateBadge p={coach} now={now} />
      {org.status !== 'closed' && (
        confirm ? (
          <span className="adm-actions">
            <button className="btn btn-danger btn-sm" disabled={busy}
              onClick={() => run(() => orgRemoveCoach({ orgId: org.id, uid: coach.uid }), `${name} left ${org.name}. They wait for approval as a personal user.`)}>
              {busy ? 'Removing…' : 'Remove'}
            </button>
            <button className="btn ghost btn-sm" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
          </span>
        ) : (
          <span className="adm-actions">
            <button className="btn ghost btn-sm" disabled={busy || lastManager}
              onClick={() => run(() => orgSetCoachRole({ orgId: org.id, uid: coach.uid, orgRole: (manager ? 'coach' : 'manager') as OrgRole }),
                `${name} is now ${manager ? 'a coach' : 'a manager'}.`)}>
              {manager ? 'Make coach' : 'Make manager'}
            </button>
            <button className="btn ghost btn-sm" disabled={busy || lastManager || last} onClick={() => setConfirm(true)}
              title={last ? 'The last coach: close the organization instead.' : lastManager ? 'Make another coach a manager first.' : undefined}>
              Remove…
            </button>
          </span>
        )
      )}
      {error && <span className="gate-error" role="alert">{error}</span>}
    </li>
  );
}

function InviteCoach({ org }: { org: OrgDoc }) {
  const [open, setOpen] = useState(false);
  const [orgRole, setOrgRole] = useState<OrgRole>('manager');
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [linkDays, setLinkDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedInvite | null>(null);

  async function submit() {
    const hint = email.trim();
    if (hint && !looksLikeEmail(hint)) { setError('That email address does not look right.'); return; }
    setBusy(true);
    setError(null);
    try {
      setCreated(await adminInvite({ role: 'trainer', orgId: org.id, orgRole, linkDays, ...emailFields(hint) }));
      setSentTo(hint);
      setEmail('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return <InviteLink url={buildInviteUrl(created.inviteId, created.token)} expiresAt={created.linkExpiresAt} onDone={() => { setCreated(null); setOpen(false); }}
      {...emailStatus(created, sentTo)} />;
  }
  if (!open) return <button className="btn outline btn-sm" onClick={() => setOpen(true)}>Invite a coach…</button>;
  return (
    <div className="adm-subform">
      <OrgRoleField id="adm-org-invite-role" value={orgRole} onChange={setOrgRole} />
      <div className="adm-field">
        <label className="adm-label" htmlFor="adm-org-invite-days">Link works for</label>
        <select id="adm-org-invite-days" className="adm-input adm-input--narrow" value={linkDays} onChange={e => setLinkDays(Number(e.target.value))}>
          {[1, 3, 7, 14, 30].map(d => <option key={d} value={d}>{d} day{d === 1 ? '' : 's'}</option>)}
        </select>
      </div>
      <div className="adm-field">
        <label className="adm-label" htmlFor="adm-org-invite-email">Email (optional)</label>
        <input id="adm-org-invite-email" className="adm-input" type="email" placeholder="name@example.com" autoComplete="off"
          value={email} onChange={e => setEmail(e.target.value)} />
        <span className="adm-hint">Their Google account email: we email them the invite, and they also find it in the app after signing in.</span>
      </div>
      {error && <div className="gate-error" role="alert">{error}</div>}
      <div className="adm-actions">
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={submit}>{busy ? 'Creating…' : 'Create invite link'}</button>
        <button className="btn ghost btn-sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}

function CloseOrg({ org, clients, coaches, onDone }: { org: OrgDoc; clients: number; coaches: number; onDone: (msg: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const r = await adminCloseOrg(org.id);
      onDone(`${org.name} is closed. ${r.coachesConverted} ${r.coachesConverted === 1 ? 'coach' : 'coaches'} and ${r.clientsConverted} ${r.clientsConverted === 1 ? 'client' : 'clients'} moved to personal accounts; ${r.invitesRevoked} open invites revoked.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <section className="adm-section">
      <h3 className="adm-section__title">Close organization</h3>
      {!confirming ? (
        <div className="adm-actions">
          <button className="btn outline btn-sm" onClick={() => setConfirming(true)}>Close organization…</button>
          <span className="adm-hint">For good: it cannot be reopened.</span>
        </div>
      ) : (
        <>
          <p className="adm-dim">
            {coaches === 0 ? 'It has no coaches.' : `Its ${coaches === 1 ? 'coach becomes a personal user' : `${coaches} coaches become personal users`} to {formatExpiry(org.expiresAt)}.`}{' '}
            {clients === 0 ? 'It has no clients.' : `Its ${clients === 1 ? 'client becomes a personal user' : `${clients} clients become personal users`} on a 7-day free trial, keeping all their data.`}{' '}
            Open invites are revoked and the organization's workouts are no longer shared.
          </p>
          <div className="adm-field">
            <label className="adm-label" htmlFor="adm-org-close">Type the organization's name to confirm</label>
            <input id="adm-org-close" className="adm-input" value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" />
          </div>
          {error && <div className="gate-error" role="alert">{error}</div>}
          <div className="adm-actions">
            <button className="btn btn-danger" disabled={busy || typed.trim() !== org.name} onClick={submit}>{busy ? 'Closing…' : 'Close organization'}</button>
            <button className="btn ghost btn-sm" disabled={busy} onClick={() => { setConfirming(false); setTyped(''); setError(null); }}>Cancel</button>
          </div>
        </>
      )}
    </section>
  );
}
