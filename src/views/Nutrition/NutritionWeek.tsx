import { PlateSvg } from '../../components/Plate/PlateSvg';
import { NUTRIENT_COLOR, NUTRIENT_LABEL, shownList } from '../../lib/nutrients';
import type { NutrientSet } from '../../lib/nutrients';
import { isCleanPlate, plateLabel, targetsOf, weekSummary } from '../../lib/plate';
import type { WeekDay } from '../../lib/plate';
import { formatDisplayDate, today } from '../../lib/date';
import type { DaySummary } from '../../stats/derive';
import type { CalorieGoalLog } from '../../types';
import { totalsFromSummary } from './useNutritionData';

// The Nutrition tab's Week (docs/spec/nutrition.md §7.3): seven plates, the
// daily average against the targets, and a few fixed-rule notes.

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function NutritionWeek({ week, days, goalOn, water, nutrients, onPick }: {
  week: string[];
  days: Map<string, DaySummary> | null;
  goalOn: (d: string) => CalorieGoalLog | null;
  water: { totals: Map<string, number>; goalMlOn: (d: string) => number | null };
  nutrients: NutrientSet;
  onPick: (d: string) => void;
}) {
  const now = today();
  const rows: WeekDay[] = week.map(date => ({
    date,
    totals: totalsFromSummary(days?.get(date)),
    targets: targetsOf(goalOn(date)),
    waterMl: water.totals.get(date) ?? 0,
    waterGoalMl: water.goalMlOn(date),
  }));
  const sum = weekSummary(rows, nutrients);
  // The targets for the average: the ones on the last day of the week that has passed.
  const lastDay = week.filter(d => d <= now).pop() ?? week[0];
  const targets = targetsOf(goalOn(lastDay));
  const passed = week.filter(d => d <= now).length;
  const pendingDays = week.filter(d => (days?.get(d)?.pending ?? 0) > 0).length;

  return (
    <>
      <section className="nutri-week" aria-label="The week's plates">
        <div className="nutri-week__plates">
          {rows.map(r => {
            const future = r.date > now;
            const t = r.totals ?? { kcal: 0, protein: 0, carbs: 0, fiber: 0, fat: 0 };
            const clean = !!r.totals && r.totals.kcal > 0 && isCleanPlate(r.totals, r.targets, nutrients);
            const waterMet = !!r.waterGoalMl && r.waterMl >= r.waterGoalMl;
            const dow = DOW[new Date(`${r.date}T12:00:00Z`).getUTCDay()];
            return (
              <button
                key={r.date}
                className={`nutri-week__day${r.date === now ? ' --today' : ''}${clean ? ' --clean' : ''}`}
                disabled={future}
                onClick={() => onPick(r.date)}
                aria-label={`${formatDisplayDate(r.date)}: ${plateLabel(t, r.targets, nutrients)}${clean ? ', clean plate' : ''}${waterMet ? ', water goal met' : ''}`}
              >
                <span className="nutri-week__dow">{dow}</span>
                <PlateSvg totals={t} targets={r.targets} shown={nutrients} size={44} leaves={false} />
                <span className="nutri-week__kcal">{t.kcal > 0 ? t.kcal.toLocaleString() : '–'}</span>
                <span className="nutri-week__marks" aria-hidden="true">
                  <span className={`nutri-week__mark --clean${clean ? ' --on' : ''}`} />
                  <span className={`nutri-week__mark --water${waterMet ? ' --on' : ''}`} />
                </span>
              </button>
            );
          })}
        </div>
        <div className="nutri-week__counts">
          <span><span className="nutri-week__mark --clean --on" aria-hidden="true" /> <b>{sum.clean}</b> of {passed} clean plates</span>
          <span><span className="nutri-week__mark --water --on" aria-hidden="true" /> <b>{sum.waterMet}</b> of {passed} water goals</span>
        </div>
      </section>

      <section className="nutri-section" aria-label="Daily average">
        <div className="nutri-section__head">
          <h2 className="nutri-section__title">Daily average</h2>
          <span className="nutri-section__sub">{sum.logged ? `over ${sum.logged} day${sum.logged === 1 ? '' : 's'} logged` : 'nothing logged'}</span>
        </div>
        {sum.average ? (
          <div className="nutri-avg">
            <AvgRow label="Calories" color="var(--kcal)" value={sum.average.kcal} target={targets.kcal} unit="kcal" />
            {shownList(nutrients).map(n => (
              <AvgRow key={n} label={NUTRIENT_LABEL[n]} color={NUTRIENT_COLOR[n]} value={sum.average![n]} target={targets[n]} unit="g" />
            ))}
          </div>
        ) : (
          <p className="nutri-empty">No meals logged this week yet.</p>
        )}
        {pendingDays > 0 && (
          <p className="nutri-fine">{pendingDays} day{pendingDays === 1 ? ' has' : 's have'} meals waiting for estimates, so the numbers are low.</p>
        )}
      </section>

      {sum.notes.length > 0 && (
        <section className="nutri-section" aria-label="This week">
          <h2 className="nutri-section__title">This week</h2>
          <ul className="nutri-notes">
            {sum.notes.map(n => <li key={n}>{n}</li>)}
          </ul>
        </section>
      )}
    </>
  );
}

function AvgRow({ label, color, value, target, unit }: {
  label: string;
  color: string;
  value: number;
  target: number | null;
  unit: string;
}) {
  const p = target ? Math.min(1, value / target) : 0;
  return (
    <div className="nutri-avg__row">
      <span className="nutri-avg__label"><span className="nutri-dot" style={{ background: color }} />{label}</span>
      <span className="nutri-avg__bar" aria-hidden="true">
        {target ? <span style={{ width: `${p * 100}%`, background: color }} /> : null}
      </span>
      <span className="nutri-avg__val">
        <b>{value.toLocaleString()}</b>{target ? ` / ${target.toLocaleString()}` : ''} {unit}
      </span>
    </div>
  );
}
