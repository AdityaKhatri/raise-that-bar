import { useMemo, useState } from 'react';
import { HelpButton } from '../../help/HelpButton';
import { Modal } from '../../components/Modal/Modal';
import { PlateSvg } from '../../components/Plate/PlateSvg';
import { WaterCard } from '../../components/Water/WaterCard';
import { useCanWrite } from '../../access/accountContext';
import { useNutrients } from '../../hooks/useNutrients';
import { useNutritionDays } from '../../hooks/useStats';
import { useHistory } from '../../hooks/useHistory';
import { useNutritionComments } from '../../hooks/useNutritionComments';
import { useOnline } from '../../hooks/useOnline';
import { kcalStatus } from '../../lib/calories';
import { addDays, formatDisplayDate, today } from '../../lib/date';
import { MORE_IS_FINE, NUTRIENT_COLOR, NUTRIENT_LABEL, shownList } from '../../lib/nutrients';
import type { Nutrient, NutrientSet } from '../../lib/nutrients';
import {
  FOOD_IDEAS, daysInARow, ideaFor, isCleanPlate, nudgeOf, plateLabel, targetsOf, totalsOf, weekOf,
} from '../../lib/plate';
import type { Targets, Totals } from '../../lib/plate';
import type { DaySummary } from '../../stats/derive';
import type { CalorieGoalLog, NutritionLog } from '../../types';
import { AddMealSheet } from './AddMealSheet';
import { CoachComments, MealList, PendingBanner } from './MealList';
import { useDayMeals, usePendingEstimates } from './useMeals';
import { totalsFromSummary, useGoals, useWaterDays } from './useNutritionData';
import { NutritionWeek } from './NutritionWeek';
import './Nutrition.css';

// The Nutrition tab (docs/spec/nutrition.md §7): Day (the plate, nutrient
// cards, meals, water) and Week (seven plates and averages).

const TODAY = today();
const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export function NutritionView({ initialDate = TODAY }: { initialDate?: string }) {
  const [date, setDate] = useState(initialDate);
  const [mode, setMode] = useState<'day' | 'week'>('day');
  const nutrients = useNutrients();
  const canWrite = useCanWrite();
  const online = useOnline();
  const meals = useDayMeals(date);
  const goalOn = useGoals();
  const days = useNutritionDays(meals.version);
  const comments = useNutritionComments();
  const [waterVersion, setWaterVersion] = useState(0);
  const water = useWaterDays(waterVersion, goalOn);
  const estimates = usePendingEstimates(meals.version, () => { meals.reload(); meals.bump(); });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<NutritionLog | null>(null);
  const [detail, setDetail] = useState<Nutrient | null>(null);

  // A past week this device doesn't hold yet: fetch its records.
  const week = weekOf(date);
  useHistory(['nutritionLog', 'nutritionComments', 'waterLog'], week[0]);

  const totals = totalsOf(meals.logs.filter(l => l.estimateState !== 'pending'));
  const targets = targetsOf(meals.goal);
  const pendingToday = meals.logs.filter(l => l.estimateState === 'pending').length;

  // Clean plates in a row, ending today (or yesterday).
  const cleanStreak = useMemo(() => {
    if (!days) return 0;
    return daysInARow(d => {
      const t = totalsFromSummary(days.get(d));
      return !!t && isCleanPlate(t, targetsOf(goalOn(d)), nutrients);
    }, TODAY);
  }, [days, goalOn, nutrients]);

  return (
    <div className="nutri-view">
      <div className="nutri-scroll">
        <header className="nutri-head">
          <div className="nutri-head__titles">
            <span className="nutri-head__date">{mode === 'week' ? weekLabel(week) : date === TODAY ? 'Today' : formatDisplayDate(date)}</span>
            <h1 className="nutri-head__title">Nutrition</h1>
          </div>
          <HelpButton topic="meals" label="How to add a meal" />
          <div className="nutri-switch" role="group" aria-label="Show">
            <button className={mode === 'day' ? 'active' : ''} aria-pressed={mode === 'day'} onClick={() => setMode('day')}>Day</button>
            <button className={mode === 'week' ? 'active' : ''} aria-pressed={mode === 'week'} onClick={() => setMode('week')}>Week</button>
          </div>
        </header>

        <DayStrip
          week={week}
          selected={date}
          days={days}
          goalOn={goalOn}
          showSelected={mode === 'day'}
          onPick={d => { setDate(d); setMode('day'); }}
          onWeek={delta => setDate(d => clampToToday(addDays(d, delta * 7)))}
        />

        {mode === 'week' ? (
          <NutritionWeek
            week={week}
            days={days}
            goalOn={goalOn}
            water={water}
            nutrients={nutrients}
            onPick={d => { setDate(d); setMode('day'); }}
          />
        ) : (
          <>
            <PlateCard
              totals={totals}
              targets={targets}
              goal={meals.goal}
              nutrients={nutrients}
              pendingToday={pendingToday}
              cleanStreak={date === TODAY ? cleanStreak : 0}
              onDetail={setDetail}
            />

            <section className="nutri-section" aria-label="Meals">
              <div className="nutri-section__head">
                <h2 className="nutri-section__title">Meals</h2>
                {canWrite && (
                  <button className="btn primary btn-sm" onClick={() => setAdding(true)}>
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                      <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                    Add meal
                  </button>
                )}
              </div>
              <PendingBanner
                total={estimates.pending.length}
                today={pendingToday}
                aiLeft={estimates.aiLeft}
                estimating={estimates.estimating}
                summary={estimates.summary}
                online={online}
                onEstimateAll={estimates.estimateAll}
              />
              <MealList logs={meals.logs} nutrients={nutrients} canWrite={canWrite} onEdit={setEditing} onDelete={meals.remove} />
              <CoachComments comments={comments.get(date) ?? []} />
            </section>

            <WaterCard date={date} today={TODAY} target={meals.goal} canWrite={canWrite} onChange={() => setWaterVersion(v => v + 1)} />
          </>
        )}
      </div>

      {detail && (
        <NutrientDetail
          n={detail}
          logs={meals.logs}
          eaten={totals[detail]}
          target={targets[detail]}
          goal={meals.goal}
          onClose={() => setDetail(null)}
        />
      )}

      {adding && (
        <AddMealSheet
          nutrients={nutrients}
          onClose={() => setAdding(false)}
          onSave={async entry => { await meals.add(entry); setAdding(false); }}
        />
      )}
      {editing && (
        <AddMealSheet
          initialLog={editing}
          nutrients={nutrients}
          onClose={() => setEditing(null)}
          onSave={async entry => { await meals.update(editing, entry); setEditing(null); }}
        />
      )}
    </div>
  );
}

function clampToToday(d: string): string {
  return d > TODAY ? TODAY : d;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function weekLabel(week: string[]): string {
  const [, sm, sd] = week[0].split('-').map(Number);
  const [, em, ed] = week[6].split('-').map(Number);
  return sm === em ? `${sd} to ${ed} ${MONTHS[em - 1]}` : `${sd} ${MONTHS[sm - 1]} to ${ed} ${MONTHS[em - 1]}`;
}

// ─── Day strip ───────────────────────────────────────────────────────────────

const RING_R = 15;
const RING_C = 2 * Math.PI * RING_R;

function DayStrip({ week, selected, days, goalOn, showSelected, onPick, onWeek }: {
  week: string[];
  selected: string;
  days: Map<string, DaySummary> | null;
  goalOn: (d: string) => CalorieGoalLog | null;
  showSelected: boolean;
  onPick: (d: string) => void;
  onWeek: (delta: -1 | 1) => void;
}) {
  const isThisWeek = week.includes(TODAY);
  return (
    <div className="nutri-strip">
      <button className="icon-btn nutri-strip__arrow" onClick={() => onWeek(-1)} aria-label="Previous week">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><polyline points="15 18 9 12 15 6" /></svg>
      </button>
      <div className="nutri-strip__days">
        {week.map(d => {
          const kcal = days?.get(d)?.kcal ?? 0;
          const goal = goalOn(d)?.targetCalories ?? null;
          const state = kcalStatus(kcal, goal);
          const p = goal ? Math.min(1, kcal / goal) : kcal > 0 ? 1 : 0;
          const future = d > TODAY;
          const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
          return (
            <button
              key={d}
              className={`nutri-day${showSelected && d === selected ? ' --selected' : ''}${d === TODAY ? ' --today' : ''}`}
              disabled={future}
              onClick={() => onPick(d)}
              aria-label={`${formatDisplayDate(d)}${kcal ? `, ${kcal.toLocaleString()} kcal` : ''}`}
              aria-current={showSelected && d === selected ? 'date' : undefined}
            >
              <span className="nutri-day__dow">{DOW[dow]}</span>
              <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
                <circle cx="18" cy="18" r={RING_R} className="nutri-day__track" />
                {p > 0 && (
                  <circle
                    cx="18" cy="18" r={RING_R}
                    className={`nutri-day__ring --${state}`}
                    strokeDasharray={`${(p * RING_C).toFixed(1)} ${RING_C.toFixed(1)}`}
                    transform="rotate(-90 18 18)"
                  />
                )}
                <text x="18" y="22" textAnchor="middle" className="nutri-day__num">{Number(d.slice(8))}</text>
              </svg>
            </button>
          );
        })}
      </div>
      <button className="icon-btn nutri-strip__arrow" onClick={() => onWeek(1)} disabled={isThisWeek} aria-label="Next week">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><polyline points="9 18 15 12 9 6" /></svg>
      </button>
    </div>
  );
}

// ─── The plate card ──────────────────────────────────────────────────────────

function PlateCard({ totals, targets, goal, nutrients, pendingToday, cleanStreak, onDetail }: {
  totals: Totals;
  targets: Targets;
  goal: CalorieGoalLog | null;
  nutrients: NutrientSet;
  pendingToday: number;
  cleanStreak: number;
  onDetail: (n: Nutrient) => void;
}) {
  const shown = shownList(nutrients);
  const nudge = nudgeOf(totals, targets, nutrients);
  const clean = isCleanPlate(totals, targets, nutrients);
  return (
    <section className="nutri-plate-card" aria-label="The day's plate">
      <div className="nutri-plate-card__top">
        <span>{goal?.setByRole === 'trainer' ? `Targets set by ${goal.setByName || 'your coach'}` : goal ? 'Your targets' : 'No targets yet'}</span>
        {pendingToday > 0 && <span className="nutri-plate-card__pending">+{pendingToday} pending</span>}
      </div>
      <PlateSvg totals={totals} targets={targets} shown={nutrients} size={260} label={plateLabel(totals, targets, nutrients)}>
        <text x="140" y="142" textAnchor="middle" className="plate__kcal">{totals.kcal.toLocaleString()}</text>
        <text x="140" y="164" textAnchor="middle" className="plate__of">{targets.kcal ? `of ${targets.kcal.toLocaleString()} kcal` : 'kcal'}</text>
      </PlateSvg>
      {clean ? (
        <span className="nutri-clean">Clean plate{cleanStreak >= 2 ? ` · ${cleanStreak} in a row` : ''}</span>
      ) : cleanStreak >= 2 ? (
        <span className="nutri-clean --muted">{cleanStreak} clean plates in a row</span>
      ) : null}

      {shown.length > 0 && (
        <div className="nutri-cards">
          {shown.map(n => {
            const target = targets[n];
            const left = target != null ? Math.round(target - totals[n]) : null;
            const over = left != null && left < 0;
            return (
              <button key={n} className="nutri-card" onClick={() => onDetail(n)}>
                <span className="nutri-card__label"><span className="nutri-dot" style={{ background: NUTRIENT_COLOR[n] }} />{NUTRIENT_LABEL[n]}</span>
                <span className="nutri-card__val">
                  <b>{totals[n]}</b>{target != null ? <span> / {target} g</span> : <span> g</span>}
                </span>
                {target != null && (
                  <span className="nutri-card__bar"><span style={{ width: `${Math.min(100, (totals[n] / target) * 100)}%`, background: NUTRIENT_COLOR[n] }} /></span>
                )}
                <span className={`nutri-card__note${over && !MORE_IS_FINE[n] ? ' --over' : ''}`}>
                  {left == null ? 'No target' : over ? `${-left} g over` : left === 0 ? 'On target' : `${left} g to go`}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {nudge && (
        <p className="nutri-nudge"><b>{nudge.head}</b> {nudge.body}</p>
      )}
      {totals.kcal > 0 && goal?.setByRole !== 'trainer' && !shown.some(n => targets[n]) && (
        <p className="nutri-nudge --plain">
          {goal ? 'Add gram targets' : 'Set a calorie goal'} in Profile to see how full each part of the plate is.
        </p>
      )}
    </section>
  );
}

// ─── A nutrient's detail ─────────────────────────────────────────────────────

function NutrientDetail({ n, logs, eaten, target, goal, onClose }: {
  n: Nutrient;
  logs: NutritionLog[];
  eaten: number;
  target: number | null;
  goal: CalorieGoalLog | null;
  onClose: () => void;
}) {
  const from = logs
    .filter(l => l.estimateState !== 'pending' && (l[n] ?? 0) > 0)
    .sort((a, b) => (b[n] ?? 0) - (a[n] ?? 0));
  const left = target != null ? Math.round(target - eaten) : null;
  const ideas = left != null && left > 0 ? foodsFor(n, left) : [];
  return (
    <Modal open onClose={onClose} title={NUTRIENT_LABEL[n]} size="md">
      <div className="nutri-detail">
        <div className="nutri-detail__total">
          <b>{eaten} g</b>
          <span>{target != null ? `of ${target} g${left != null ? (left > 0 ? ` · ${left} g to go` : left < 0 ? ` · ${-left} g over` : ' · on target') : ''}` : 'no target'}</span>
        </div>
        {target != null && (
          <div className="nutri-detail__bar" aria-hidden="true">
            {from.map((l, i) => (
              <span key={l.id} style={{ width: `${Math.min(100, ((l[n] ?? 0) / Math.max(target, eaten)) * 100)}%`, background: NUTRIENT_COLOR[n], opacity: 1 - i * 0.18 }} />
            ))}
          </div>
        )}

        <span className="nutri-detail__label">Where it came from</span>
        {from.length === 0 ? (
          <p className="nutri-empty">None logged on this day.</p>
        ) : (
          <ul className="nutri-detail__list">
            {from.map(l => (
              <li key={l.id}>
                <span className="nutri-detail__name">{l.name || l.aiDescription}</span>
                {l.time && <span className="nutri-detail__time">{l.time}</span>}
                <span className="nutri-detail__g">{l[n]} g</span>
              </li>
            ))}
          </ul>
        )}

        {ideas.length > 0 && (
          <>
            <span className="nutri-detail__label">Ideas for the {left} g</span>
            <div className="nutri-detail__ideas">
              {ideas.map(f => <span key={f.name} className="nutri-idea">{f.name} <b>{f.grams} g</b></span>)}
            </div>
            <span className="nutri-detail__fine">Typical amounts, not estimates of your food.</span>
          </>
        )}
        {goal?.setByRole === 'trainer' && <span className="nutri-detail__fine">Target set by {goal.setByName || 'your coach'}.</span>}
      </div>
    </Modal>
  );
}

/** Up to four typical foods for what is left, the best fit first. */
function foodsFor(n: Nutrient, left: number) {
  const first = ideaFor(n, left);
  return [first, ...FOOD_IDEAS[n].filter(f => f.name !== first.name)].slice(0, 4);
}
