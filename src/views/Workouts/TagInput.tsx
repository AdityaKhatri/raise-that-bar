import { useState } from 'react';
import { MAX_TAGS, addTags, normalizeTag, removeTags } from './workoutTools';

/**
 * Tags as removable chips, a text box to add one (Enter or comma), and
 * suggestions from tags already used on other workouts.
 */
export function TagInput({ tags, suggestions, onChange }: {
  tags: string[];
  /** Tags in use elsewhere, most used first. */
  suggestions: string[];
  onChange: (tags: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const q = normalizeTag(draft);
  const full = tags.length >= MAX_TAGS;
  const offered = suggestions.filter(s => !tags.includes(s) && (!q || s.includes(q))).slice(0, 8);

  function commit(raw = draft) {
    if (!normalizeTag(raw)) return;
    onChange(addTags(tags, [raw]));
    setDraft('');
  }

  return (
    <div className="tag-input">
      <div className="tag-input__chips">
        {tags.map(t => (
          <span key={t} className="tag-chip">
            {t}
            <button type="button" className="tag-chip__x" aria-label={`Remove tag ${t}`} onClick={() => onChange(removeTags(tags, [t]))}>×</button>
          </span>
        ))}
        {!full && (
          <input
            className="tag-input__field"
            value={draft}
            placeholder={tags.length ? 'Add tag' : 'Add tags: push, week 1…'}
            aria-label="Add a tag"
            maxLength={60}
            onChange={e => {
              const v = e.target.value;
              if (v.endsWith(',')) commit(v.slice(0, -1));
              else setDraft(v);
            }}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); commit(); }
              if (e.key === 'Backspace' && !draft && tags.length) onChange(tags.slice(0, -1));
            }}
            onBlur={() => commit()}
          />
        )}
      </div>
      {!full && offered.length > 0 && (
        <div className="tag-input__suggest" aria-label="Suggested tags">
          {offered.map(s => (
            <button key={s} type="button" className="tag-chip tag-chip--suggest" onMouseDown={e => e.preventDefault()} onClick={() => commit(s)}>+ {s}</button>
          ))}
        </div>
      )}
      {full && <div className="tag-input__hint">Up to {MAX_TAGS} tags.</div>}
    </div>
  );
}
