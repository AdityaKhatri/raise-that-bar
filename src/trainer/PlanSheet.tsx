import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal/Modal';
import { getAllWorkouts } from '../db/workouts';
import { formatDisplayDate, today } from '../lib/date';
import type { Modules } from '../access/types';
import type { Exercise, Workout } from '../types';
import { buildAssigned, clientName, planWorkouts } from './data';
import type { Client } from './data';
import { effectiveModules, monthCells, monthLabel, shiftMonth } from './model';
import { useTeamWorkouts } from './teamWorkouts';
import type { Notice } from './ClientsView';

export interface PlanRequest {
  /** Preselected clients and days; empty = choose in the sheet. */
  clientUids: string[];
  dates: string[];
  /** Preselected workout (one of the coach's own or the team's). */
  workoutId?: string;
}

interface Props {
  request: PlanRequest;
  /** The coach's team: its shared workouts are offered too (ADR 0005). */
  orgId: string;
  clients: Client[];
  planModules: Modules;
  trainer: { uid: string; name: string };
  library: Map<string, Exercise>;
  onClose: () => void;
  onNotice: (n: Notice) => void;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

/**
 * Plan one of the coach's own or the team's workouts on one or more days for
 * one or more clients (spec §6a): one assignedWorkouts doc per client per day.
 */
export function PlanSheet({ request, orgId, clients, planModules, trainer, library, onClose, onNotice }: Props) {
  const [own, setOwn] = useState<Workout[] | null>(null);
  const team = useTeamWorkouts(orgId);
  const [search, setSearch] = useState('');
  const [workoutId, setWorkoutId] = useState<string | null>(request.workoutId ?? null);
  const [dates, setDates] = useState<Set<string>>(new Set(request.dates));
  const eligible = clients.filter(c => effectiveModules(c, planModules).workout);
  const [chosen, setChosen] = useState<Set<string>>(
    new Set(request.clientUids.length ? request.clientUids : eligible.length === 1 ? [eligible[0].uid] : []),
  );
  const [note, setNote] = useState('');
  const start = request.dates[0] ? new Date(`${request.dates[0]}T00:00`) : new Date();
  const [{ year, month }, setMonth] = useState({ year: start.getFullYear(), month: start.getMonth() });

  useEffect(() => {
    getAllWorkouts().then(all => setOwn(all.filter(w => !w.archived).sort((a, b) => a.name.localeCompare(b.name))));
  }, []);

  const teamWorkouts = team.workouts.filter(w => !w.archived);
  // The coach's own while the team's load (or fail to): planning never waits on them.
  const workouts: Workout[] | null = own && [...teamWorkouts, ...own];
  const fromTeam = new Set(teamWorkouts.map(w => w.id));
  const workout = workouts?.find(w => w.id === workoutId) ?? null;
  const shown = (workouts ?? []).filter(w => !search || w.name.toLowerCase().includes(search.toLowerCase()));
  const total = dates.size * chosen.size;
  const todayStr = today();

  function toggle<T>(set: Set<T>, v: T): Set<T> {
    const next = new Set(set);
    if (next.has(v)) next.delete(v); else next.add(v);
    return next;
  }

  function submit() {
    if (!workout) return;
    const list = [...dates].sort();
    const uids = [...chosen];
    // A team workout brings snapshots of custom exercises the coach may not have.
    const tw = teamWorkouts.find(w => w.id === workout.id);
    const exercises = tw ? new Map([...tw.exercises.map(e => [e.id, e] as const), ...library]) : library;
    planWorkouts(uids, date => buildAssigned(workout, exercises, date, note.trim(), trainer), list)
      .catch((e: Error) => onNotice({ text: e.message, error: true }));
    // The workouts appear at once from the local cache; a refusal is reported above.
    onNotice({ text: `Planned ${workout.name} on ${list.length} day${list.length === 1 ? '' : 's'} for ${uids.length} client${uids.length === 1 ? '' : 's'}.` });
    onClose();
  }

  return (
    <Modal open onClose={onClose} title="Plan workouts" size="lg">
      <div className="cl-sheet">
        <section className="cl-sheet__step">
          <div className="cl-sheet__label">1. Workout</div>
          {workouts === null ? (
            <div className="cl-item__meta">Loading your workouts…</div>
          ) : workouts.length === 0 ? (
            <div className="cl-hint">You and your team have no workout templates yet. Create one in the Workouts tab, then plan it here.</div>
          ) : (
            <>
              <input className="input" type="search" placeholder="Search workouts" value={search} onChange={e => setSearch(e.target.value)} />
              <div className="cl-pick">
                {shown.map(w => {
                  const n = w.groups.reduce((a, g) => a + g.blocks.length, 0);
                  return (
                    <button key={w.id} className={`cl-pick__row${w.id === workoutId ? ' is-on' : ''}`} onClick={() => setWorkoutId(w.id)} aria-pressed={w.id === workoutId}>
                      <span className="cl-item__name">{w.name}</span>
                      <span className="cl-item__meta">{fromTeam.has(w.id) ? 'Team · ' : ''}{n} exercise{n === 1 ? '' : 's'}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </section>

        <section className="cl-sheet__step">
          <div className="cl-sheet__label">2. Days <span className="cl-item__meta">({dates.size} picked)</span></div>
          <div className="cl-plan__bar">
            <button className="icon-btn" aria-label="Previous month" onClick={() => setMonth(shiftMonth(year, month, -1))}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6" /></svg>
            </button>
            <span className="cl-plan__month">{monthLabel(year, month)}</span>
            <button className="icon-btn" aria-label="Next month" onClick={() => setMonth(shiftMonth(year, month, 1))}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6" /></svg>
            </button>
            {dates.size > 0 && <button className="btn ghost btn-sm" onClick={() => setDates(new Set())}>Clear</button>}
          </div>
          <div className="cl-cal cl-cal--mini">
            {WEEKDAYS.map(d => <div key={d} className="cl-cal__wd">{d}</div>)}
            {monthCells(year, month).map((date, i) => date ? (
              <button
                key={date}
                className={`cl-cal__cell${dates.has(date) ? ' is-picked' : ''}${date === todayStr ? ' is-today' : ''}${date < todayStr ? ' is-past' : ''}`}
                aria-pressed={dates.has(date)}
                aria-label={formatDisplayDate(date)}
                onClick={() => setDates(d => toggle(d, date))}
              >
                <span className="cl-cal__num">{Number(date.slice(8))}</span>
              </button>
            ) : <div key={`pad-${i}`} className="cl-cal__cell is-pad" />)}
          </div>
        </section>

        <section className="cl-sheet__step">
          <div className="cl-sheet__label">3. Clients</div>
          <div className="cl-checks cl-checks--col">
            {clients.map(c => {
              const ok = effectiveModules(c, planModules).workout;
              return (
                <label key={c.uid} className={`cl-check${ok ? '' : ' is-off'}`}>
                  <input type="checkbox" checked={chosen.has(c.uid)} disabled={!ok} onChange={() => setChosen(s => toggle(s, c.uid))} />
                  {clientName(c)}
                  {!ok && <span className="cl-item__meta"> (Workouts module off)</span>}
                </label>
              );
            })}
          </div>
        </section>

        <section className="cl-sheet__step">
          <label className="cl-sheet__label" htmlFor="cl-note">4. Note <span className="cl-item__meta">(optional, shown to the client)</span></label>
          <input id="cl-note" className="input" maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Keep 2 reps in reserve" />
        </section>

        <div className="cl-sheet__foot">
          <button className="btn ghost btn-sm" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary btn-sm" disabled={!workout || total === 0} onClick={submit}>
            {total === 0 ? 'Plan' : `Plan ${total} workout${total === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
