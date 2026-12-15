import { useState } from 'react';
import type { ReactNode } from 'react';
import { approve, changeRole, update } from './data';
import {
  addMonthsInput, buildApprove, buildMakeTrainer, buildUpdate, editFormFor, formatDate, formatExpiry,
  makeTrainerFormFor, relativeDays, roleChangeFor, seatsUsed, traineesOf,
} from './model';
import type { AdminProfile, ApproveForm, EditForm, MakeTrainerForm } from './model';
import type { Modules, ProfileStatus } from '../access/types';
import { ModuleChips, StateBadge } from './Badges';

const SOURCE_LABEL: Record<string, string> = {
  'self-signup': 'Signed up',
  'legacy-claim': 'Existing user (claim)',
  invite: 'Invite',
};

export function UserPanel({ p, profiles, now, onSelect }: {
  p: AdminProfile;
  profiles: AdminProfile[];
  now: number;
  onSelect: (uid: string) => void;
}) {
  const [saved, setSaved] = useState<string | null>(null);
  const approver = p.approvedBy ? profiles.find(x => x.uid === p.approvedBy) : undefined;
  const trainees = p.role === 'trainer' ? traineesOf(profiles, p.uid) : [];
  const used = p.role === 'trainer' ? seatsUsed(profiles).get(p.uid) ?? 0 : 0;

  // Re-mount the edit form whenever the stored profile changes, so it always starts from the server values.
  const formKey = JSON.stringify([p.expiresAt, p.modules, p.status, p.planModules, p.seatLimit, p.role]);

  return (
    <div className="adm-panel">
      <div className="adm-panel__head">
        <h2 className="adm-panel__name">{p.displayName || p.email || p.uid}</h2>
        <span className="adm-user__email">{p.email}</span>
        <code className="adm-uid" title="User id">{p.uid}</code>
      </div>

      <dl className="adm-facts">
        <Fact label="Role"><span className="adm-cap">{p.role}</span></Fact>
        <Fact label="State"><StateBadge p={p} now={now} /></Fact>
        <Fact label="Access until">
          {p.expiresAt === null ? '—' : `${formatExpiry(p.expiresAt)} (${relativeDays(p.expiresAt, now)})`}
        </Fact>
        <Fact label="Modules"><ModuleChips modules={p.modules} /></Fact>
        <Fact label="Source">{SOURCE_LABEL[p.source] ?? p.source}</Fact>
        <Fact label="Joined">{p.createdAt ? formatDate(p.createdAt) : '—'}</Fact>
        {p.approvedAt && (
          <Fact label="Approved">
            {formatDate(p.approvedAt)}{approver ? ` by ${approver.email}` : ''}
          </Fact>
        )}
        {p.role === 'trainer' && (
          <>
            <Fact label="Plan modules"><ModuleChips modules={p.planModules} /></Fact>
            <Fact label="Seats"><span className="mono">{used} of {p.seatLimit ?? 0} used</span></Fact>
          </>
        )}
        {p.role === 'trainee' && (
          <>
            <Fact label="Trainer">
              {p.trainerId
                ? <button className="adm-link" onClick={() => onSelect(p.trainerId!)}>{p.trainerName || p.trainerId}</button>
                : '—'}
            </Fact>
            <Fact label="Trainer plan"><ModuleChips modules={p.trainerPlanModules} /></Fact>
            <Fact label="Trainer access">
              {p.trainerStatus === 'disabled' ? 'Disabled' : p.trainerExpiresAt ? `until ${formatExpiry(p.trainerExpiresAt)}` : '—'}
            </Fact>
          </>
        )}
      </dl>

      {saved && <div className="adm-banner" role="status">{saved}</div>}

      {p.status === 'pending'
        ? <ApproveSection p={p} now={now} onDone={setSaved} />
        : <EditSection key={formKey} p={p} now={now} onDone={setSaved} />}

      {roleChangeFor(p) === 'to-trainer' && <MakeTrainerSection key={`${p.uid}:${p.role}`} p={p} now={now} onDone={setSaved} />}
      {roleChangeFor(p) === 'to-personal' && (
        <MakePersonalSection key={`${p.uid}:${p.role}`} p={p} clients={trainees.length} onDone={setSaved} />
      )}

      {p.role === 'trainer' && (
        <section className="adm-section">
          <h3 className="adm-section__title">Trainees ({trainees.length})</h3>
          {trainees.length === 0
            ? <p className="adm-dim">No trainees yet. Trainees join through an invite link.</p>
            : (
              <ul className="adm-list">
                {trainees.map(t => (
                  <li key={t.uid}>
                    <button className="adm-link" onClick={() => onSelect(t.uid)}>{t.displayName || t.email}</button>
                    <StateBadge p={t} now={now} />
                  </li>
                ))}
              </ul>
            )}
        </section>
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

// ─── Shared inputs ───────────────────────────────────────────────────────────

export function UntilField({ value, onChange, current, now, id = 'adm-until' }: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  current: number | null;
  now: number;
}) {
  return (
    <div className="adm-field">
      <label className="adm-label" htmlFor={id}>Last day of access</label>
      <input id={id} className="adm-input" type="date" value={value} onChange={e => onChange(e.target.value)} />
      <div className="adm-quick">
        {[1, 3, 12].map(m => (
          <button key={m} type="button" className="btn outline btn-sm" onClick={() => onChange(addMonthsInput(current, m, now))}>
            +{m === 12 ? '1 year' : `${m} month${m > 1 ? 's' : ''}`}
          </button>
        ))}
      </div>
      {current !== null && current > now && (
        <span className="adm-hint">Quick buttons extend from the current last day.</span>
      )}
    </div>
  );
}

export function ModulesField({ label, value, onChange, hint }: {
  label: string;
  value: Modules;
  onChange: (m: Modules) => void;
  hint?: string;
}) {
  return (
    <fieldset className="adm-field">
      <legend className="adm-label">{label}</legend>
      <label className="adm-check">
        <input type="checkbox" checked={value.workout} onChange={e => onChange({ ...value, workout: e.target.checked })} />
        Workout
      </label>
      <label className="adm-check">
        <input type="checkbox" checked={value.nutrition} onChange={e => onChange({ ...value, nutrition: e.target.checked })} />
        Nutrition
      </label>
      {hint && <span className="adm-hint">{hint}</span>}
    </fieldset>
  );
}

export function SeatField({ value, onChange, id = 'adm-seats' }: { value: number; onChange: (n: number) => void; id?: string }) {
  return (
    <div className="adm-field">
      <label className="adm-label" htmlFor={id}>Seat limit</label>
      <input
        id={id}
        className="adm-input adm-input--narrow"
        type="number"
        min={0}
        max={10000}
        step={1}
        value={Number.isNaN(value) ? '' : value}
        onChange={e => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
      />
      <span className="adm-hint">How many trainees this trainer can have at once.</span>
    </div>
  );
}

// ─── Approve ─────────────────────────────────────────────────────────────────

function ApproveSection({ p, now, onDone }: { p: AdminProfile; now: number; onDone: (msg: string) => void }) {
  const [form, setForm] = useState<ApproveForm>(() => ({
    role: 'personal',
    until: addMonthsInput(null, 1, now),
    modules: { workout: true, nutrition: true },
    seatLimit: 10,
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
      onDone(`Approved as ${form.role}.`);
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
              {r === 'personal' ? 'Personal' : 'Trainer'}
            </button>
          ))}
        </div>
      </div>
      <UntilField value={form.until} onChange={until => setForm(f => ({ ...f, until }))} current={null} now={now} />
      <ModulesField
        label={form.role === 'trainer' ? 'Plan modules' : 'Modules'}
        value={form.modules}
        onChange={modules => setForm(f => ({ ...f, modules }))}
        hint={form.role === 'trainer' ? 'What the trainer can use and give to trainees.' : undefined}
      />
      {form.role === 'trainer' && <SeatField value={form.seatLimit} onChange={seatLimit => setForm(f => ({ ...f, seatLimit }))} />}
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
      const trainees = await update(payload);
      onDone(trainees > 0
        ? `Saved. ${trainees} trainee ${trainees === 1 ? 'profile' : 'profiles'} updated to match.`
        : 'Saved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const traineeHint = p.role === 'trainee'
    ? 'A trainee only gets a module their trainer’s plan includes.'
    : undefined;

  return (
    <section className="adm-section">
      <h3 className="adm-section__title">Edit</h3>
      {p.role !== 'admin' && (
        <UntilField value={form.until} onChange={until => setForm(f => ({ ...f, until }))} current={p.expiresAt} now={now} />
      )}
      <ModulesField label="Modules" value={form.modules} onChange={modules => setForm(f => ({ ...f, modules }))} hint={traineeHint} />
      {p.role === 'trainer' && (
        <>
          <ModulesField
            label="Plan modules"
            value={form.planModules}
            onChange={planModules => setForm(f => ({ ...f, planModules }))}
            hint="Removing a module also turns it off for this trainer's trainees."
          />
          <SeatField value={form.seatLimit} onChange={seatLimit => setForm(f => ({ ...f, seatLimit }))} />
        </>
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
        {p.role === 'trainer' && <span className="adm-hint">Disabling a trainer also locks their trainees.</span>}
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

// ─── Change role (ADR 0004) ─────────────────────────────────────────────────

function MakeTrainerSection({ p, now, onDone }: { p: AdminProfile; now: number; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<MakeTrainerForm>(() => makeTrainerFormFor(p, now));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const payload = buildMakeTrainer(p.uid, form, Date.now());
    if (typeof payload === 'string') { setError(payload); return; }
    setError(null);
    setBusy(true);
    try {
      await changeRole(payload);
      onDone(`${p.displayName || p.email} is now a trainer.`);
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
          <button className="btn outline btn-sm" onClick={() => setOpen(true)}>Make trainer…</button>
          <span className="adm-hint">They can then invite clients and plan for them.</span>
        </div>
      ) : (
        <>
          {p.role === 'trainee' && (
            <p className="adm-dim">They leave their trainer{p.trainerName ? `, ${p.trainerName}` : ''}, who can no longer see their data.</p>
          )}
          {p.trial && <p className="adm-dim">Their free trial ends; access runs to the date below.</p>}
          <UntilField id="adm-role-until" value={form.until} onChange={until => setForm(f => ({ ...f, until }))} current={p.trial ? null : p.expiresAt} now={now} />
          <ModulesField
            label="Plan modules"
            value={form.planModules}
            onChange={planModules => setForm(f => ({ ...f, planModules }))}
            hint="What the trainer can use and give to clients."
          />
          <SeatField id="adm-role-seats" value={form.seatLimit} onChange={seatLimit => setForm(f => ({ ...f, seatLimit }))} />
          {error && <div className="gate-error" role="alert">{error}</div>}
          <div className="adm-actions">
            <button className="btn btn-primary" disabled={busy} onClick={submit}>
              {busy ? 'Saving…' : 'Make trainer'}
            </button>
            <button className="btn ghost btn-sm" disabled={busy} onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
          </div>
        </>
      )}
    </section>
  );
}

function MakePersonalSection({ p, clients, onDone }: { p: AdminProfile; clients: number; onDone: (msg: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      const r = await changeRole({ uid: p.uid, role: 'personal' });
      const parts = [`${p.displayName || p.email} is now a personal user.`];
      if (r.clientsConverted > 0) parts.push(`${r.clientsConverted} ${r.clientsConverted === 1 ? 'client is' : 'clients are'} on a 7-day free trial.`);
      if (r.invitesRevoked > 0) parts.push(`${r.invitesRevoked} open ${r.invitesRevoked === 1 ? 'invite' : 'invites'} revoked.`);
      onDone(parts.join(' '));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  const clientText = clients === 0
    ? 'They have no clients.'
    : `Their ${clients === 1 ? 'client becomes a personal user' : `${clients} clients become personal users`} on a 7-day free trial, keeping all their data. After the trial they are read-only until you give them access.`;

  return (
    <section className="adm-section">
      <h3 className="adm-section__title">Change role</h3>
      {!confirming ? (
        <div className="adm-actions">
          <button className="btn outline btn-sm" onClick={() => setConfirming(true)}>Make personal user…</button>
          <span className="adm-hint">Ends their trainer plan; they keep their own access.</span>
        </div>
      ) : (
        <>
          <p className="adm-dim">
            {p.displayName || p.email} keeps their own access to {p.expiresAt ? formatExpiry(p.expiresAt) : '—'} and loses the Clients tab. {clientText} Their open invites are revoked.
          </p>
          {error && <div className="gate-error" role="alert">{error}</div>}
          <div className="adm-actions">
            <button className="btn btn-primary" disabled={busy} onClick={submit}>
              {busy ? 'Saving…' : 'Make personal user'}
            </button>
            <button className="btn ghost btn-sm" disabled={busy} onClick={() => { setConfirming(false); setError(null); }}>Cancel</button>
          </div>
        </>
      )}
    </section>
  );
}
