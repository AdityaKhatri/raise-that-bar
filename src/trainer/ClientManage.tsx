import { useState } from 'react';
import { addMonthsInput, dateInputFromExpiry, expiryFromDateInput } from '../admin/model';
import { today } from '../lib/date';
import { formatDay, targetOn } from './model';
import type { Modules } from '../access/types';
import type { CalorieGoalLog } from '../types';
import { clientName, removeClient, setClientTarget, updateClient, useClientTargets } from './data';
import type { Client } from './data';
import { trainerSetLeadCoach } from '../access/orgCalls';
import type { Notice } from './ClientsView';

/** A client's lead coach, modules and access end date, or remove them (spec §3, Phase 7a; ADR 0005). */
export function ClientManage({ client, planModules, orgExpiresAt, coaches, me, canWrite, nutrition, onNotice, onRemoved }: {
  client: Client;
  planModules: Modules;
  /** Whether nutrition is on for them (the calorie target card). */
  nutrition: boolean;
  orgExpiresAt: number | null;
  coaches: Client[];
  me: string;
  canWrite: boolean;
  onNotice: (n: Notice) => void;
  onRemoved: () => void;
}) {
  const [now] = useState(() => Date.now());
  const [modules, setModules] = useState<Modules>({
    workout: !!client.modules?.workout && planModules.workout,
    nutrition: !!client.modules?.nutrition && planModules.nutrition,
  });
  const [until, setUntil] = useState(client.expiresAt ? dateInputFromExpiry(client.expiresAt) : '');
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const maxUntil = orgExpiresAt ? dateInputFromExpiry(orgExpiresAt) : undefined;
  const expiresAt = expiryFromDateInput(until);
  const modulesChanged = modules.workout !== !!client.modules?.workout || modules.nutrition !== !!client.modules?.nutrition;
  const untilChanged = expiresAt !== null && expiresAt !== client.expiresAt;
  const noModule = !modules.workout && !modules.nutrition;

  async function save() {
    setBusy('save');
    setError(null);
    try {
      await updateClient({
        uid: client.uid,
        ...(modulesChanged ? { modules } : {}),
        ...(untilChanged ? { expiresAt: expiresAt! } : {}),
      });
      onNotice({ text: `Saved ${clientName(client)}'s access.` });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy('remove');
    setError(null);
    try {
      await removeClient(client.uid);
      onNotice({ text: `${clientName(client)} is no longer a client of your team.` });
      onRemoved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove.');
      setBusy(null);
    }
  }

  return (
    <div className="cl-manage">
      {coaches.length > 0 && <LeadCoachCard client={client} coaches={coaches} me={me} canWrite={canWrite} onNotice={onNotice} />}

      <section className="cl-card">
        <div className="cl-card__title">Access</div>
        {!canWrite && <div className="cl-hint">Your team's subscription has ended, so you can't change clients.</div>}

        <div className="cl-field">
          <span className="cl-label">Modules</span>
          <div className="cl-checks">
            {(['workout', 'nutrition'] as const).map(m => (
              <label key={m} className={`cl-check${planModules[m] ? '' : ' is-off'}`}>
                <input
                  type="checkbox"
                  checked={modules[m]}
                  disabled={!planModules[m] || !canWrite}
                  onChange={e => setModules(prev => ({ ...prev, [m]: e.target.checked }))}
                />
                {m === 'workout' ? 'Workouts' : 'Nutrition'}
                {!planModules[m] && <span className="cl-item__meta"> (not in your team's plan)</span>}
              </label>
            ))}
          </div>
        </div>

        <div className="cl-field">
          <label className="cl-label" htmlFor="cl-until">Last day of access</label>
          <div className="cl-row-inline">
            <input
              id="cl-until"
              className="input cl-date"
              type="date"
              value={until}
              max={maxUntil}
              disabled={!canWrite}
              onChange={e => setUntil(e.target.value)}
            />
            <button
              className="btn outline btn-sm"
              disabled={!canWrite}
              onClick={() => {
                const next = addMonthsInput(client.expiresAt, 1, now);
                setUntil(maxUntil && next > maxUntil ? maxUntil : next);
              }}
            >+1 month</button>
          </div>
          <span className="cl-item__meta">
            {orgExpiresAt ? `At most your team's last day, ${formatDay(orgExpiresAt - 1)}. ` : ''}
            A date in the past ends their access now; you can still see their data.
          </span>
        </div>

        {noModule && <div className="cl-hint cl-hint--error">Turn on at least one module.</div>}
        {error && <div className="cl-hint cl-hint--error">{error}</div>}
        <button
          className="btn btn-primary btn-sm"
          disabled={!canWrite || busy !== null || noModule || (!modulesChanged && !untilChanged)}
          onClick={save}
        >
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
      </section>

      {nutrition && <TargetCard client={client} canWrite={canWrite} onNotice={onNotice} />}

      <section className="cl-card cl-card--danger">
        <div className="cl-card__title">Remove client</div>
        <p className="cl-item__meta">
          {clientName(client)} stops being a client of your team and frees a seat. Every coach on the team loses
          access to their data at once; they keep it, and their account waits for the admin to give them access of
          their own.
        </p>
        {confirmRemove ? (
          <div className="cl-row-inline">
            <button className="btn btn-danger btn-sm" disabled={busy !== null} onClick={remove}>
              {busy === 'remove' ? 'Removing…' : `Yes, remove ${clientName(client)}`}
            </button>
            <button className="btn ghost btn-sm" disabled={busy !== null} onClick={() => setConfirmRemove(false)}>Cancel</button>
          </div>
        ) : (
          <button className="btn outline btn-sm" onClick={() => setConfirmRemove(true)}>Remove client…</button>
        )}
      </section>
    </div>
  );
}

/** Set the client's calorie target (trainerSetTargets); after the first one, only the trainer sets targets. */
function TargetCard({ client, canWrite, onNotice }: {
  client: Client;
  canWrite: boolean;
  onNotice: (n: Notice) => void;
}) {
  // The target in force today and any set to start later: not the whole history.
  const { docs: targets, loaded } = useClientTargets(client.uid, today(), '9999-12-31');
  if (!loaded) return <div className="cl-card"><div className="cl-hint">Loading the calorie target…</div></div>;
  return <TargetForm client={client} targets={targets} canWrite={canWrite} onNotice={onNotice} />;
}

function TargetForm({ client, targets, canWrite, onNotice }: {
  client: Client;
  targets: CalorieGoalLog[];
  canWrite: boolean;
  onNotice: (n: Notice) => void;
}) {
  const todayStr = today();
  const current = targetOn(targets, todayStr);
  const upcoming = targets.filter(t => t.date > todayStr).sort((a, b) => a.date.localeCompare(b.date));
  const [from, setFrom] = useState(todayStr);
  const [kcal, setKcal] = useState(current ? String(current.targetCalories) : '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = Number(kcal);
  const valid = Number.isInteger(value) && value >= 800 && value <= 10000 && /^\d{4}-\d{2}-\d{2}$/.test(from);
  const byTrainer = client.targetsSetBy === 'trainer';

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await setClientTarget({ uid: client.uid, date: from, targetCalories: value, ...(note.trim() ? { note: note.trim() } : {}) });
      onNotice({ text: `${clientName(client)}'s target is ${value.toLocaleString()} kcal from ${formatDay(new Date(`${from}T12:00`).getTime())}.` });
      setNote('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="cl-card">
      <div className="cl-card__title">Calorie target</div>
      <p className="cl-item__meta">
        {current
          ? `Now ${current.targetCalories.toLocaleString()} kcal a day, since ${formatDay(new Date(`${current.date}T12:00`).getTime())}` +
            ` (set by ${current.setByRole === 'trainer' ? 'you' : 'them'}).`
          : 'No target set yet.'}
        {upcoming.map(t => ` From ${formatDay(new Date(`${t.date}T12:00`).getTime())}: ${t.targetCalories.toLocaleString()} kcal.`).join('')}
      </p>
      <p className="cl-item__meta">
        {byTrainer
          ? 'You set their targets: they see them but cannot change them.'
          : 'Once you set a target, only you can change it; they keep seeing it in their app.'}
      </p>

      <div className="cl-row-inline">
        <div className="cl-field">
          <label className="cl-label" htmlFor="cl-kcal">kcal a day</label>
          <input
            id="cl-kcal"
            className="input cl-kcal"
            type="number"
            inputMode="numeric"
            min={800}
            max={10000}
            step={10}
            value={kcal}
            disabled={!canWrite}
            onChange={e => setKcal(e.target.value)}
          />
        </div>
        <div className="cl-field">
          <label className="cl-label" htmlFor="cl-from">From</label>
          <input id="cl-from" className="input cl-date" type="date" value={from} disabled={!canWrite} onChange={e => setFrom(e.target.value)} />
        </div>
      </div>
      <div className="cl-field">
        <label className="cl-label" htmlFor="cl-target-note">Note (optional)</label>
        <input
          id="cl-target-note"
          className="input"
          maxLength={300}
          placeholder="Why this target"
          value={note}
          disabled={!canWrite}
          onChange={e => setNote(e.target.value)}
        />
      </div>
      {kcal !== '' && !valid && <div className="cl-hint cl-hint--error">Enter a whole number between 800 and 10,000.</div>}
      {error && <div className="cl-hint cl-hint--error">{error}</div>}
      <button className="btn btn-primary btn-sm" disabled={!canWrite || busy || !valid} onClick={save}>
        {busy ? 'Saving…' : 'Set target'}
      </button>
    </section>
  );
}

/** Who looks after the client: shown to them, and the "My clients" filter. Any coach may change it. */
function LeadCoachCard({ client, coaches, me, canWrite, onNotice }: {
  client: Client;
  coaches: Client[];
  me: string;
  canWrite: boolean;
  onNotice: (n: Notice) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = client.leadCoachId ?? '';

  async function pick(uid: string) {
    setBusy(true);
    setError(null);
    try {
      await trainerSetLeadCoach({ uid: client.uid, coachUid: uid || null });
      const coach = coaches.find(c => c.uid === uid);
      onNotice({ text: uid ? `${coach ? (coach.uid === me ? 'You are' : `${clientName(coach)} is`) : 'A coach is'} now ${clientName(client)}'s lead coach.` : 'No lead coach.' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="cl-card">
      <div className="cl-card__title">Lead coach</div>
      <div className="cl-row-inline">
        <select
          className="input cl-select"
          aria-label="Lead coach"
          value={current}
          disabled={!canWrite || busy}
          onChange={e => void pick(e.target.value)}
        >
          <option value="">No lead coach</option>
          {coaches.map(c => (
            <option key={c.uid} value={c.uid}>{clientName(c)}{c.uid === me ? ' (you)' : ''}</option>
          ))}
        </select>
        {current !== me && canWrite && (
          <button className="btn outline btn-sm" disabled={busy} onClick={() => void pick(me)}>Make me lead coach</button>
        )}
      </div>
      <span className="cl-item__meta">Shown to the client. Every coach on the team can still see and coach them.</span>
      {error && <div className="cl-hint cl-hint--error">{error}</div>}
    </section>
  );
}
