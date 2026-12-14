import { useState } from 'react';
import { Modal } from '../components/Modal/Modal';
import { formatDisplayDate } from '../lib/date';
import { uid as newId } from '../lib/ids';
import type { Modules } from '../access/types';
import type { AssignedWorkout } from '../types';
import { clientName, useClientDocsBetween, writeAssigned } from './data';
import type { Client } from './data';
import { addDays, copyWeek, daysBetween, effectiveModules, weekLabel } from './model';
import type { Notice } from './ClientsView';

export interface CopyWeekRequest {
  sourceUid: string;
  /** Sunday of the week to copy. */
  weekStart: string;
}

interface Props {
  request: CopyWeekRequest;
  clients: Client[];
  planModules: Modules;
  trainer: { uid: string; name: string };
  onClose: () => void;
  onNotice: (n: Notice) => void;
}

/**
 * Copy the workouts the trainer planned in one week for one client to another
 * week, for that client and/or others (spec §6a, Phase 7b). Same weekdays; each
 * copy is a new assignedWorkouts doc. What the client planned themselves is not
 * copied.
 */
export function CopyWeekSheet({ request, clients, planModules, trainer, onClose, onNotice }: Props) {
  const source = clients.find(c => c.uid === request.sourceUid);
  const [from, setFrom] = useState(request.weekStart);
  // Only the source week's planned workouts.
  const assigned = useClientDocsBetween<AssignedWorkout>(request.sourceUid, 'assignedWorkouts', from, addDays(from, 6));
  const [to, setTo] = useState(addDays(request.weekStart, 7));
  const [chosen, setChosen] = useState<Set<string>>(new Set([request.sourceUid]));

  const preview = copyWeek(assigned.docs, from, to, trainer, () => '', 0);
  const total = preview.length * chosen.size;
  const sameWeekSameClient = from === to && chosen.has(request.sourceUid);

  function submit() {
    const uids = [...chosen];
    const now = Date.now();
    writeAssigned(uids, () => copyWeek(assigned.docs, from, to, trainer, () => newId('aw'), now))
      .catch((e: Error) => onNotice({ text: e.message, error: true }));
    // The copies appear at once from the local cache; a refusal is reported above.
    onNotice({ text: `Copied ${preview.length} workout${preview.length === 1 ? '' : 's'} to the week of ${weekLabel(to)} for ${uids.length} client${uids.length === 1 ? '' : 's'}.` });
    onClose();
  }

  const weekPicker = (label: string, value: string, set: (v: string) => void) => (
    <div className="cl-plan__bar">
      <button className="icon-btn" aria-label={`${label}: previous week`} onClick={() => set(addDays(value, -7))}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6" /></svg>
      </button>
      <span className="cl-plan__month">{weekLabel(value)}</span>
      <button className="icon-btn" aria-label={`${label}: next week`} onClick={() => set(addDays(value, 7))}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6" /></svg>
      </button>
    </div>
  );

  return (
    <Modal open onClose={onClose} title="Copy a week" size="lg">
      <div className="cl-sheet">
        <section className="cl-sheet__step">
          <div className="cl-sheet__label">1. Week to copy {source ? <span className="cl-item__meta">({clientName(source)})</span> : null}</div>
          {weekPicker('Week to copy', from, setFrom)}
          {!assigned.loaded ? (
            <div className="cl-item__meta">Loading…</div>
          ) : preview.length === 0 ? (
            <div className="cl-hint">You planned nothing for {source ? clientName(source) : 'this client'} that week.</div>
          ) : (
            <div className="cl-pick">
              {preview.map((a, i) => (
                <div key={i} className="cl-pick__row">
                  <span className="cl-item__name">{a.workout.name}</span>
                  <span className="cl-item__meta">{formatDisplayDate(addDays(a.date, -daysBetween(from, to)))} → {formatDisplayDate(a.date)}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="cl-sheet__step">
          <div className="cl-sheet__label">2. Copy to the week of</div>
          {weekPicker('Copy to', to, setTo)}
        </section>

        <section className="cl-sheet__step">
          <div className="cl-sheet__label">3. For</div>
          <div className="cl-checks cl-checks--col">
            {clients.map(c => {
              const ok = effectiveModules(c, planModules).workout;
              return (
                <label key={c.uid} className={`cl-check${ok ? '' : ' is-off'}`}>
                  <input
                    type="checkbox"
                    checked={chosen.has(c.uid)}
                    disabled={!ok}
                    onChange={() => setChosen(s => {
                      const next = new Set(s);
                      if (next.has(c.uid)) next.delete(c.uid); else next.add(c.uid);
                      return next;
                    })}
                  />
                  {clientName(c)}
                  {!ok && <span className="cl-item__meta"> (Workouts module off)</span>}
                </label>
              );
            })}
          </div>
          {sameWeekSameClient && <div className="cl-hint">Copying a week onto itself plans each workout twice for {source ? clientName(source) : 'this client'}.</div>}
        </section>

        <div className="cl-sheet__foot">
          <button className="btn ghost btn-sm" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary btn-sm" disabled={total === 0} onClick={submit}>
            {total === 0 ? 'Copy' : `Copy ${total} workout${total === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
