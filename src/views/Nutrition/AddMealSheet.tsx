import { useEffect, useRef, useState } from 'react';
import { useFitVisualViewport } from '../../hooks/useFitVisualViewport';
import { AI_LIMIT_MESSAGE, estimateMeals, isDescriptionDetailed, MIN_DESC_WORDS } from '../../lib/mealEstimator';
import { aiEstimatesLeft } from '../../lib/aiQuota';
import { HelpButton, HelpLink } from '../../help/HelpButton';
import { useOnline } from '../../hooks/useOnline';
import { NUTRIENTS, NUTRIENT_LABEL, shownList } from '../../lib/nutrients';
import type { NutrientSet } from '../../lib/nutrients';
import type { MealCategory, NutritionLog } from '../../types';
import { NO_MACROS, macrosOf } from './meals';
import type { Macros, MealEntry } from './meals';

// The add / edit meal sheet, opened from the Nutrition tab and from Today
// (docs/spec/nutrition.md §7). Its styles are in views/Today/Today.css.

const MEAL_CATEGORIES = [
  { value: 'breakfast' as const, label: 'Breakfast' },
  { value: 'lunch' as const, label: 'Lunch' },
  { value: 'dinner' as const, label: 'Dinner' },
  { value: 'snack' as const, label: 'Snack' },
];

type AiState = 'idle' | 'loading' | 'success' | 'error' | 'limit';

/** The day's AI estimates are used up (DAILY_AI_ESTIMATES), with a pointer to the meal help. */
export function AiLimitNote() {
  return (
    <>
      {AI_LIMIT_MESSAGE}{' '}
      If you are confused about how to add meals, <HelpLink topic="meals">look at this description</HelpLink>.
    </>
  );
}

export function AddMealSheet({ nutrients, onClose, onSave, initialLog }: {
  nutrients: NutrientSet;
  onClose: () => void;
  onSave: (entry: MealEntry) => void;
  initialLog?: NutritionLog;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);
  useFitVisualViewport(overlayRef);
  const [description, setDescription] = useState(initialLog?.aiDescription ?? '');
  const [name, setName] = useState(initialLog?.name ?? '');
  const [category, setCategory] = useState<MealCategory>(initialLog?.category ?? 'misc');
  const [kcal, setKcal] = useState(initialLog?.kcal && initialLog.estimateState !== 'pending' ? String(initialLog.kcal) : '');
  const [macros, setMacros] = useState<Macros>(() => macrosOf(initialLog));
  const [time, setTime] = useState(() => {
    if (initialLog?.time) return initialLog.time;
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  });
  const [notes, setNotes] = useState(initialLog?.notes ?? '');
  const [aiState, setAiState] = useState<AiState>('idle');
  const [aiError, setAiError] = useState('');
  // AI estimates left today; null until read.
  const [aiLeft, setAiLeft] = useState<number | null>(null);
  useEffect(() => { aiEstimatesLeft().then(setAiLeft).catch(() => {}); }, []);
  const limitReached = aiLeft === 0;
  // Numbers as last filled by AI — if the user leaves them untouched, the log stays 'ai-triggered'
  const [aiFilled, setAiFilled] = useState<{ kcal: string; macros: Macros } | null>(
    initialLog?.estimateState === 'ai-triggered'
      ? { kcal: String(initialLog.kcal), macros: macrosOf(initialLog) }
      : null
  );
  const online = useOnline();

  const descDetailed = isDescriptionDetailed(description);
  const hasNumbers = Number(kcal) > 0;
  const canCalculate = descDetailed && online && !limitReached;
  // With numbers: need some label. Without: need a description detailed enough for AI to estimate later.
  const canSave = hasNumbers ? !!(name.trim() || description.trim()) : descDetailed;

  async function calculateFromAI() {
    setAiState('loading');
    setAiError('');
    const [r] = await estimateMeals([{ id: 'meal', description: description.trim() }]);
    if (!r.ok && r.limited) {
      setAiLeft(0);
      setAiState('limit');
      return;
    }
    if (r.ok) setAiLeft(n => (n === null ? n : Math.max(0, n - 1)));
    if (!r.ok) {
      setAiState('error');
      setAiError(r.error);
      return;
    }
    // All four, the hidden ones too: they are saved with the meal.
    const filled = { kcal: String(r.kcal), macros: macrosOf(r) };
    if (!name.trim() || aiFilled) setName(r.title);
    setKcal(filled.kcal);
    setMacros(filled.macros);
    setAiFilled(filled);
    setAiState('success');
  }

  function buildEntry(): MealEntry {
    const base = { category, time: time || '', notes, aiDescription: description.trim(), estimateError: undefined };
    if (!hasNumbers) {
      // Saved for later — AI fills kcal/macros (and the name, if blank) on "Estimate all"
      return { ...base, name: name.trim(), kcal: 0, macros: NO_MACROS, estimateState: 'pending' };
    }
    const untouchedAi = !!aiFilled
      && aiFilled.kcal === String(Math.round(Number(kcal)))
      && NUTRIENTS.every(n => aiFilled.macros[n] === macros[n]);
    return {
      ...base,
      name: name.trim() || description.trim(),
      kcal: Math.round(Number(kcal)),
      macros,
      estimateState: untouchedAi ? 'ai-triggered' : 'user-updated',
    };
  }

  return (
    <div className="meal-sheet-overlay" ref={overlayRef} onClick={onClose}>
      <div className="meal-sheet" onClick={e => e.stopPropagation()}>
        <div className="meal-sheet__header">
          <span className="meal-sheet__title">{initialLog ? 'Edit meal' : 'Add meal'}</span>
          <span className="meal-sheet__spacer" />
          <HelpButton topic="meals" label="How to add a meal" />
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Category chips */}
        <div className="meal-chips">
          {MEAL_CATEGORIES.map(cat => (
            <button
              key={cat.value}
              className={`meal-chip${category === cat.value ? ' active' : ''}`}
              onClick={() => setCategory(category === cat.value ? 'misc' : cat.value)}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* AI description input */}
        <div className="meal-field">
          <textarea
            className="input"
            placeholder="Describe what you ate… e.g. 2 scrambled eggs, toast with butter, black coffee"
            rows={3}
            value={description}
            onChange={e => { setDescription(e.target.value); setAiState('idle'); }}
            style={{ resize: 'none', fontFamily: 'var(--body)', fontSize: 14 }}
            autoFocus
          />
        </div>

        {/* Calculate from AI button */}
        <button
          className={`meal-ai-btn${aiState === 'loading' ? ' loading' : ''}`}
          disabled={!canCalculate || aiState === 'loading'}
          onClick={calculateFromAI}
        >
          {aiState === 'loading' ? (
            <>
              <span className="meal-ai-spinner" />
              Estimating…
            </>
          ) : (
            <>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 2a4 4 0 0 1 4 4v1h1a3 3 0 0 1 0 6h-1v1a4 4 0 0 1-8 0v-1H7a3 3 0 0 1 0-6h1V6a4 4 0 0 1 4-4z"/>
                <line x1="9" y1="12" x2="15" y2="12"/><line x1="12" y1="9" x2="12" y2="15"/>
              </svg>
              Calculate from AI
            </>
          )}
        </button>

        {/* AI error / offline / detail hints */}
        {aiState === 'error' && (
          <div className="meal-ai-error">
            {aiError}
            {/vague|detail/i.test(aiError) && <> <HelpLink topic="meals">How to describe a meal</HelpLink></>}
          </div>
        )}
        {limitReached && online && (
          <div className="meal-ai-hint meal-ai-hint--limit" role="status">
            <AiLimitNote /> Save the description now and it waits as pending.
          </div>
        )}
        {!online && aiState !== 'error' && (
          <div className="meal-ai-hint">Offline — save the description now and estimate later from the Nutrition tab.</div>
        )}
        {description.trim() && !descDetailed && !hasNumbers && (
          <div className="meal-ai-hint">Add a bit more detail (at least {MIN_DESC_WORDS} words) so it can be estimated.</div>
        )}

        {/* Filled fields: name, kcal, the visible nutrients */}
        <div className="meal-field">
          <input
            className="input"
            type="text"
            placeholder={hasNumbers ? 'Meal name…' : 'Meal name (optional — AI can fill it)…'}
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </div>

        <div className="meal-field meal-kcal-row">
          <input
            className="input meal-kcal-input"
            type="number"
            inputMode="numeric"
            placeholder="0"
            value={kcal}
            onChange={e => setKcal(e.target.value)}
          />
          <span className="meal-kcal-unit">kcal</span>
        </div>

        {shownList(nutrients).length > 0 && (
          <div className="meal-field meal-macro-row">
            {shownList(nutrients).map(n => (
              <label key={n} className="meal-macro">
                <input
                  className="input meal-kcal-input meal-macro-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  placeholder="–"
                  value={macros[n] ?? ''}
                  onChange={e => setMacros(m => ({ ...m, [n]: e.target.value ? Math.max(0, Math.round(Number(e.target.value))) : null }))}
                />
                <span className="meal-kcal-unit">g {NUTRIENT_LABEL[n].toLowerCase()}</span>
              </label>
            ))}
          </div>
        )}

        {/* Time + Notes */}
        <div className="meal-field meal-kcal-row">
          <input
            className="input meal-time-input"
            type="time"
            aria-label="Time"
            value={time}
            onChange={e => setTime(e.target.value)}
          />
          <input
            className="input"
            type="text"
            placeholder="Notes (optional)…"
            value={notes}
            onChange={e => setNotes(e.target.value)}
            style={{ flex: 1 }}
          />
        </div>

        <div className="meal-sheet__actions">
          <button className="btn outline btn-full" onClick={onClose}>Cancel</button>
          <button
            className="btn primary btn-full"
            disabled={!canSave}
            onClick={() => onSave(buildEntry())}
          >
            {!hasNumbers && canSave ? 'Save · estimate later' : initialLog ? 'Save changes' : 'Add meal'}
          </button>
        </div>
      </div>
    </div>
  );
}
