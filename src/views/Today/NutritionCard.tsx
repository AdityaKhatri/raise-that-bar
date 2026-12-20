import { HelpButton } from '../../help/HelpButton';
import { PlateSvg } from '../../components/Plate/PlateSvg';
import { MORE_IS_FINE, NUTRIENT_LABEL, shownList } from '../../lib/nutrients';
import type { NutrientSet } from '../../lib/nutrients';
import { nudgeOf, plateLabel, targetsOf, totalsOf } from '../../lib/plate';
import type { CalorieGoalLog, NutritionComment, NutritionLog } from '../../types';

/**
 * Today's nutrition card (docs/spec/nutrition.md §7.4): a small plate, kcal of
 * target, the visible nutrients and the nudge. A tap opens the Nutrition tab.
 */
export function NutritionCard({ logs, goal, nutrients, comments, canWrite, onAdd, onOpen }: {
  logs: NutritionLog[];
  goal: CalorieGoalLog | null;
  nutrients: NutrientSet;
  comments: NutritionComment[];
  canWrite: boolean;
  onAdd: () => void;
  /** Opens the Nutrition tab on this day; absent, the card is not a link. */
  onOpen?: () => void;
}) {
  const eaten = logs.filter(l => l.estimateState !== 'pending');
  const pending = logs.length - eaten.length;
  const totals = totalsOf(eaten);
  const targets = targetsOf(goal);
  const kcalOver = targets.kcal != null && totals.kcal > targets.kcal;
  const kcalProgress = targets.kcal ? Math.min(totals.kcal / targets.kcal, 1) : 0;
  const nudge = nudgeOf(totals, targets, nutrients);
  const pills = shownList(nutrients)
    .map(n => ({ n, total: totals[n], target: targets[n] }))
    .filter(p => p.target != null || eaten.some(l => l[p.n] != null));

  const body = (
    <>
      <PlateSvg totals={totals} targets={targets} shown={nutrients} size={72} leaves={false} label={plateLabel(totals, targets, nutrients)} />
      <span className="nutri-summary__body">
        <span className="nutrition-stat">
          <span className={`nutrition-stat__val${kcalOver ? ' --over' : ''}`}>{totals.kcal.toLocaleString()}</span>
          <span className="nutrition-stat__label">{targets.kcal ? `/ ${targets.kcal.toLocaleString()} kcal` : 'kcal'}</span>
          {pending > 0 && <span className="nutrition-stat__pending">+{pending} pending</span>}
        </span>
        {targets.kcal != null && (
          <span className="nutrition-bar">
            <span className={`nutrition-bar__fill${kcalOver ? ' nutrition-bar__fill--over' : ''}`} style={{ width: `${kcalProgress * 100}%` }} />
          </span>
        )}
        {pills.length > 0 && (
          <span className="nutri-summary__pills">
            {pills.map(({ n, total, target }) => (
              <span
                key={n}
                className={`nutrient-pill nutrient-pill--${n}${target != null && !MORE_IS_FINE[n] && total > target ? ' --over' : ''}`}
              >
                {target != null ? `${total} / ${target}g` : `${total}g`} {NUTRIENT_LABEL[n].toLowerCase()}
              </span>
            ))}
          </span>
        )}
        <span className="nutri-summary__line">
          {logs.length === 0
            ? 'Nothing logged yet.'
            : nudge
              ? <><b>{nudge.head}</b> {nudge.body}</>
              : `${logs.length} meal${logs.length === 1 ? '' : 's'} logged.`}
          {comments.length > 0 && <> · {comments.length} comment{comments.length === 1 ? '' : 's'} from your coach</>}
        </span>
      </span>
      {onOpen && (
        <svg className="nutri-summary__chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      )}
    </>
  );

  return (
    <div className="nutrition-section">
      <div className="nutrition-header">
        <span className="plan-section-label" style={{ marginBottom: 0 }}>Nutrition</span>
        <HelpButton topic="meals" label="How to add a meal" />
        {canWrite && (
          <button className="btn outline btn-sm" onClick={onAdd} style={{ marginLeft: 'auto' }}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Add meal
          </button>
        )}
      </div>
      {onOpen
        ? <button className="nutri-summary" onClick={onOpen} aria-label={`Open Nutrition: ${totals.kcal} kcal${targets.kcal ? ` of ${targets.kcal}` : ''}`}>{body}</button>
        : <div className="nutri-summary">{body}</div>}
    </div>
  );
}
