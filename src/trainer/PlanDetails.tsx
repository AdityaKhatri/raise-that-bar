import { useState } from 'react';
import { formatDisplayDate } from '../lib/date';
import type { AssignedWorkout, Session, SessionComment } from '../types';
import { moveAssigned, removeAssigned, useClientDoc } from './data';
import { formatTarget } from './model';
import { SessionComments, SessionDetail } from './ClientSessions';
import type { Notice } from './ClientsView';

/**
 * A workout the trainer planned for the client, in full: groups, exercises,
 * targets and notes, with Edit (until it is done), Move and Remove. From the
 * Plan tab's day panel, on phones as on wide screens.
 */
export function AssignedDetail({ clientUid, coach, assigned: a, doneSessionId, canPlan, onBack, onEdit, onOpenSession, onNotice }: {
  clientUid: string;
  coach: { uid: string; name: string };
  assigned: AssignedWorkout;
  /** The session the client started from it, if they did. */
  doneSessionId: string | null;
  canPlan: boolean;
  onBack: () => void;
  onEdit: () => void;
  onOpenSession: (id: string) => void;
  onNotice: (n: Notice) => void;
}) {
  const [moving, setMoving] = useState(false);
  const [moveTo, setMoveTo] = useState(a.date);
  const done = doneSessionId !== null;
  const blocks = a.workout.groups.reduce((n, g) => n + g.blocks.length, 0);

  function act(p: Promise<void>, text: string) {
    // Shows at once through the local cache; report only a refusal.
    p.catch((e: Error) => onNotice({ text: `Not saved: ${e.message}`, error: true }));
    onNotice({ text });
  }

  return (
    <div className="cl-session cl-planned">
      <div className="cl-session__head">
        <button className="btn ghost btn-sm" onClick={onBack}>← Calendar</button>
      </div>
      <div className="cl-session__title">{a.workout.name}</div>
      <div className="cl-item__meta">
        {formatDisplayDate(a.date)} · {blocks} exercise{blocks === 1 ? '' : 's'} · {done ? 'Done' : `Planned by ${a.assignedBy === coach.uid ? 'you' : a.assignedByName || 'a coach'}`}
        {!done && a.updatedBy && a.updatedBy !== a.assignedBy && ` · edited by ${a.updatedBy === coach.uid ? 'you' : a.updatedByName || 'a coach'}`}
      </div>
      {a.note && <p className="cl-session__notes"><strong>Note for the day:</strong> {a.note}</p>}
      {a.workout.notes && <p className="cl-session__notes">{a.workout.notes}</p>}

      <div className="cl-row-inline cl-planned__actions">
        {done && <button className="btn btn-primary btn-sm" onClick={() => onOpenSession(doneSessionId)}>See what they did</button>}
        {canPlan && !done && !moving && (
          <>
            <button className="btn btn-primary btn-sm" onClick={onEdit}>Edit for this day</button>
            <button className="btn outline btn-sm" onClick={() => { setMoving(true); setMoveTo(a.date); }}>Move</button>
            <button className="btn ghost btn-sm" onClick={() => { act(removeAssigned(clientUid, a.id), `Removed ${a.workout.name}.`); onBack(); }}>Remove</button>
          </>
        )}
        {moving && (
          <>
            <input className="input cl-date" type="date" value={moveTo} onChange={e => setMoveTo(e.target.value)} aria-label="Move to" />
            <button
              className="btn btn-primary btn-sm"
              disabled={!moveTo || moveTo === a.date}
              onClick={() => { act(moveAssigned(clientUid, a, moveTo, coach), `Moved to ${formatDisplayDate(moveTo)}.`); setMoving(false); }}
            >Move</button>
            <button className="btn ghost btn-sm" onClick={() => setMoving(false)}>Cancel</button>
          </>
        )}
      </div>
      {canPlan && !done && (
        <p className="cl-item__meta">Edits change only this day's copy for this client, not your template.</p>
      )}

      {a.workout.groups.map(g => (
        <div key={g.id} className="cl-session__group">
          <div className="cl-session__gname">{g.name}</div>
          {g.blocks.length === 0 && <div className="cl-item__meta">No exercises</div>}
          {g.blocks.map(b => (
            <div key={b.id} className="cl-session__block">
              <div className="cl-session__ex">{b.exerciseName ?? b.exerciseId}</div>
              <div className="cl-planned__target">{formatTarget(b)}</div>
              {b.notes && <div className="cl-item__meta">{b.notes}</div>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** One of the client's sessions, loaded by id, with the trainer's comments. */
export function SessionById({ clientUid, sessionId, comments, trainer, canComment, onBack, onNotice }: {
  clientUid: string;
  sessionId: string;
  comments: SessionComment[];
  trainer: { uid: string; name: string };
  canComment: boolean;
  onBack: () => void;
  onNotice: (n: Notice) => void;
}) {
  const { doc: session, loaded } = useClientDoc<Session>(clientUid, 'sessions', sessionId);
  if (!loaded) return <div className="cl-empty">Loading workout…</div>;
  if (!session) {
    return (
      <div className="cl-session">
        <div className="cl-session__head"><button className="btn ghost btn-sm" onClick={onBack}>← Calendar</button></div>
        <div className="cl-empty">This workout is no longer there.</div>
      </div>
    );
  }
  return (
    <SessionDetail session={session} planned={!!session.assignedId} onBack={onBack} backLabel="← Calendar">
      <SessionComments
        clientUid={clientUid}
        sessionId={session.id}
        comments={comments.filter(c => c.sessionId === session.id)}
        trainer={trainer}
        canComment={canComment}
        onNotice={onNotice}
      />
    </SessionDetail>
  );
}
