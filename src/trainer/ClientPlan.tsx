import { useState } from 'react';
import { formatDisplayDate, today } from '../lib/date';
import type { AssignedWorkout, PlanDay, Workout } from '../types';
import type { SessionSummary } from '../stats/derive';
import { moveAssigned, removeAssigned, useClientDocsBetween } from './data';
import { monthCells, monthLabel, shiftMonth, weekStart } from './model';
import type { Notice } from './ClientsView';

interface Props {
  clientUid: string;
  ownWorkouts: Workout[];
  /** Every finished session of the client (from their stats). */
  summaries: SessionSummary[];
  canPlan: boolean;
  onPlan: (dates: string[]) => void;
  /** Copy the week that starts on this Sunday. */
  onCopyWeek: (weekStart: string) => void;
  onNotice: (n: Notice) => void;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

/** Month calendar of the trainer's planned workouts, the client's own plan and done sessions. */
export function ClientPlan({ clientUid, ownWorkouts, summaries, canPlan, onPlan, onCopyWeek, onNotice }: Props) {
  const now = new Date();
  const [{ year, month }, setMonth] = useState({ year: now.getFullYear(), month: now.getMonth() });
  const [selected, setSelected] = useState<string>(today());
  const cells = monthCells(year, month);
  const days = cells.filter((d): d is string => d !== null);
  // Only the month on screen (and the selected day, which is in it).
  const assigned = useClientDocsBetween<AssignedWorkout>(clientUid, 'assignedWorkouts', days[0], days[days.length - 1]).docs;
  const ownPlan = useClientDocsBetween<PlanDay>(clientUid, 'plan', days[0], days[days.length - 1]).docs;
  const sessions = summaries;

  const byDate = <T extends { date: string }>(list: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of list) m.set(x.date, [...(m.get(x.date) ?? []), x]);
    return m;
  };
  const assignedByDate = byDate(assigned);
  const sessionsByDate = byDate(sessions);
  const planByDate = new Map(ownPlan.map(p => [p.date, p]));
  const workoutName = new Map(ownWorkouts.map(w => [w.id, w.name]));
  const doneAssigned = new Set(sessions.map(s => s.assignedId).filter(Boolean));

  const todayStr = today();

  /** Moves the calendar; the selected day stays in it (today, or the 1st). */
  function goMonth(delta: number) {
    const m = shiftMonth(year, month, delta);
    setMonth(m);
    const t = today();
    const prefix = `${m.year}-${String(m.month + 1).padStart(2, '0')}`;
    setSelected(t.startsWith(prefix) ? t : `${prefix}-01`);
  }

  return (
    <div className="cl-plan">
      <div className="cl-plan__bar">
        <button className="icon-btn" aria-label="Previous month" onClick={() => goMonth(-1)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6" /></svg>
        </button>
        <span className="cl-plan__month">{monthLabel(year, month)}</span>
        <button className="icon-btn" aria-label="Next month" onClick={() => goMonth(1)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6" /></svg>
        </button>
        <button className="btn ghost btn-sm" onClick={() => { setMonth({ year: now.getFullYear(), month: now.getMonth() }); setSelected(todayStr); }}>Today</button>
        {canPlan && (
          <span className="cl-plan__add">
            <button className="btn outline btn-sm" onClick={() => onCopyWeek(weekStart(selected))}>Copy week…</button>
            <button className="btn btn-primary btn-sm" onClick={() => onPlan([])}>Plan workouts</button>
          </span>
        )}
      </div>

      <div className="cl-cal">
        {WEEKDAYS.map(d => <div key={d} className="cl-cal__wd">{d}</div>)}
        {cells.map((date, i) => {
          if (!date) return <div key={`pad-${i}`} className="cl-cal__cell is-pad" />;
          const items = assignedByDate.get(date) ?? [];
          const own = planByDate.get(date)?.workouts ?? [];
          const extra = (sessionsByDate.get(date) ?? []).filter(s => !s.assignedId);
          return (
            <button
              key={date}
              className={`cl-cal__cell${date === selected ? ' is-selected' : ''}${date === todayStr ? ' is-today' : ''}`}
              onClick={() => setSelected(date)}
              aria-label={formatDisplayDate(date)}
            >
              <span className="cl-cal__num">{Number(date.slice(8))}</span>
              {items.map(a => (
                <span key={a.id} className={`cl-pill cl-pill--assigned${doneAssigned.has(a.id) ? ' is-done' : ''}`}>{a.workout.name}</span>
              ))}
              {own.map((pw, j) => <span key={`own-${j}`} className="cl-pill cl-pill--own">{workoutName.get(pw.workoutId) ?? 'Own plan'}</span>)}
              {extra.length > 0 && <span className="cl-pill cl-pill--done">{extra.length === 1 ? extra[0].workoutName : `${extra.length} workouts`}</span>}
            </button>
          );
        })}
      </div>

      <DayPanel
        key={selected}
        date={selected}
        clientUid={clientUid}
        assigned={assignedByDate.get(selected) ?? []}
        own={(planByDate.get(selected)?.workouts ?? []).map(pw => workoutName.get(pw.workoutId) ?? 'A workout of their own')}
        sessions={sessionsByDate.get(selected) ?? []}
        doneAssigned={doneAssigned}
        canPlan={canPlan}
        onPlan={() => onPlan([selected])}
        onNotice={onNotice}
      />

      <div className="cl-legend">
        <span><i className="cl-pill cl-pill--assigned" /> Planned by you</span>
        <span><i className="cl-pill cl-pill--assigned is-done" /> Done</span>
        <span><i className="cl-pill cl-pill--own" /> Their own plan</span>
        <span><i className="cl-pill cl-pill--done" /> Other workouts logged</span>
      </div>
    </div>
  );
}

function DayPanel({ date, clientUid, assigned, own, sessions, doneAssigned, canPlan, onPlan, onNotice }: {
  date: string;
  clientUid: string;
  assigned: AssignedWorkout[];
  own: string[];
  sessions: SessionSummary[];
  doneAssigned: Set<string | null | undefined>;
  canPlan: boolean;
  onPlan: () => void;
  onNotice: (n: Notice) => void;
}) {
  const [moving, setMoving] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState(date);
  const extra = sessions.filter(s => !s.assignedId);

  function act(p: Promise<void>, done: string) {
    // Shows at once through the local cache; report only a refusal.
    p.catch((e: Error) => onNotice({ text: `Not saved: ${e.message}`, error: true }));
    onNotice({ text: done });
  }

  return (
    <div className="cl-day">
      <div className="cl-day__head">
        <span className="cl-day__date">{formatDisplayDate(date)}</span>
        {canPlan && <button className="btn outline btn-sm" onClick={onPlan}>Plan a workout this day</button>}
      </div>

      {assigned.length === 0 && own.length === 0 && extra.length === 0 && (
        <div className="cl-day__empty">Nothing planned or logged.</div>
      )}

      {assigned.map(a => {
        const done = doneAssigned.has(a.id);
        const exCount = a.workout.groups.reduce((n, g) => n + g.blocks.length, 0);
        return (
          <div key={a.id} className={`cl-item cl-item--assigned${done ? ' is-done' : ''}`}>
            <div className="cl-item__main">
              <span className="cl-item__name">{a.workout.name}</span>
              <span className="cl-item__meta">
                {exCount} exercise{exCount === 1 ? '' : 's'}{a.note ? ` · ${a.note}` : ''} · {done ? 'Done' : 'Planned by you'}
              </span>
            </div>
            {canPlan && !done && (
              moving === a.id ? (
                <div className="cl-item__actions">
                  <input className="input cl-date" type="date" value={moveTo} onChange={e => setMoveTo(e.target.value)} aria-label="Move to" />
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={!moveTo || moveTo === date}
                    onClick={() => { act(moveAssigned(clientUid, a, moveTo), `Moved to ${formatDisplayDate(moveTo)}.`); setMoving(null); }}
                  >Move</button>
                  <button className="btn ghost btn-sm" onClick={() => setMoving(null)}>Cancel</button>
                </div>
              ) : (
                <div className="cl-item__actions">
                  <button className="btn ghost btn-sm" onClick={() => { setMoving(a.id); setMoveTo(date); }}>Move</button>
                  <button className="btn ghost btn-sm" onClick={() => act(removeAssigned(clientUid, a.id), `Removed ${a.workout.name}.`)}>Remove</button>
                </div>
              )
            )}
          </div>
        );
      })}

      {own.map((name, i) => (
        <div key={`own-${i}`} className="cl-item cl-item--own">
          <div className="cl-item__main">
            <span className="cl-item__name">{name}</span>
            <span className="cl-item__meta">Their own plan</span>
          </div>
        </div>
      ))}

      {extra.map(s => (
        <div key={s.id} className="cl-item cl-item--done">
          <div className="cl-item__main">
            <span className="cl-item__name">{s.workoutName}</span>
            <span className="cl-item__meta">Logged{s.unplanned ? ' (freestyle)' : ''}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
