import { useState } from 'react';
import { formatDisplayDate, today } from '../lib/date';
import type { AssignedWorkout, PlanDay, SessionComment, Workout } from '../types';
import { summariesFromDocs } from '../stats/derive';
import type { SessionSummary } from '../stats/derive';
import { useClientDocsBetween, useClientDocsIn, useClientStats } from './data';
import { AssignedDetail, SessionById } from './PlanDetails';
import { monthCells, monthLabel, shiftMonth, trainingDocIds, weekStart } from './model';
import type { Notice } from './ClientsView';

interface Props {
  clientUid: string;
  canPlan: boolean;
  trainer: { uid: string; name: string };
  /** Rules: an active trainer, and the client's Workouts module on. */
  canComment: boolean;
  onPlan: (dates: string[]) => void;
  /** Edit one planned workout (this client, this day). */
  onEditAssigned: (a: AssignedWorkout) => void;
  /** Copy the week that starts on this Sunday. */
  onCopyWeek: (weekStart: string) => void;
  onNotice: (n: Notice) => void;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

/** Month calendar of the trainer's planned workouts, the client's own plan and done sessions. */
type Open = { kind: 'assigned'; id: string } | { kind: 'session'; id: string; back: Open | null };

export function ClientPlan({ clientUid, canPlan, trainer, canComment, onPlan, onEditAssigned, onCopyWeek, onNotice }: Props) {
  const now = new Date();
  const [open, setOpen] = useState<Open | null>(null);
  const [{ year, month }, setMonth] = useState({ year: now.getFullYear(), month: now.getMonth() });
  const [selected, setSelected] = useState<string>(today());
  const cells = monthCells(year, month);
  const days = cells.filter((d): d is string => d !== null);
  // Only the month on screen (and the selected day, which is in it).
  const assigned = useClientDocsBetween<AssignedWorkout>(clientUid, 'assignedWorkouts', days[0], days[days.length - 1]).docs;
  const ownPlan = useClientDocsBetween<PlanDay>(clientUid, 'plan', days[0], days[days.length - 1]).docs;
  // Done sessions from the month's stats doc; templates only those the month's own plan names;
  // comments only on the month's sessions.
  const stats = useClientStats(clientUid, trainingDocIds(days[0], days[days.length - 1]));
  const sessions = summariesFromDocs(stats.docs).filter(x => x.date >= days[0] && x.date <= days[days.length - 1]);
  const ownWorkouts = useClientDocsIn<Workout>(clientUid, 'workouts', 'id', ownPlan.flatMap(p => p.workouts.map(w => w.workoutId))).docs;
  const comments = useClientDocsIn<SessionComment>(clientUid, 'sessionComments', 'sessionId', sessions.map(x => x.id)).docs;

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
  const sessionOf = (assignedId: string) => sessions.find(s => s.assignedId === assignedId)?.id ?? null;

  const todayStr = today();

  /** Moves the calendar; the selected day stays in it (today, or the 1st). */
  function goMonth(delta: number) {
    const m = shiftMonth(year, month, delta);
    setMonth(m);
    const t = today();
    const prefix = `${m.year}-${String(m.month + 1).padStart(2, '0')}`;
    setSelected(t.startsWith(prefix) ? t : `${prefix}-01`);
  }

  if (open?.kind === 'assigned') {
    const a = assigned.find(x => x.id === open.id);
    if (a) {
      return (
        <AssignedDetail
          clientUid={clientUid}
          coach={trainer}
          assigned={a}
          doneSessionId={sessionOf(a.id)}
          canPlan={canPlan}
          onBack={() => setOpen(null)}
          onEdit={() => onEditAssigned(a)}
          onOpenSession={id => setOpen({ kind: 'session', id, back: open })}
          onNotice={onNotice}
        />
      );
    }
  }
  if (open?.kind === 'session') {
    return (
      <SessionById
        clientUid={clientUid}
        sessionId={open.id}
        comments={comments}
        trainer={trainer}
        canComment={canComment}
        onBack={() => setOpen(open.back)}
        onNotice={onNotice}
      />
    );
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
        assigned={assignedByDate.get(selected) ?? []}
        own={(planByDate.get(selected)?.workouts ?? []).map(pw => workoutName.get(pw.workoutId) ?? 'A workout of their own')}
        sessions={sessionsByDate.get(selected) ?? []}
        doneAssigned={doneAssigned}
        commentCount={id => comments.filter(c => c.sessionId === id).length}
        canPlan={canPlan}
        onPlan={() => onPlan([selected])}
        onOpenAssigned={id => setOpen({ kind: 'assigned', id })}
        onOpenSession={id => setOpen({ kind: 'session', id, back: null })}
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

function DayPanel({ date, assigned, own, sessions, doneAssigned, commentCount, canPlan, onPlan, onOpenAssigned, onOpenSession }: {
  date: string;
  assigned: AssignedWorkout[];
  own: string[];
  sessions: SessionSummary[];
  doneAssigned: Set<string | null | undefined>;
  commentCount: (sessionId: string) => number;
  canPlan: boolean;
  onPlan: () => void;
  onOpenAssigned: (id: string) => void;
  onOpenSession: (id: string) => void;
}) {
  const extra = sessions.filter(s => !s.assignedId || !assigned.some(a => a.id === s.assignedId));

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
          <button key={a.id} className={`cl-item cl-item--button cl-item--assigned${done ? ' is-done' : ''}`} onClick={() => onOpenAssigned(a.id)}>
            <div className="cl-item__main">
              <span className="cl-item__name">{a.workout.name}</span>
              <span className="cl-item__meta">
                {exCount} exercise{exCount === 1 ? '' : 's'}{a.note ? ` · ${a.note}` : ''} · {done ? 'Done' : 'Planned by you'}
              </span>
            </div>
            <span className="cl-item__chevron" aria-hidden="true">›</span>
          </button>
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

      {extra.map(s => {
        const n = commentCount(s.id);
        return (
          <button key={s.id} className="cl-item cl-item--button cl-item--done" onClick={() => onOpenSession(s.id)}>
            <div className="cl-item__main">
              <span className="cl-item__name">{s.workoutName}</span>
              <span className="cl-item__meta">
                Logged{s.unplanned ? ' (freestyle)' : ''}{s.exercises.length ? ` · ${s.exercises.length} exercises` : ''}
              </span>
            </div>
            {n > 0 && <span className="cl-badge cl-badge--note">{n} comment{n === 1 ? '' : 's'}</span>}
            <span className="cl-item__chevron" aria-hidden="true">›</span>
          </button>
        );
      })}
    </div>
  );
}
