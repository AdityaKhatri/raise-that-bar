import { useState } from 'react';
import { BottomSheet } from '../../components/BottomSheet/BottomSheet';
import type { Workout } from '../../types';
import { MAX_COPIES, duplicateNames, normalizeTag } from './workoutTools';

/** Add a tag to, or remove one from, every selected workout. */
export function TagSheet({ open, selected, allTags, onAdd, onRemove, onClose }: {
  open: boolean;
  selected: Workout[];
  /** Every tag in use, most used first. */
  allTags: string[];
  onAdd: (tag: string) => void;
  onRemove: (tag: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState('');
  const onSelected = new Map<string, number>();
  for (const w of selected) for (const t of w.tags ?? []) onSelected.set(t, (onSelected.get(t) ?? 0) + 1);
  const tag = normalizeTag(draft);
  const n = selected.length;

  return (
    <BottomSheet open={open} onClose={onClose} title={`Tags · ${n} workout${n === 1 ? '' : 's'}`}>
      <div className="wk-sheet">
        <form className="wk-sheet__row" onSubmit={e => { e.preventDefault(); if (tag) { onAdd(tag); setDraft(''); } }}>
          <input className="input" value={draft} onChange={e => setDraft(e.target.value)} placeholder="New tag, e.g. week 1" aria-label="Tag to add" maxLength={60} />
          <button className="btn primary btn-sm" type="submit" disabled={!tag}>Add to all</button>
        </form>

        {allTags.length > 0 && (
          <>
            <div className="wk-sheet__label">Tags in use</div>
            <div className="wk-sheet__tags">
              {allTags.map(t => {
                const count = onSelected.get(t) ?? 0;
                return (
                  <div key={t} className="wk-sheet__tag">
                    <span className="tag-chip">{t}</span>
                    <span className="wk-sheet__count">{count === n ? 'on all' : count ? `on ${count} of ${n}` : ''}</span>
                    {count < n && <button className="btn ghost btn-sm" onClick={() => onAdd(t)}>Add</button>}
                    {count > 0 && <button className="btn ghost btn-sm" onClick={() => onRemove(t)}>Remove</button>}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </BottomSheet>
  );
}

/** Copies of one workout in one step, named from a pattern and editable one by one. */
export function DuplicateSheet({ source, onCreate, onClose }: {
  source: Workout;
  onCreate: (names: string[]) => void;
  onClose: () => void;
}) {
  const [count, setCount] = useState(3);
  const [pattern, setPattern] = useState('{name} · Week {n}');
  const [start, setStart] = useState(2);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const names = duplicateNames(source.name, pattern, count, start).map((n, i) => edits[i] ?? n);
  const valid = names.every(n => n.trim());

  return (
    <BottomSheet open onClose={onClose} title={`Duplicate “${source.name}”`}>
      <div className="wk-sheet">
        <div className="wk-sheet__grid">
          <label className="wk-sheet__field">
            <span className="wk-sheet__label">Copies</span>
            <input className="input" type="number" min={1} max={MAX_COPIES} value={count}
              onChange={e => { setCount(Math.max(1, Math.min(MAX_COPIES, Number(e.target.value) || 1))); setEdits({}); }} />
          </label>
          <label className="wk-sheet__field">
            <span className="wk-sheet__label">Number from</span>
            <input className="input" type="number" min={0} max={999} value={start}
              onChange={e => { setStart(Math.max(0, Number(e.target.value) || 0)); setEdits({}); }} />
          </label>
        </div>
        <label className="wk-sheet__field">
          <span className="wk-sheet__label">Name pattern: {'{name}'} is the workout's name, {'{n}'} the number</span>
          <input className="input" value={pattern} maxLength={200} onChange={e => { setPattern(e.target.value); setEdits({}); }} />
        </label>

        <div className="wk-sheet__label">Names</div>
        <ol className="wk-sheet__names">
          {names.map((n, i) => (
            <li key={i}>
              <input className="input" value={n} maxLength={200} aria-label={`Name of copy ${i + 1}`}
                onChange={e => setEdits(prev => ({ ...prev, [i]: e.target.value }))} />
            </li>
          ))}
        </ol>
        <p className="wk-sheet__hint">Each copy gets the same groups, exercises, targets and tags. Edit them one by one afterwards.</p>
        <div className="wk-sheet__actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!valid} onClick={() => onCreate(names.map(n => n.trim()))}>
            Create {count} workout{count === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
