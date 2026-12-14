import { useState } from 'react';
import { formatDisplayDate, formatDuration } from '../lib/date';
import type { Session, SessionComment } from '../types';
import { newComment, removeComment, saveComment, useRecentSessions } from './data';
import { exerciseCount, formatSet, sessionVolume } from './model';
import type { Notice } from './ClientsView';

/** Sessions per page: the list reads only these (live), not the client's whole history. */
const PAGE = 20;

interface Props {
  clientUid: string;
  comments: SessionComment[];
  trainer: { uid: string; name: string };
  /** Rules: an active trainer, and the client's Workouts module on. */
  canComment: boolean;
  onNotice: (n: Notice) => void;
}

/** A client's finished sessions, newest first, with a read-only detail and the trainer's comments. */
export function ClientSessions({ clientUid, comments, trainer, canComment, onNotice }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [count, setCount] = useState(PAGE);
  const page = useRecentSessions(clientUid, count);
  const loaded = page !== null;
  const sessions = page?.list ?? [];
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
      {page?.more && (
        <button className="btn ghost btn-sm cl-more" onClick={() => setCount(c => c + PAGE)}>Show older workouts</button>
      )}
    </div>
  );
}

function SessionDetail({ session, planned, onBack, children }: {
  session: Session;
  planned: boolean;
  onBack: () => void;
  children: React.ReactNode;
}) {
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

      {children}
    </div>
  );
}

const MAX_COMMENT = 2000;

function SessionComments({ clientUid, sessionId, comments, trainer, canComment, onNotice }: {
  clientUid: string;
  sessionId: string;
  comments: SessionComment[];
  trainer: { uid: string; name: string };
  canComment: boolean;
  onNotice: (n: Notice) => void;
}) {
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);

  function act(p: Promise<void>, done: string) {
    // Shows at once through the local cache; report only a refusal.
    p.catch((e: Error) => onNotice({ text: `Not saved: ${e.message}`, error: true }));
    onNotice({ text: done });
  }

  return (
    <section className="cl-comments" aria-label="Comments">
      <div className="cl-session__gname">Comments</div>
      {comments.length === 0 && <div className="cl-item__meta">No comments yet. Your client sees what you write here with this workout.</div>}
      {comments.map(c => {
        const own = c.authorId === trainer.uid;
        if (editing?.id === c.id) {
          return (
            <div key={c.id} className="cl-comment">
              <textarea
                className="input cl-comment__input"
                value={editing.text}
                maxLength={MAX_COMMENT}
                rows={3}
                aria-label="Edit comment"
                onChange={e => setEditing({ id: c.id, text: e.target.value })}
              />
              <div className="cl-row-inline">
                <button
                  className="btn btn-primary btn-sm"
                  disabled={!editing.text.trim()}
                  onClick={() => {
                    act(saveComment(clientUid, { ...c, text: editing.text.trim(), updatedAt: Date.now() }), 'Comment saved.');
                    setEditing(null);
                  }}
                >Save</button>
                <button className="btn ghost btn-sm" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </div>
          );
        }
        return (
          <div key={c.id} className="cl-comment">
            <div className="cl-comment__meta">
              {c.authorName} · {new Date(c.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
              {c.updatedAt > c.createdAt + 1000 ? ' · edited' : ''}
            </div>
            <p className="cl-comment__text">{c.text}</p>
            {own && canComment && (
              <div className="cl-row-inline">
                <button className="btn ghost btn-sm" onClick={() => setEditing({ id: c.id, text: c.text })}>Edit</button>
                <button className="btn ghost btn-sm" onClick={() => act(removeComment(clientUid, c.id), 'Comment removed.')}>Remove</button>
              </div>
            )}
          </div>
        );
      })}

      {canComment && (
        <div className="cl-comment cl-comment--new">
          <textarea
            className="input cl-comment__input"
            placeholder="Write a comment for your client…"
            value={draft}
            maxLength={MAX_COMMENT}
            rows={3}
            aria-label="New comment"
            onChange={e => setDraft(e.target.value)}
          />
          <button
            className="btn btn-primary btn-sm"
            disabled={!draft.trim()}
            onClick={() => {
              act(saveComment(clientUid, newComment(sessionId, draft.trim(), trainer)), 'Comment added.');
              setDraft('');
            }}
          >Add comment</button>
        </div>
      )}
    </section>
  );
}
