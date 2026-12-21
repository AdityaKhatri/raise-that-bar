import { useEffect, useState } from 'react';
import { getWorkout } from '../../db/workouts';
import { formatDuration } from '../../lib/date';
import type { Session, Workout, AssignedWorkout, SessionComment } from '../../types';
import { effectiveSessionDuration } from '../Session/sessionTime';
import './Today.css';

/** "2 comments from Subina" under a done workout. */
export function CommentLine({ comments }: { comments: SessionComment[] | undefined }) {
  if (!comments?.length) return null;
  const authors = [...new Set(comments.map(c => c.authorName).filter(Boolean))];
  return (
    <div className="plan-card__comments">
      {comments.length} comment{comments.length === 1 ? '' : 's'}{authors.length ? ` from ${authors.join(', ')}` : ''}
    </div>
  );
}

/** A workout the trainer planned for this day. Read-only: the trainer moves or removes it. */
export function AssignedWorkoutCard({ assigned, doneSession, pausedSession, onEdit, onResume, onView, onViewSession, comments }: {
  assigned: AssignedWorkout;
  doneSession: Session | null;
  pausedSession: Session | null;
  onEdit: () => void;
  onResume: () => void;
  onView: () => void;
  onViewSession: (s: Session) => void;
  comments?: SessionComment[];
}) {
  const isDone = doneSession !== null;
  const isPausedMatch = pausedSession !== null && pausedSession.assignedId === assigned.id;
  const exCount = assigned.workout.groups.reduce((a, g) => a + g.blocks.length, 0);

  function handleCardClick() {
    if (isDone) onViewSession(doneSession);
    else if (isPausedMatch) onResume();
    else onView();
  }

  return (
    <div className={`plan-card plan-card--assigned plan-card--tap${isDone ? ' plan-card--done' : ''}`} onClick={handleCardClick}>
      <div className="plan-card__body">
        <div className="plan-card__name">{assigned.workout.name}</div>
        <div className="plan-card__meta">
          {`${exCount} exercise${exCount !== 1 ? 's' : ''}`}
          {assigned.note ? ` · ${assigned.note}` : ''}
          {isDone && effectiveSessionDuration(doneSession) ? ` · ${formatDuration(effectiveSessionDuration(doneSession)!)}` : ''}
        </div>
        <div className="plan-card__by">Planned by {assigned.assignedByName || 'your trainer'}</div>
        <CommentLine comments={comments} />
      </div>
      <div className="plan-card__actions" onClick={e => e.stopPropagation()}>
        {isDone ? (
          <>
            <span className="plan-card__done-badge">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              Done
            </span>
            <button className="btn outline btn-sm" onClick={e => { e.stopPropagation(); onEdit(); }}>Edit</button>
          </>
        ) : isPausedMatch ? (
          <button className="btn primary btn-sm" onClick={e => { e.stopPropagation(); onResume(); }}>Resume</button>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        )}
      </div>
    </div>
  );
}

export function PlannedWorkoutCard({ workoutId, note, doneSession, pausedSession, onEdit, onResume, onView, onViewSession, comments }: {
  workoutId: string;
  note: string;
  doneSession: Session | null;
  pausedSession: Session | null;
  onEdit: () => void;
  onResume: () => void;
  onView: (w: Workout) => void;
  onViewSession: (s: Session) => void;
  comments?: SessionComment[];
}) {
  const [workout, setWorkout] = useState<Workout | null>(null);

  useEffect(() => {
    getWorkout(workoutId).then(w => { if (w) setWorkout(w); });
  }, [workoutId]);

  const isDone = doneSession !== null;
  const isPausedMatch = pausedSession !== null && pausedSession.workoutId === workoutId;
  const name = workout?.name ?? workoutId;
  const exCount = workout ? workout.groups.reduce((a, g) => a + g.blocks.length, 0) : null;

  function handleCardClick() {
    if (isDone) onViewSession(doneSession);
    else if (isPausedMatch) onResume();
    else if (workout) onView(workout);
  }

  return (
    <div
      className={`plan-card plan-card--tap${isDone ? ' plan-card--done' : ''}`}
      onClick={handleCardClick}
    >
      <div className="plan-card__body">
        <div className="plan-card__name">{name}</div>
        <div className="plan-card__meta">
          {exCount !== null ? `${exCount} exercise${exCount !== 1 ? 's' : ''}` : ''}
          {note ? ` · ${note}` : ''}
          {isDone && doneSession && effectiveSessionDuration(doneSession) ? ` · ${formatDuration(effectiveSessionDuration(doneSession)!)}` : ''}
        </div>
        <CommentLine comments={comments} />
      </div>
      <div className="plan-card__actions" onClick={e => e.stopPropagation()}>
        {isDone ? (
          <>
            <span className="plan-card__done-badge">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              Done
            </span>
            <button className="btn outline btn-sm" onClick={e => { e.stopPropagation(); onEdit(); }}>Edit</button>
          </>
        ) : isPausedMatch ? (
          <button className="btn primary btn-sm" onClick={e => { e.stopPropagation(); onResume(); }}>Resume</button>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        )}
      </div>
    </div>
  );
}
