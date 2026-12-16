import { useState } from 'react';
import { BottomSheet } from '../BottomSheet/BottomSheet';
import { BottleArt } from './BottleArt';
import {
  BOTTLE_COLORS, BOTTLE_COLOR_KEYS, BOTTLE_KINDS, BOTTLE_KIND_LABEL, MAX_BOTTLE_ML, MIN_BOTTLE_ML, SIZE_PRESETS,
  bottleLabel, formatMl, mergeBottles, parseMl,
} from '../../lib/hydration';
import { newBottleId, saveBottle } from '../../db/bottles';
import type { Bottle } from '../../types';

// "Your bottles" (docs/spec/nutrition.md §6.3): the list, and the editor for a
// new or existing bottle with a live preview.

export function BottleSheet({ stored, startWith, onClose, onSaved }: {
  /** Bottles in the store; the defaults not stored yet are added here. */
  stored: Bottle[];
  /** Open straight on the editor: 'new', or a bottle to edit. */
  startWith?: 'new' | Bottle;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState<Bottle | null>(() =>
    startWith === 'new' ? blank(stored) : startWith ?? null);
  const [busy, setBusy] = useState(false);
  const all = mergeBottles(stored);
  const shelf = all.filter(b => !b.archived);
  const hidden = all.filter(b => b.archived);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  /** Swap a bottle with its neighbour on the shelf; every bottle gets its position as order. */
  function move(id: string, by: -1 | 1) {
    const list = [...shelf];
    const i = list.findIndex(b => b.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    void run(() => Promise.all(list.map((b, order) => (b.order === order ? null : saveBottle({ ...b, order })))));
  }

  if (editing) {
    return (
      <BottomSheet open onClose={onClose} title={all.some(b => b.id === editing.id) ? 'Edit bottle' : 'Add a bottle'} className="water-sheet">
        <div className="bottom-sheet-body">
        <BottleEditor
          initial={editing}
          busy={busy}
          onCancel={() => (startWith ? onClose() : setEditing(null))}
          onSave={b => run(async () => {
            await saveBottle(b);
            if (startWith) onClose(); else setEditing(null);
          })}
        />
        </div>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet open onClose={onClose} title="Your bottles" className="water-sheet">
      <div className="bottom-sheet-body">
      <ul className="bottle-list">
        {shelf.map((b, i) => (
          <li key={b.id} className="bottle-list__row">
            <BottleArt kind={b.kind} color={b.color} height={44} />
            <span className="bottle-list__name">{bottleLabel(b)}{b.name && <small>{formatMl(b.ml)}</small>}</span>
            <span className="bottle-list__actions">
              <button className="icon-btn" disabled={busy || i === 0} onClick={() => move(b.id, -1)} aria-label={`Move ${bottleLabel(b)} left`}>↑</button>
              <button className="icon-btn" disabled={busy || i === shelf.length - 1} onClick={() => move(b.id, 1)} aria-label={`Move ${bottleLabel(b)} right`}>↓</button>
              <button className="btn ghost btn-sm" disabled={busy} onClick={() => setEditing(b)}>Edit</button>
              <button className="btn ghost btn-sm" disabled={busy || shelf.length === 1} onClick={() => run(() => saveBottle({ ...b, archived: true }))}>Hide</button>
            </span>
          </li>
        ))}
      </ul>
      {hidden.length > 0 && (
        <>
          <div className="bottle-list__label">Hidden</div>
          <ul className="bottle-list bottle-list--hidden">
            {hidden.map(b => (
              <li key={b.id} className="bottle-list__row">
                <BottleArt kind={b.kind} color={b.color} height={36} />
                <span className="bottle-list__name">{bottleLabel(b)}</span>
                <button className="btn ghost btn-sm" disabled={busy} onClick={() => run(() => saveBottle({ ...b, archived: false, order: shelf.length }))}>Put back</button>
              </li>
            ))}
          </ul>
        </>
      )}
      <button className="btn primary bottle-list__add" onClick={() => setEditing(blank(stored))}>Add a bottle</button>
      </div>
    </BottomSheet>
  );
}

function blank(stored: Bottle[]): Bottle {
  const order = mergeBottles(stored).filter(b => !b.archived).length;
  return { id: newBottleId(), name: '', ml: 750, kind: 'tumbler', color: 'coral', order, archived: false, updatedAt: 0 };
}

function BottleEditor({ initial, busy, onCancel, onSave }: {
  initial: Bottle;
  busy: boolean;
  onCancel: () => void;
  onSave: (b: Bottle) => void;
}) {
  const [b, setB] = useState(initial);
  const [mlText, setMlText] = useState(String(initial.ml));
  // Bumped on every choice: the preview's key, so it wiggles again.
  const [wiggle, setWiggle] = useState(0);
  const ml = parseMl(mlText, MIN_BOTTLE_ML, MAX_BOTTLE_ML);

  function set(patch: Partial<Bottle>) {
    setB(prev => ({ ...prev, ...patch }));
    setWiggle(w => w + 1);
  }

  return (
    <div className="bottle-editor">
      <div className="bottle-editor__preview" style={{ '--bottle-glow': BOTTLE_COLORS[b.color].fill } as React.CSSProperties}>
        <BottleArt key={wiggle} className="bottle-wiggle" kind={b.kind} color={b.color} height={120} />
        <span className="bottle-editor__caption">{bottleLabel({ ...b, ml: ml ?? b.ml })}</span>
      </div>

      <fieldset className="bottle-editor__group">
        <legend>Type</legend>
        <div className="bottle-kinds">
          {BOTTLE_KINDS.map(k => (
            <button
              key={k}
              type="button"
              className={`bottle-kind${b.kind === k ? ' --on' : ''}`}
              aria-pressed={b.kind === k}
              onClick={() => set({ kind: k })}
            >
              <BottleArt kind={k} color={b.color} height={40} />
              <span>{BOTTLE_KIND_LABEL[k]}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="bottle-editor__group">
        <legend>Size</legend>
        <div className="bottle-sizes">
          {SIZE_PRESETS.map(s => (
            <button
              key={s}
              type="button"
              className={`chip${ml === s ? ' active' : ''}`}
              aria-pressed={ml === s}
              onClick={() => { setMlText(String(s)); set({ ml: s }); }}
            >{formatMl(s)}</button>
          ))}
          <label className="bottle-sizes__own">
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min={MIN_BOTTLE_ML}
              max={MAX_BOTTLE_ML}
              value={mlText}
              onInput={e => { const v = (e.target as HTMLInputElement).value; setMlText(v); const n = parseMl(v, MIN_BOTTLE_ML, MAX_BOTTLE_ML); if (n) setB(p => ({ ...p, ml: n })); }}
              onChange={() => undefined}
              aria-label="Size in ml"
            />
            <span>ml</span>
          </label>
        </div>
        {ml === null && <span className="field-error">Between {MIN_BOTTLE_ML} and {formatMl(MAX_BOTTLE_ML)}.</span>}
      </fieldset>

      <fieldset className="bottle-editor__group">
        <legend>Colour</legend>
        <div className="bottle-colors">
          {BOTTLE_COLOR_KEYS.map(c => (
            <button
              key={c}
              type="button"
              className={`bottle-color${b.color === c ? ' --on' : ''}`}
              style={{ '--swatch': BOTTLE_COLORS[c].fill, '--swatch-deep': BOTTLE_COLORS[c].deep } as React.CSSProperties}
              aria-pressed={b.color === c}
              aria-label={BOTTLE_COLORS[c].label}
              title={BOTTLE_COLORS[c].label}
              onClick={() => set({ color: c })}
            />
          ))}
        </div>
      </fieldset>

      <label className="bottle-editor__group bottle-editor__name">
        <span>Name <small>(optional)</small></span>
        <input
          className="input"
          maxLength={40}
          placeholder={bottleLabel({ ...b, name: '', ml: ml ?? b.ml })}
          value={b.name}
          onInput={e => setB(p => ({ ...p, name: (e.target as HTMLInputElement).value }))}
          onChange={() => undefined}
        />
      </label>

      <div className="bottle-editor__actions">
        <button className="btn ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button
          className="btn primary"
          disabled={busy || ml === null}
          onClick={() => ml !== null && onSave({ ...b, ml, name: b.name.trim() })}
        >{busy ? 'Saving…' : 'Save bottle'}</button>
      </div>
    </div>
  );
}
