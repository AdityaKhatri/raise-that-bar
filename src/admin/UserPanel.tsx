import { useState } from 'react';
import type { ReactNode } from 'react';
import { approve, changeRole, update } from './data';
import {
  addMonthsInput, buildApprove, buildMakeTrainer, buildUpdate, editFormFor, endOf, formatDate, formatExpiry,
  hasOwnEnd, makeTrainerFormFor, newOrgForm, orgMembers, personalOutcome, relativeDays, roleChangeFor, roleLabel, setsNutrients,
} from './model';
import type { AdminProfile, ApproveForm, EditForm, OrgChoiceForm, OrgMembers } from './model';
import type { OrgDoc, ProfileStatus } from '../access/types';
import { ModuleChips, StateBadge } from './Badges';
import { ModulesField, NutrientsField, OrgChoiceFields, UntilField } from './Fields';
import { NUTRIENT_LABEL, shownList, visibleNutrients } from '../lib/nutrients';
import { useOrgsById } from './orgsContext';

const SOURCE_LABEL: Record<string, string> = {
  'self-signup': 'Signed up',
  'legacy-claim': 'Existing user (claim)',
  invite: 'Invite',
};

export function UserPanel({ p, profiles, orgs, now, onSelect, onOpenOrg }: {
  p: AdminProfile;
  profiles: AdminProfile[];
  orgs: OrgDoc[];
  now: number;
  onSelect: (uid: string) => void;
  onOpenOrg: (orgId: string) => void;
}) {
  const [saved, setSaved] = useState<string | null>(null);
  const byId = useOrgsById();
  const approver = p.approvedBy ? profiles.find(x => x.uid === p.approvedBy) : undefined;
  const org = p.orgId ? byId.get(p.orgId) : undefined;
  const members = p.orgId ? orgMembers(profiles).get(p.orgId) : undefined;
  const lead = p.leadCoachId ? profiles.find(x => x.uid === p.leadCoachId) : undefined;
  const end = endOf(p, byId);

  // Re-mount the edit form whenever the stored profile changes, so it always starts from the server values.
  const formKey = JSON.stringify([p.expiresAt, p.modules, p.status, p.role, p.orgId, p.nutrients]);

  return (
    <div className="adm-panel">
      <div className="adm-panel__head">
        <h2 className="adm-panel__name">{p.displayName || p.email || p.uid}</h2>
        <span className="adm-user__email">{p.email}</span>
        <code className="adm-uid" title="User id">{p.uid}</code>
      </div>

      <dl className="adm-facts">
        <Fact label="Role">{roleLabel(p.role, p.orgRole)}</Fact>
        <Fact label="State"><StateBadge p={p} now={now} /></Fact>
        <Fact label="Access until">
          {end === null ? '—' : `${formatExpiry(end)} (${relativeDays(end, now)})`}
          {p.role === 'trainer' && end !== null && <span className="adm-dim"> · the organization's</span>}
        </Fact>
        <Fact label="Modules"><ModuleChips modules={p.modules} /></Fact>
        {p.role !== 'admin' && (
          <Fact label="Nutrients shown">
            {shownList(visibleNutrients(p, org)).map(n => NUTRIENT_LABEL[n]).join(', ') || 'Calories only'}
            {p.role === 'trainee' && <span className="adm-dim">{p.nutrients ? ' · set by a coach' : " · the organization's default"}</span>}
          </Fact>
        )}
        <Fact label="Source">{SOURCE_LABEL[p.source] ?? p.source}</Fact>
        <Fact label="Joined">{p.createdAt ? formatDate(p.createdAt) : '—'}</Fact>
        {p.approvedAt && (
          <Fact label="Approved">
            {formatDate(p.approvedAt)}{approver ? ` by ${approver.email}` : ''}
          </Fact>
        )}
        {(p.role === 'trainer' || p.role === 'trainee') && (
          <Fact label="Organization">
            {org
              ? <button className="adm-link" onClick={() => onOpenOrg(org.id)}>{org.name}</button>
              : p.role === 'trainer' ? <span className="adm-dim">Not in an organization yet (run “Move trainers into organizations”)</span> : '—'}
            {p.role === 'trainer' && p.orgRole && <span className="adm-dim"> · {p.orgRole}</span>}
          </Fact>
        )}
        {p.role === 'trainee' && (
          <Fact label="Lead coach">
            {lead ? <button className="adm-link" onClick={() => onSelect(lead.uid)}>{lead.displayName || lead.email}</button> : p.leadCoachName || '—'}
          </Fact>
        )}
      </dl>

      {saved && <div className="adm-banner" role="status">{saved}</div>}

      {p.status === 'pending'
        ? <ApproveSection p={p} orgs={orgs} now={now} onDone={setSaved} />
        : <EditSection key={formKey} p={p} now={now} onDone={setSaved} />}

      {roleChangeFor(p) === 'to-trainer' && (
        <MakeTrainerSection key={`${p.uid}:${p.role}`} p={p} orgs={orgs} now={now} onDone={setSaved} />
      )}
      {roleChangeFor(p) === 'to-personal' && (
        <MakePersonalSection key={`${p.uid}:${p.role}`} p={p} org={org} members={members} onDone={setSaved} />
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

// ─── Approve ─────────────────────────────────────────────────────────────────

function ApproveSection({ p, orgs, now, onDone }: { p: AdminProfile; orgs: OrgDoc[]; now: number; onDone: (msg: string) => void }) {
  const [form, setForm] = useState<ApproveForm>(() => ({
    role: 'personal',
    until: addMonthsInput(null, 1, now),
    modules: { workout: true, nutrition: true },
    org: newOrgForm(p, now),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const payload = buildApprove(p.uid, form, Date.now());
    if (typeof payload === 'string') { setError(payload); return; }
    setError(null);
    setBusy(true);
    try {
      await approve(payload);
      onDone(form.role === 'trainer' ? 'Approved as a coach.' : 'Approved as a personal user.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="adm-section">
      <h3 className="adm-section__title">Approve</h3>
      <div className="adm-field">
        <span className="adm-label">Role</span>
        <div className="adm-seg" role="radiogroup" aria-label="Role">
          {(['personal', 'trainer'] as const).map(r => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={form.role === r}
              className={`adm-seg__opt ${form.role === r ? 'is-on' : ''}`}
              onClick={() => setForm(f => ({ ...f, role: r }))}
            >
              {r === 'personal' ? 'Personal' : 'Coach'}
            </button>
          ))}
        </div>
      </div>
      {form.role === 'personal' ? (
        <>
          <UntilField value={form.until} onChange={until => setForm(f => ({ ...f, until }))} current={null} now={now} />
          <ModulesField label="Modules" value={form.modules} onChange={modules => setForm(f => ({ ...f, modules }))} />
        </>
      ) : (
        <OrgChoiceFields
          value={form.org}
          onChange={org => setForm(f => ({ ...f, org }))}
          orgs={orgs}
          now={now}
          idPrefix="adm-approve"
          newDefaults={newOrgForm(p, now)}
        />
      )}
      {error && <div className="gate-error" role="alert">{error}</div>}
      <button className="btn btn-primary" disabled={busy} onClick={submit}>
        {busy ? 'Approving…' : 'Approve'}
      </button>
    </section>
  );
}

// ─── Edit ────────────────────────────────────────────────────────────────────

function EditSection({ p, now, onDone }: { p: AdminProfile; now: number; onDone: (msg: string) => void }) {
  const [form, setForm] = useState<EditForm>(() => editFormFor(p));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = buildUpdate(p, form);
  const dirty = change !== null;

  async function submit() {
    const payload = buildUpdate(p, form);
    if (payload === null) return;
    if (typeof payload === 'string') { setError(payload); return; }
    setError(null);
    setBusy(true);
    try {
      await update(payload);
      onDone('Saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const moduleHint = p.role === 'trainee'
    ? 'A client only gets a module their organization’s plan includes.'
    : p.role === 'trainer' ? 'A coach’s end date, plan and seats are their organization’s: change them in Organizations.' : undefined;

  return (
    <section className="adm-section">
      <h3 className="adm-section__title">Edit</h3>
      {hasOwnEnd(p) && (
        <UntilField value={form.until} onChange={until => setForm(f => ({ ...f, until }))} current={p.expiresAt} now={now} />
      )}
      <ModulesField label="Modules" value={form.modules} onChange={modules => setForm(f => ({ ...f, modules }))} hint={moduleHint} />
      {setsNutrients(p) && (
        <NutrientsField value={form.nutrients} onChange={nutrients => setForm(f => ({ ...f, nutrients }))}
          hint="Next to calories. Their own choice in Profile wins over this; every nutrient is still estimated and kept." />
      )}
      <div className="adm-field">
        <label className="adm-label" htmlFor="adm-status">Status</label>
        <select
          id="adm-status"
          className="adm-input adm-input--narrow"
          value={form.status}
          onChange={e => setForm(f => ({ ...f, status: e.target.value as ProfileStatus }))}
        >
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
        </select>
        {p.role === 'trainer' && <span className="adm-hint">A disabled coach loses the Clients tab; the organization's clients stay with the organization.</span>}
      </div>
      {error && <div className="gate-error" role="alert">{error}</div>}
      <div className="adm-actions">
        <button className="btn btn-primary" disabled={!dirty || busy} onClick={submit}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
        <button className="btn ghost btn-sm" disabled={!dirty || busy} onClick={() => { setForm(editFormFor(p)); setError(null); }}>
          Reset
        </button>
      </div>
    </section>
  );
}

// ─── Change role (ADR 0004, 0005) ───────────────────────────────────────────

function MakeTrainerSection({ p, orgs, now, onDone }: { p: AdminProfile; orgs: OrgDoc[]; now: number; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<OrgChoiceForm>(() => makeTrainerFormFor(p, now));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ownTeam = p.role === 'trainee' && form.mode === 'existing' && form.orgId === p.orgId;

  async function submit() {
    const payload = buildMakeTrainer(p.uid, form, Date.now());
    if (typeof payload === 'string') { setError(payload); return; }
    setError(null);
    setBusy(true);
    try {
      await changeRole(payload);
      onDone(`${p.displayName || p.email} is now a coach.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <section className="adm-section">
      <h3 className="adm-section__title">Change role</h3>
      {!open ? (
        <div className="adm-actions">
          <button className="btn outline btn-sm" onClick={() => setOpen(true)}>Make coach…</button>
          <span className="adm-hint">They then coach the clients of an organization.</span>
        </div>
      ) : (
        <>
          {p.role === 'trainee' && !ownTeam && (
            <p className="adm-dim">They stop being a client of their organization, whose coaches can no longer see their data.</p>
          )}
          {ownTeam && <p className="adm-dim">They stop being a client and coach their organization's clients instead.</p>}
          {p.trial && <p className="adm-dim">Their free trial ends; their access becomes the organization's.</p>}
          <OrgChoiceFields
            value={form}
            onChange={setForm}
            orgs={orgs}
            now={now}
            idPrefix="adm-role"
            newDefaults={makeTrainerFormFor({ ...p, role: 'personal' }, now)}
          />
          {error && <div className="gate-error" role="alert">{error}</div>}
          <div className="adm-actions">
            <button className="btn btn-primary" disabled={busy} onClick={submit}>
              {busy ? 'Saving…' : 'Make coach'}
            </button>
            <button className="btn ghost btn-sm" disabled={busy} onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
          </div>
        </>
      )}
    </section>
  );
}

function MakePersonalSection({ p, org, members, onDone }: {
  p: AdminProfile;
  org: OrgDoc | undefined;
  members: OrgMembers | undefined;
  onDone: (msg: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const outcome = personalOutcome(p, members);
  const clients = members?.clients.length ?? 0;
  const team = org?.name ?? 'their organization';

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      const r = await changeRole({ uid: p.uid, role: 'personal' });
      const parts = [`${p.displayName || p.email} is now a personal user.`];
      if (r.orgClosed) parts.push(`${team} is closed.`);
      if (r.clientsConverted > 0) parts.push(`${r.clientsConverted} ${r.clientsConverted === 1 ? 'client is' : 'clients are'} on a 7-day free trial.`);
      if (r.invitesRevoked > 0) parts.push(`${r.invitesRevoked} open ${r.invitesRevoked === 1 ? 'invite' : 'invites'} revoked.`);
      onDone(parts.join(' '));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  const what = !p.orgId
    ? 'They are not in an organization yet: run “Move trainers into organizations” first.'
    : outcome === 'only-manager'
      ? `They are the only manager of ${team}. Make another coach a manager in Organizations first.`
      : outcome === 'closes'
        ? `They are the last coach of ${team}, so the organization closes. ${clients === 0 ? 'It has no clients.' : `Its ${clients === 1 ? 'client becomes a personal user' : `${clients} clients become personal users`} on a 7-day free trial, keeping all their data.`} The organization's open invites are revoked.`
        : `They leave ${team}; its clients stay with the other coaches.`;
  const blocked = !p.orgId || outcome === 'only-manager';

  return (
    <section className="adm-section">
      <h3 className="adm-section__title">Change role</h3>
      {!confirming ? (
        <div className="adm-actions">
          <button className="btn outline btn-sm" onClick={() => setConfirming(true)}>Make personal user…</button>
          <span className="adm-hint">They train on their own, to the organization's end date.</span>
        </div>
      ) : (
        <>
          <p className="adm-dim">
            {p.displayName || p.email} keeps access to {org ? formatExpiry(org.expiresAt) : '—'} on their own and loses the Clients tab. {what}
          </p>
          {error && <div className="gate-error" role="alert">{error}</div>}
          <div className="adm-actions">
            <button className="btn btn-primary" disabled={busy || blocked} onClick={submit}>
              {busy ? 'Saving…' : 'Make personal user'}
            </button>
            <button className="btn ghost btn-sm" disabled={busy} onClick={() => { setConfirming(false); setError(null); }}>Cancel</button>
          </div>
        </>
      )}
    </section>
  );
}
