import { useState } from 'react';
import { MEAL_CATEGORIES, MEAL_CATEGORY_LABEL } from '../../lib/mealCategory';
import { MAX_MEALS_PER_REQUEST } from '../../lib/mealEstimator';
import { NUTRIENT_LABEL, NUTRIENT_SHORT, shownList } from '../../lib/nutrients';
import type { NutrientSet } from '../../lib/nutrients';
import { NO_TARGETS, totalsOf } from '../../lib/plate';
import { PlateSvg } from '../../components/Plate/PlateSvg';
import { AiLimitNote } from './AddMealSheet';
import type { MealCategory, NutritionLog } from '../../types';

// The day's meals, the pending-estimates banner and the coach's comments
// (docs/spec/nutrition.md §7.2). Styles: views/Today/Today.css and Nutrition.css.


/** Meals waiting for an AI estimate, any day: one tap estimates a batch. */
export function PendingBanner({ total, today, aiLeft, estimating, summary, online, onEstimateAll }: {
  /** Pending meals across all dates. */
  total: number;
  /** Pending meals on the day shown. */
  today: number;
  aiLeft: number | null;
  estimating: boolean;
  summary: string | null;
  online: boolean;
  onEstimateAll: () => void;
}) {
  if (total === 0 && !summary) return null;
  const elsewhere = total - today;
  // Meals one tap sends: the request cap, or fewer when today's AI estimates run low.
  const perTap = Math.min(MAX_MEALS_PER_REQUEST, aiLeft ?? MAX_MEALS_PER_REQUEST);
  const limitReached = aiLeft === 0;
  return (
    <div className={`nutrition-pending${total === 0 ? ' nutrition-pending--done' : ''}`}>
      <div className="nutrition-pending__text">
        {total > 0 ? (
          <>
            <span className="nutrition-pending__title">{total} meal{total === 1 ? '' : 's'} waiting for estimates</span>
            <span className="nutrition-pending__sub">
              {!online
                ? "You're offline — estimate when you're back online"
                : limitReached
                  ? <AiLimitNote />
                  : summary
                    ?? (total > perTap
                      ? perTap < MAX_MEALS_PER_REQUEST
                        ? `${perTap} AI estimate${perTap === 1 ? '' : 's'} left today — the rest tomorrow`
                        : `${perTap} per tap — tap again for the rest`
                      : elsewhere > 0 ? `${elsewhere} from other days` : 'Sent to AI together in one go')}
            </span>
          </>
        ) : (
          <span className="nutrition-pending__title">{summary}</span>
        )}
      </div>
      {total > 0 && (
        <button className="btn primary btn-sm nutrition-pending__btn" onClick={onEstimateAll} disabled={estimating || !online || limitReached}>
          {estimating
            ? <><span className="meal-ai-spinner" /> Estimating…</>
            : limitReached ? 'Tomorrow' : total > perTap ? `Estimate ${perTap} of ${total}` : 'Estimate all'}
        </button>
      )}
    </div>
  );
}

/** The day's meals by meal, each with a small plate of its own; tap to edit. */
export function MealList({ logs, nutrients, canWrite, onEdit, onDelete }: {
  logs: NutritionLog[];
  nutrients: NutrientSet;
  canWrite: boolean;
  onEdit: (log: NutritionLog) => void;
  onDelete: (id: string) => void;
}) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const shown = shownList(nutrients);
  const grouped = new Map<MealCategory, NutritionLog[]>();
  for (const log of logs) {
    const cat = log.category ?? 'misc';
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat)!.push(log);
  }

  if (logs.length === 0) {
    return <p className="nutri-empty">Nothing logged on this day yet.</p>;
  }

  return (
    <>
      {MEAL_CATEGORIES.filter(c => grouped.has(c)).map(cat => (
        <div key={cat} className="nutrition-category-group">
          <span className="nutrition-category-label">{MEAL_CATEGORY_LABEL[cat]}</span>
          <div className="nutrition-log-list">
            {grouped.get(cat)!.map(log => (
              <div
                key={log.id}
                className="nutrition-log-row nutri-meal"
                onClick={canWrite ? () => { setConfirmDeleteId(null); onEdit(log); } : undefined}
                style={canWrite ? { cursor: 'pointer' } : undefined}
              >
                {log.estimateState === 'pending'
                  ? <span className="nutri-meal__plate nutri-meal__plate--pending" aria-hidden="true" />
                  : <PlateSvg totals={totalsOf([log])} targets={NO_TARGETS} shown={nutrients} size={36} leaves={false} />}
                <div className="nutrition-log-row__info">
                  <span className="nutrition-log-row__name">
                    {log.time && <span className="nutrition-log-row__time">{log.time}</span>}
                    {log.name || log.aiDescription}
                  </span>
                  {log.estimateState === 'pending' && log.estimateError
                    ? <span className="nutrition-log-row__notes nutrition-log-row__notes--error">{log.estimateError}</span>
                    : log.notes && <span className="nutrition-log-row__notes">{log.notes}</span>}
                  {log.estimateState !== 'pending' && (
                    <div className="nutrition-log-row__macros nutri-meal__macros">
                      {shown.filter(n => log[n] != null).map(n => (
                        <span key={n} className={`nutrient-num nutrient-num--${n}`} title={NUTRIENT_LABEL[n]}>{log[n]}g {NUTRIENT_SHORT[n]}</span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="nutrition-log-row__right">
                  {log.estimateState === 'pending' ? (
                    <span className="nutrition-log-row__pending">Pending</span>
                  ) : (
                    <span className="nutrition-log-row__kcal">
                      {log.estimateState === 'ai-triggered' && <span className="nutrition-log-row__ai" title="Estimated by AI">AI</span>}
                      {log.kcal.toLocaleString()} kcal
                    </span>
                  )}
                </div>
                {canWrite && (confirmDeleteId === log.id ? (
                  <div className="nutrition-log-row__confirm" onClick={e => e.stopPropagation()}>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => { onDelete(log.id); setConfirmDeleteId(null); }}
                    >
                      Remove
                    </button>
                    <button className="btn outline btn-sm" onClick={() => setConfirmDeleteId(null)}>Cancel</button>
                  </div>
                ) : (
                  <button
                    className="icon-btn nutrition-log-row__remove"
                    onClick={e => { e.stopPropagation(); setConfirmDeleteId(log.id); }}
                    aria-label={`Remove ${log.name || 'meal'}`}
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
