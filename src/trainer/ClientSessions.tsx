import { useState } from 'react';
import { formatDisplayDate, formatDuration } from '../lib/date';
import type { Session, SessionComment } from '../types';
import { newComment, removeComment, saveComment, useClientDocsIn, useSessionPages } from './data';
import { exerciseCount, formatSet, sessionVolume } from './model';
import { CommentThread } from './CommentThread';
import type { Notice } from './ClientsView';

/** Sessions per page: the list reads only the pages shown (live), not the client's whole history. */
const PAGE = 15;

interface Props {
  clientUid: string;
  trainer: { uid: string; name: string };
  /** Rules: an active trainer, and the client's Workouts module on. */
  canComment: boolean;
  onNotice: (n: Notice) => void;
}

/** A client's finished sessions, newest first, with a read-only detail and the trainer's comments. */
export function ClientSessions({ clientUid, trainer, canComment, onNotice }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const page = useSessionPages(clientUid, PAGE);
  const { loaded } = page;
  const sessions = page.items;
  // Only the comments on the sessions loaded so far.
  const comments = useClientDocsIn<SessionComment>(clientUid, 'sessionComments', 'sessionId', sessions.map(s => s.id)).docs;
  const open = sessions.find(s => s.id === openId) ?? null;
  const bySession = new Map<string, SessionComment[]>();
  for (const c of [...comments].sort((a, b) => a.createdAt - b.createdAt)) {
    bySession.set(c.sessionId, [...(bySession.get(c.sessionId) ?? []), c]);
  }

  if (open) {
    return (
      <SessionDetail
        session={open}
        planned={!!open.assignedId}
        onBack={() => setOpenId(null)}
      >
        <SessionComments
          clientUid={clientUid}
          sessionId={open.id}
          comments={bySession.get(open.id) ?? []}
          trainer={trainer}
          canComment={canComment}
          onNotice={onNotice}
        />
      </SessionDetail>
    );
  }

  if (!loaded) return <div className="cl-empty">Loading workouts…</div>;
  if (sessions.length === 0) return <div className="cl-empty">No workouts logged yet.</div>;

  return (
    <div className="cl-sessions">
      {sessions.map(s => {
        const volume = sessionVolume(s);
        const count = bySession.get(s.id)?.length ?? 0;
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
            {count > 0 && <span className="cl-badge cl-badge--note">{count} comment{count === 1 ? '' : 's'}</span>}
            {s.assignedId && <span className="cl-badge cl-badge--ok">Your plan</span>}
          </button>
        );
      })}
      {(page.more || page.loadingMore) && (
        <button className="btn ghost btn-sm cl-more" disabled={page.loadingMore} onClick={page.loadMore}>
          {page.loadingMore ? 'Loading…' : 'Show older workouts'}
        </button>
      )}
    </div>
  );
}

export function SessionDetail({ session, planned, onBack, backLabel = '← All workouts', children }: {
  session: Session;
  planned: boolean;
  onBack: () => void;
  backLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="cl-session">
      <div className="cl-session__head">
        <button className="btn ghost btn-sm" onClick={onBack}>{backLabel}</button>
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

      {children}
    </div>
  );
}

/** The trainer's comments on one session (sessionComments). */
export function SessionComments({ clientUid, sessionId, comments, trainer, canComment, onNotice }: {
  clientUid: string;
  sessionId: string;
  comments: SessionComment[];
  trainer: { uid: string; name: string };
  canComment: boolean;
  onNotice: (n: Notice) => void;
}) {
  return (
    <CommentThread
      comments={comments}
      trainerUid={trainer.uid}
      canComment={canComment}
      emptyText="No comments yet. Your client sees what you write here with this workout."
      placeholder="Write a comment for your client…"
      onAdd={text => saveComment(clientUid, newComment(sessionId, text, trainer))}
      onSave={(c, text) => saveComment(clientUid, { ...c, text, updatedAt: Date.now() })}
      onRemove={c => removeComment(clientUid, c.id)}
      onNotice={onNotice}
    />
  );
}
