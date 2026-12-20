import { useCallback, useEffect, useRef, useState } from 'react';
import { BottleArt } from './BottleArt';
import { BottleSheet } from './BottleSheet';
import { Modal } from '../Modal/Modal';
import {
  MAX_GOAL_ML, MAX_LOG_ML, MIN_GOAL_ML, bottleLabel, fillOf, formatMl, goalStreak, mergeBottles, parseMl,
  partsOf, shelfBottles, shelfHeight, suggestWaterMl, totalMl, totalsByDate, waterGoalFor,
} from '../../lib/hydration';
import { getStoredBottles } from '../../db/bottles';
import { addWaterLog, deleteWaterLog, getAllWaterLogs } from '../../db/waterLog';
import { getProfile, setProfile } from '../../db/profile';
import { getAllBodyweight } from '../../db/bodyweight';
import { useDataChanged } from '../../hooks/useDataChanged';
import type { Bottle, CalorieGoalLog, ProfileRecord, WaterLog } from '../../types';
import './Water.css';

// The water card (docs/spec/nutrition.md §6.2): the day's glass, the bottle
// shelf (tap = the whole bottle, hold = part of it), undo, the goal. Today shows
// only the shelf (variant "shelf", §7.4); the Nutrition tab shows it all.

const LB_TO_KG = 0.45359237;
const UNDO_MS = 5000;
const LONG_PRESS_MS = 450;

interface Bubble { key: number; text: string; bottleId: string | null }

export function WaterCard({ date, today, target, canWrite, variant = 'full', onChange }: {
  date: string;
  today: string;
  /** The calorie target active on `date`: a coach's may carry the water goal. */
  target: CalorieGoalLog | null;
  canWrite: boolean;
  /** "shelf": the total, a bar and the bottles only (Today). */
  variant?: 'full' | 'shelf';
  /** After a tap is added or removed here. */
  onChange?: () => void;
}) {
  const [stored, setStored] = useState<Bottle[]>([]);
  const [logs, setLogs] = useState<WaterLog[]>([]);
  const [profile, setProfileState] = useState<ProfileRecord | null>(null);
  const [weightKg, setWeightKg] = useState<number | null>(null);
  const [sheet, setSheet] = useState<null | 'list' | 'new' | Bottle>(null);
  const [partsFor, setPartsFor] = useState<Bottle | 'other' | null>(null);
  const [editingGoal, setEditingGoal] = useState(false);
  const [pouring, setPouring] = useState<string | null>(null);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [splash, setSplash] = useState(0);
  const [undo, setUndo] = useState<WaterLog | null>(null);
  const undoTimer = useRef<number | undefined>(undefined);
  const bubbleKey = useRef(0);
  // Only the newest load may set state: one started before a tap or an undo
  // (e.g. by sync echoing an earlier tap) would otherwise bring back old data.
  const loadSeq = useRef(0);

  const load = useCallback(() => {
    const seq = ++loadSeq.current;
    Promise.all([getStoredBottles(), getAllWaterLogs(), getProfile(), getAllBodyweight()]).then(([b, l, p, bw]) => {
      if (seq !== loadSeq.current) return;
      setStored(b);
      setLogs(l);
      setProfileState(p);
      const latest = [...bw].sort((x, y) => y.date.localeCompare(x.date))[0];
      setWeightKg(latest ? (latest.unit === 'lb' ? latest.weight * LB_TO_KG : latest.weight) : null);
    });
  }, []);
  useEffect(load, [load]);
  useDataChanged(['waterLog', 'bottles', 'profile', 'bodyweight'], load);
  useEffect(() => () => window.clearTimeout(undoTimer.current), []);

  const shelf = shelfBottles(stored);
  const byId = new Map(mergeBottles(stored).map(b => [b.id, b]));
  const dayLogs = logs.filter(l => l.date === date).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const total = totalMl(dayLogs);
  const goal = waterGoalFor(target, profile);
  const goalMl = goal?.ml ?? null;
  const reached = !!goalMl && total >= goalMl;
  const streak = date === today ? goalStreak(totalsByDate(logs), goalMl, today) : 0;

  async function add(ml: number, bottle: Bottle | null) {
    if (!canWrite || ml <= 0) return;
    const before = total;
    const log = await addWaterLog(date, ml, bottle?.id ?? null);
    setLogs(prev => [...prev, log]);
    load();
    onChange?.();
    navigator.vibrate?.(12);
    if (bottle) {
      setPouring(bottle.id);
      window.setTimeout(() => setPouring(p => (p === bottle.id ? null : p)), 750);
    }
    const key = ++bubbleKey.current;
    setBubbles(prev => [...prev, { key, text: `+${formatMl(ml)}`, bottleId: bottle?.id ?? null }]);
    window.setTimeout(() => setBubbles(prev => prev.filter(b => b.key !== key)), 1100);
    if (goalMl && before < goalMl && before + ml >= goalMl) setSplash(s => s + 1);
    window.clearTimeout(undoTimer.current);
    setUndo(log);
    undoTimer.current = window.setTimeout(() => setUndo(null), UNDO_MS);
  }

  async function remove(id: string) {
    await deleteWaterLog(id);
    setLogs(prev => prev.filter(l => l.id !== id));
    load();
    onChange?.();
    if (undo?.id === id) setUndo(null);
  }

  async function saveGoal(ml: number | null) {
    if (!profile) return;
    const { id: _id, ...rest } = profile;
    void _id;
    setProfileState(await setProfile({ ...rest, waterGoalMl: ml }));
    setEditingGoal(false);
    load();
  }

  const shelfOnly = variant === 'shelf';

  return (
    <section className={`water-section${shelfOnly ? ' water-section--shelf' : ''}`} aria-label="Water">
      <div className="nutrition-header">
        <span className="plan-section-label" style={{ marginBottom: 0 }}>Water</span>
        {shelfOnly ? (
          <span className="water-shelf-total">
            {formatMl(total)}{goalMl ? <span className="water-stats__of"> of {formatMl(goalMl)}</span> : null}
            {reached && <span className="water-shelf-total__done"> · goal reached</span>}
          </span>
        ) : canWrite && (
          <button className="btn ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setSheet('list')}>Edit bottles</button>
        )}
      </div>

      {shelfOnly && goalMl && (
        <div className="water-shelf-bar" role="progressbar" aria-label="Water today" aria-valuemin={0} aria-valuemax={goalMl} aria-valuenow={Math.min(total, goalMl)}>
          <span style={{ width: `${fillOf(total, goalMl) * 100}%` }} />
        </div>
      )}

      {!shelfOnly && <div className="water-top">
        <DayGlass fill={fillOf(total, goalMl)} reached={reached} splash={splash} />
        <div className="water-stats">
          <div className="water-stats__total">
            <span className="water-stats__val">{formatMl(total)}</span>
            {goalMl && <span className="water-stats__of">of {formatMl(goalMl)}</span>}
          </div>
          {goalMl ? (
            <span className={`water-stats__left${reached ? ' --done' : ''}`}>
              {reached ? 'Goal reached 💧' : `${formatMl(goalMl - total)} to go`}
            </span>
          ) : canWrite && !editingGoal ? (
            <button className="water-link" onClick={() => setEditingGoal(true)}>Set a goal</button>
          ) : null}
          {streak >= 2 && <span className="water-streak">{streak} days in a row</span>}
          {goal?.by === 'coach' ? (
            <span className="water-stats__by">Goal set by {goal.byName || 'your coach'}</span>
          ) : goalMl && canWrite && !editingGoal ? (
            <button className="water-link" onClick={() => setEditingGoal(true)}>Change goal</button>
          ) : null}
        </div>
      </div>}

      {!shelfOnly && editingGoal && (
        <WaterGoalForm
          initial={profile?.waterGoalMl ?? null}
          weightKg={weightKg}
          onCancel={() => setEditingGoal(false)}
          onSave={saveGoal}
        />
      )}

      {canWrite && (
        <>
          <div className="water-shelf" role="group" aria-label="Your bottles: tap to add one">
            {shelf.map(b => (
              <ShelfBottle
                key={b.id}
                bottle={b}
                pouring={pouring === b.id}
                bubbles={bubbles.filter(x => x.bottleId === b.id)}
                onTap={() => add(b.ml, b)}
                onHold={() => setPartsFor(b)}
              />
            ))}
            <button className="water-shelf__other" onClick={() => setPartsFor('other')}>
              <span aria-hidden="true">＋</span>Other amount
              {bubbles.filter(x => x.bottleId === null).map(x => <span key={x.key} className="water-bubble">{x.text}</span>)}
            </button>
          </div>
          <span className="water-hint">Tap a bottle to add all of it · hold it for part of it</span>
        </>
      )}

      {undo && (
        <div className="water-undo" role="status">
          <span>Added {formatMl(undo.ml)}</span>
          <button className="btn ghost btn-sm" onClick={() => remove(undo.id)}>Undo</button>
        </div>
      )}

      {!shelfOnly && dayLogs.length > 0 && (
        <ul className="water-taps" aria-label="Water this day">
          {dayLogs.map(l => {
            const b = l.bottleId ? byId.get(l.bottleId) : undefined;
            return (
              <li key={l.id} className="water-tap">
                {b && <BottleArt kind={b.kind} color={b.color} height={18} />}
                <span className="water-tap__time">{l.time}</span>
                <span>{formatMl(l.ml)}{b ? ` · ${bottleLabel(b)}` : ''}</span>
                {canWrite && (
                  <button className="water-tap__x" onClick={() => remove(l.id)} aria-label={`Remove ${formatMl(l.ml)} at ${l.time}`}>×</button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {sheet && (
        <BottleSheet
          stored={stored}
          startWith={sheet === 'list' ? undefined : sheet}
          onClose={() => setSheet(null)}
          onSaved={load}
        />
      )}

      {partsFor && (
        <PartsSheet
          bottle={partsFor === 'other' ? null : partsFor}
          onClose={() => setPartsFor(null)}
          onEdit={b => { setPartsFor(null); setSheet(b); }}
          onAdd={(ml, b) => { setPartsFor(null); void add(ml, b); }}
        />
      )}
    </section>
  );
}

function ShelfBottle({ bottle, pouring, bubbles, onTap, onHold }: {
  bottle: Bottle;
  pouring: boolean;
  bubbles: Bubble[];
  onTap: () => void;
  onHold: () => void;
}) {
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const cancel = () => window.clearTimeout(timer.current);

  return (
    <button
      className={`water-bottle${pouring ? ' --pour' : ''}`}
      aria-label={`Add ${bottleLabel(bottle)} (${formatMl(bottle.ml)})`}
      onPointerDown={() => {
        held.current = false;
        timer.current = window.setTimeout(() => { held.current = true; navigator.vibrate?.(8); onHold(); }, LONG_PRESS_MS);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onContextMenu={e => e.preventDefault()}
      onClick={() => {
        if (held.current) { held.current = false; return; }
        onTap();
      }}
    >
      <span className="water-bottle__art">
        <BottleArt kind={bottle.kind} color={bottle.color} height={shelfHeight(bottle.ml)} />
        <span className="water-bottle__drops" aria-hidden="true"><i /><i /><i /></span>
      </span>
      <span className="water-bottle__size">{formatMl(bottle.ml)}</span>
      {bottle.name && <span className="water-bottle__name">{bottle.name}</span>}
      {bubbles.map(b => <span key={b.key} className="water-bubble">{b.text}</span>)}
    </button>
  );
}

/** The big glass: an animated wave rising to the share of the goal. */
function DayGlass({ fill, reached, splash }: { fill: number; reached: boolean; splash: number }) {
  // Water surface: from the glass's base (y 142) up to its rim (y 12).
  const y = 142 - fill * 130;
  return (
    <div className={`water-glass${reached ? ' --reached' : ''}`}>
      <svg viewBox="0 0 120 150" width="92" height="115" aria-hidden="true">
        <defs>
          <clipPath id="water-glass-clip">
            <path d="M16 10h88l-11.5 128q-.5 6-6.5 6H34q-6 0-6.5-6z" />
          </clipPath>
        </defs>
        <g clipPath="url(#water-glass-clip)">
          <g className="water-glass__level" style={{ transform: `translateY(${y}px)` }}>
            <path className="water-glass__wave water-glass__wave--back" d="M0 6q15-7 30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0V160H0z" />
            <path className="water-glass__wave" d="M0 4q15 7 30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0V160H0z" />
          </g>
        </g>
        <path className="water-glass__outline" d="M16 10h88l-11.5 128q-.5 6-6.5 6H34q-6 0-6.5-6z" />
        <path className="water-glass__ticks" d="M98 42h-7M95.5 74h-7M92.5 106h-7" />
        <path className="water-glass__shine" d="M27 22l7 100" />
      </svg>
      {splash > 0 && (
        <span key={splash} className="water-splash" aria-hidden="true">
          {Array.from({ length: 10 }, (_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}
        </span>
      )}
    </div>
  );
}

/** Part of a bottle (¼, ½, ¾) or a typed amount. */
function PartsSheet({ bottle, onClose, onAdd, onEdit }: {
  bottle: Bottle | null;
  onClose: () => void;
  onAdd: (ml: number, bottle: Bottle | null) => void;
  onEdit: (b: Bottle) => void;
}) {
  const [text, setText] = useState('');
  const ml = parseMl(text, 1, MAX_LOG_ML);
  return (
    <Modal open onClose={onClose} title={bottle ? `Part of ${bottleLabel(bottle)}` : 'Other amount'}>
      <div className="water-sheet">
      {bottle && (
        <div className="water-parts">
          {partsOf(bottle.ml).map(p => (
            <button key={p.label} className="water-part" onClick={() => onAdd(p.ml, bottle)}>
              <span className="water-part__frac">{p.label}</span>
              <span className="water-part__ml">{formatMl(p.ml)}</span>
            </button>
          ))}
        </div>
      )}
      <form className="water-other" onSubmit={e => { e.preventDefault(); if (ml) onAdd(ml, bottle); }}>
        <label>
          <span>{bottle ? 'Or how much' : 'How much'}</span>
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_LOG_ML}
            placeholder="ml"
            value={text}
            autoFocus={!bottle}
            onInput={e => setText((e.target as HTMLInputElement).value)}
            onChange={() => undefined}
          />
        </label>
        <button className="btn primary" type="submit" disabled={!ml}>Add</button>
      </form>
      {bottle && <button className="btn ghost btn-sm water-parts__edit" onClick={() => onEdit(bottle)}>Edit this bottle</button>}
      </div>
    </Modal>
  );
}

/** The user's own goal, with Suggest (35 ml per kg). Empty saves "no goal". */
export function WaterGoalForm({ initial, weightKg, onSave, onCancel, saveLabel = 'Save goal' }: {
  initial: number | null;
  weightKg: number | null;
  onSave: (ml: number | null) => void | Promise<void>;
  onCancel?: () => void;
  saveLabel?: string;
}) {
  const [text, setText] = useState(initial ? String(initial) : '');
  const [busy, setBusy] = useState(false);
  const ml = parseMl(text, MIN_GOAL_ML, MAX_GOAL_ML);
  const invalid = text !== '' && ml === null;
  const changed = (ml ?? null) !== (initial ?? null);

  async function save() {
    setBusy(true);
    try { await onSave(ml); } finally { setBusy(false); }
  }

  return (
    <div className="water-goal-form">
      <label className="water-goal-form__field">
        <span>Water a day</span>
        <input
          className="input"
          type="number"
          inputMode="numeric"
          min={MIN_GOAL_ML}
          max={MAX_GOAL_ML}
          step={250}
          placeholder="e.g. 2500"
          value={text}
          onInput={e => setText((e.target as HTMLInputElement).value)}
          onChange={() => undefined}
          aria-describedby="water-goal-hint"
        />
        <span>ml</span>
      </label>
      <button type="button" className="btn ghost btn-sm" onClick={() => setText(String(suggestWaterMl(weightKg)))}>Suggest</button>
      <span id="water-goal-hint" className="water-goal-form__hint">
        {invalid
          ? `Between ${formatMl(MIN_GOAL_ML)} and ${formatMl(MAX_GOAL_ML)}.`
          : `Suggest gives 35 ml per kg of bodyweight${weightKg ? '' : ' (2.5 L without a weight)'}: a starting point to adjust. Empty = no goal.`}
      </span>
      <div className="water-goal-form__actions">
        {onCancel && <button className="btn ghost btn-sm" onClick={onCancel} disabled={busy}>Cancel</button>}
        <button className="btn primary btn-sm" disabled={busy || invalid || !changed} onClick={save}>{busy ? 'Saving…' : saveLabel}</button>
      </div>
    </div>
  );
}
