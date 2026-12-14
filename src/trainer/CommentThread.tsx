import { useState } from 'react';
import type { Notice } from './ClientsView';

const MAX_COMMENT = 2000;

export interface ThreadComment {
  id: string;
  text: string;
  authorId: string;
  authorName: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * The trainer's comments on something of the client's (a session, a day of
 * eating): list, add, and edit or remove their own. Writes show at once
 * through the local cache; only a refusal is reported.
 */
export function CommentThread<C extends ThreadComment>({ comments, trainerUid, canComment, title = 'Comments', emptyText, placeholder, compact = false, addLabel = 'Add comment', onAdd, onSave, onRemove, onNotice }: {
  comments: C[];
  trainerUid: string;
  canComment: boolean;
  title?: string;
  emptyText: string;
  placeholder: string;
  /** Lists only: no title or empty text, and the composer opens from a button. */
  compact?: boolean;
  addLabel?: string;
  onAdd: (text: string) => Promise<void>;
  onSave: (c: C, text: string) => Promise<void>;
  onRemove: (c: C) => Promise<void>;
  onNotice: (n: Notice) => void;
}) {
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [composing, setComposing] = useState(!compact);
  const sorted = [...comments].sort((a, b) => a.createdAt - b.createdAt);

  function act(p: Promise<void>, done: string) {
    p.catch((e: Error) => onNotice({ text: `Not saved: ${e.message}`, error: true }));
    onNotice({ text: done });
  }

  if (compact && sorted.length === 0 && !composing) {
    return canComment ? (
      <div className="cl-comments cl-comments--compact">
        <button className="btn ghost btn-sm cl-comments__open" onClick={() => setComposing(true)}>{addLabel}</button>
      </div>
    ) : null;
  }

  return (
    <section className={`cl-comments${compact ? ' cl-comments--compact' : ''}`} aria-label={title}>
      {!compact && <div className="cl-session__gname">{title}</div>}
      {!compact && sorted.length === 0 && <div className="cl-item__meta">{emptyText}</div>}
      {sorted.map(c => {
        const own = c.authorId === trainerUid;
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
                  onClick={() => { act(onSave(c, editing.text.trim()), 'Comment saved.'); setEditing(null); }}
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
                <button className="btn ghost btn-sm" onClick={() => act(onRemove(c), 'Comment removed.')}>Remove</button>
              </div>
            )}
          </div>
        );
      })}

      {canComment && !composing && (
        <button className="btn ghost btn-sm cl-comments__open" onClick={() => setComposing(true)}>{addLabel}</button>
      )}
      {canComment && composing && (
        <div className="cl-comment cl-comment--new">
          <textarea
            className="input cl-comment__input"
            placeholder={placeholder}
            value={draft}
            maxLength={MAX_COMMENT}
            rows={3}
            aria-label="New comment"
            onChange={e => setDraft(e.target.value)}
          />
          <button
            className="btn btn-primary btn-sm"
            disabled={!draft.trim()}
            onClick={() => { act(onAdd(draft.trim()), 'Comment added.'); setDraft(''); if (compact) setComposing(false); }}
          >Add comment</button>
          {compact && <button className="btn ghost btn-sm" onClick={() => { setDraft(''); setComposing(false); }}>Cancel</button>}
        </div>
      )}
    </section>
  );
}
