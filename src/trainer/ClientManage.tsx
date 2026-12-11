import { useState } from 'react';
import { addMonthsInput, dateInputFromExpiry, expiryFromDateInput } from '../admin/model';
import { formatDay } from './model';
import type { Modules } from '../access/types';
import { clientName, removeClient, updateClient } from './data';
import type { Client } from './data';
import type { Notice } from './ClientsView';

/** Change a client's modules and access end date, or remove them (spec §3, Phase 7a). */
export function ClientManage({ client, planModules, trainerExpiresAt, canWrite, onNotice, onRemoved }: {
  client: Client;
  planModules: Modules;
  trainerExpiresAt: number | null;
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

  const maxUntil = trainerExpiresAt ? dateInputFromExpiry(trainerExpiresAt) : undefined;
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
      onNotice({ text: `${clientName(client)} is no longer your client.` });
      onRemoved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove.');
      setBusy(null);
    }
  }

  return (
    <div className="cl-manage">
      <section className="cl-card">
        <div className="cl-card__title">Access</div>
        {!canWrite && <div className="cl-hint">Your subscription has ended, so you can't change clients.</div>}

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
                {!planModules[m] && <span className="cl-item__meta"> (not in your plan)</span>}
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
            {trainerExpiresAt ? `At most your own last day, ${formatDay(trainerExpiresAt - 1)}. ` : ''}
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

      <section className="cl-card cl-card--danger">
        <div className="cl-card__title">Remove client</div>
        <p className="cl-item__meta">
          {clientName(client)} stops being your client and frees a seat. You lose access to their data at once; they
          keep it, and their account waits for the admin to give them access of their own.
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
