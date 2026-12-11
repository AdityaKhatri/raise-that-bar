import { useState } from 'react';
import { formatDisplayDate, formatDuration } from '../lib/date';
import type { AssignedWorkout, Session } from '../types';
import { exerciseCount, formatSet, sessionVolume } from './model';

/** A client's finished sessions, newest first, with a read-only detail. */
export function ClientSessions({ sessions, loaded, assigned }: {
  sessions: Session[];
  loaded: boolean;
  assigned: AssignedWorkout[];
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const plannedIds = new Set(assigned.map(a => a.id));
  const open = sessions.find(s => s.id === openId) ?? null;

  if (open) return <SessionDetail session={open} planned={!!open.assignedId && plannedIds.has(open.assignedId)} onBack={() => setOpenId(null)} />;

  if (!loaded) return <div className="cl-empty">Loading workouts…</div>;
  if (sessions.length === 0) return <div className="cl-empty">No workouts logged yet.</div>;

  return (
    <div className="cl-sessions">
      {sessions.map(s => {
        const volume = sessionVolume(s);
        return (
          <button key={s.id} className="cl-item cl-item--button" onClick={() => setOpenId(s.id)}>
            <div className="cl-item__main">
              <span className="cl-item__name">{s.workoutName}</span>
              <span className="cl-item__meta">
                {formatDisplayDate(s.date)} · {exerciseCount(s)} exercises
                {volume > 0 ? ` · ${volume.toLocaleString()} kg` : ''}
                {s.durationMs ? ` · ${formatDuration(s.durationMs)}` : ''}
              </span>
            </div>
            {s.assignedId && plannedIds.has(s.assignedId) && <span className="cl-badge cl-badge--ok">Your plan</span>}
          </button>
        );
      })}
    </div>
  );
}

function SessionDetail({ session, planned, onBack }: { session: Session; planned: boolean; onBack: () => void }) {
  return (
    <div className="cl-session">
      <div className="cl-session__head">
        <button className="btn ghost btn-sm" onClick={onBack}>← All workouts</button>
      </div>
      <div className="cl-session__title">{session.workoutName}</div>
      <div className="cl-item__meta">
        {formatDisplayDate(session.date)}
        {session.durationMs ? ` · ${formatDuration(session.durationMs)}` : ''}
        {sessionVolume(session) > 0 ? ` · ${sessionVolume(session).toLocaleString()} kg volume` : ''}
        {planned ? ' · From your plan' : ''}
      </div>
      {session.notes && <p className="cl-session__notes">{session.notes}</p>}

      {session.groups.map(g => (
        <div key={g.id} className="cl-session__group">
          <div className="cl-session__gname">{g.name}</div>
          {g.blocks.map(b => (
            <div key={b.id} className={`cl-session__block${b.skipped ? ' is-skipped' : ''}`}>
              <div className="cl-session__ex">
                {b.exerciseName}
                {b.skipped && <span className="cl-item__meta"> · skipped{b.skipReason ? `: ${b.skipReason}` : ''}</span>}
              </div>
              {!b.skipped && (
                <ol className="cl-session__sets">
                  {b.sets.map((st, i) => (
                    <li key={i} className={st.completed ? '' : 'is-open'}>
                      {formatSet(st)}{st.completed ? '' : ' (not done)'}{st.notes ? ` · ${st.notes}` : ''}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
