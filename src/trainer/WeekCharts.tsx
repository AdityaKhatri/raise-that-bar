import { addDays } from './model';
import type { DayStatus, NutritionDay, WorkoutDay } from './model';

// Small week charts for the trainer dashboard and the Nutrition tab: plain
// elements, no Chart.js (seven bars do not need a canvas).

const STATUS_TEXT: Record<DayStatus, string> = {
  empty: 'nothing logged',
  pending: 'waiting for estimates',
  none: 'no target',
  partial: 'under target',
  hit: 'on target',
  over: 'over target',
};

function weekday(date: string, style: 'narrow' | 'short' = 'narrow'): string {
  return new Date(`${date}T00:00`).toLocaleDateString(undefined, { weekday: style });
}

function dayLabel(date: string): string {
  return new Date(`${date}T00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

function dayDescription(d: NutritionDay): string {
  if (d.status === 'empty') return `${dayLabel(d.date)}: nothing logged`;
  const kcal = `${d.kcal.toLocaleString()}${d.target ? ` / ${d.target.toLocaleString()}` : ''} kcal`;
  const pending = d.pending ? `, ${d.pending} meal${d.pending === 1 ? '' : 's'} waiting for an estimate` : '';
  return `${dayLabel(d.date)}: ${kcal}, ${STATUS_TEXT[d.status]}${pending}`;
}

/**
 * Intake per day on one kcal scale for the week, with each day's target as a
 * tick. Colour by status: on target, under, over, waiting for estimates.
 */
export function NutritionBars({ days, todayStr, large = false, onDay }: {
  days: NutritionDay[];
  todayStr: string;
  large?: boolean;
  onDay?: (date: string) => void;
}) {
  const top = Math.max(1, ...days.map(d => d.kcal), ...days.map(d => (d.target ?? 0) * 1.2));
  const pct = (n: number) => `${Math.min(100, (n / top) * 100)}%`;
  return (
    <div className={`wk-bars${large ? ' wk-bars--lg' : ''}`} role="list" aria-label="Calories per day">
      {days.map(d => {
        const future = d.date > todayStr;
        const label = dayDescription(d);
        const body = (
          <>
            <span className="wk-bars__track">
              {d.kcal > 0 && <span className={`wk-bars__fill wk-bars__fill--${d.status}`} style={{ height: pct(d.kcal) }} />}
              {d.target != null && !future && <span className="wk-bars__target" style={{ bottom: pct(d.target) }} />}
            </span>
            <span className={`wk-bars__day${d.date === todayStr ? ' is-today' : ''}`}>{weekday(d.date, large ? 'short' : 'narrow')}</span>
            {large && <span className="wk-bars__kcal">{d.status === 'empty' ? '–' : d.kcal.toLocaleString()}</span>}
          </>
        );
        return onDay && d.meals.length > 0 ? (
          <button key={d.date} type="button" role="listitem" className="wk-bars__col" title={label} aria-label={label} onClick={() => onDay(d.date)}>
            {body}
          </button>
        ) : (
          <span key={d.date} role="listitem" className={`wk-bars__col${future ? ' is-future' : ''}`} title={label} aria-label={label}>
            {body}
          </span>
        );
      })}
    </div>
  );
}

const WORKOUT_TEXT: Record<WorkoutDay['status'], string> = {
  trained: 'trained',
  missed: 'missed a planned workout',
  planned: 'workout planned',
  rest: 'no workout',
};

/** Seven day cells: trained (filled), planned still to come (ring), missed (warning ring). */
export function WorkoutStrip({ days, todayStr }: { days: WorkoutDay[]; todayStr: string }) {
  return (
    <div className="wk-strip" role="list" aria-label="Workouts per day">
      {days.map(d => {
        const plan = d.planned ? `, ${d.done} of ${d.planned} planned done` : '';
        const label = `${dayLabel(d.date)}: ${d.sessions ? `${d.sessions} workout${d.sessions === 1 ? '' : 's'}` : WORKOUT_TEXT[d.status]}${plan}`;
        return (
          <span key={d.date} role="listitem" className="wk-strip__col" title={label} aria-label={label}>
            <span className={`wk-strip__cell wk-strip__cell--${d.status}`}>
              {d.status === 'trained' && d.sessions > 1 ? d.sessions : d.status === 'missed' ? '×' : ''}
            </span>
            <span className={`wk-strip__day${d.date === todayStr ? ' is-today' : ''}`}>{weekday(d.date)}</span>
          </span>
        );
      })}
    </div>
  );
}

/** Previous week, back to this week, next week. */
export function WeekNav({ start, thisWeek, onChange }: { start: string; thisWeek: string; onChange: (start: string) => void }) {
  return (
    <div className="cl-weeknav">
      <button className="icon-btn" aria-label="Previous week" onClick={() => onChange(addDays(start, -7))}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6" /></svg>
      </button>
      <button className="btn ghost btn-sm" disabled={start === thisWeek} onClick={() => onChange(thisWeek)}>This week</button>
      <button className="icon-btn" aria-label="Next week" onClick={() => onChange(addDays(start, 7))}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6" /></svg>
      </button>
    </div>
  );
}
