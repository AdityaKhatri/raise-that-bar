import { kcalStatus } from '../../lib/calories';
import { addDays, dayOfWeek, formatDateRange, today, weekOf, WEEKDAY_LETTER } from '../../lib/date';
import { daysInARow } from '../../lib/plate';
import './Today.css';

const TODAY = today();

// Rounded-square path hugging the day tile (viewBox 0 0 48 48, tile spans 5→43).
// Starts at top-centre so progress fills clockwise like a watch ring.
const RING_PATH = 'M24 2H33A13 13 0 0 1 46 15V33A13 13 0 0 1 33 46H15A13 13 0 0 1 2 33V15A13 13 0 0 1 15 2Z';

// A drop under each day, filled toward the day's water goal (viewBox 0 0 12 15).
const DROP_PATH = 'M6 1C6 1 1.5 6.4 1.5 9.5a4.5 4.5 0 0 0 9 0C10.5 6.4 6 1 6 1Z';

/** Today's week strip, Saturday to Friday: workouts, calorie rings, water drops and the three streaks. */
export function WeekRing({ sessionDates, kcalTotals, goalForDate, water, selectedDate, onSelect }: {
  sessionDates: Set<string>;
  kcalTotals: Map<string, number>;
  goalForDate: (iso: string) => number | null;
  /** Water per day and its goal; null with the nutrition module off. */
  water: { totals: Map<string, number>; goalMlOn: (iso: string) => number | null } | null;
  selectedDate: string;
  onSelect: (date: string) => void;
}) {
  // Streaks always count back from TODAY, whichever week is shown.
  const streakCount = daysInARow(iso => sessionDates.has(iso), TODAY);
  const streakEnd = sessionDates.has(TODAY) ? TODAY : addDays(TODAY, -1);
  const streakStart = addDays(streakEnd, 1 - streakCount);
  // Calories and water: days in a row at the goal, shown from 2.
  const kcalStreak = daysInARow(iso => kcalStatus(kcalTotals.get(iso) ?? 0, goalForDate(iso)) === 'hit', TODAY);
  const waterStreak = water
    ? daysInARow(iso => { const g = water.goalMlOn(iso); return !!g && (water.totals.get(iso) ?? 0) >= g; }, TODAY)
    : 0;

  const days = weekOf(selectedDate).map(iso => {
    const kcal = kcalTotals.get(iso) ?? 0;
    const goal = goalForDate(iso);
    return {
      iso,
      kcal,
      goal,
      kcalProgress: goal ? Math.min(kcal / goal, 1) : 0,
      kcalState: kcalStatus(kcal, goal),
      letter: WEEKDAY_LETTER[dayOfWeek(iso)],
      isToday: iso === TODAY,
      isSelected: iso === selectedDate,
      isFuture: iso > TODAY,
      hasWorkout: sessionDates.has(iso),
      isStreak: streakCount > 0 && iso >= streakStart && iso <= streakEnd,
      waterMl: water?.totals.get(iso) ?? 0,
      waterGoal: water?.goalMlOn(iso) ?? null,
    };
  });

  const isCurrentWeek = days.some(d => d.isToday);
  const weekLabel = isCurrentWeek ? 'This week' : formatDateRange(days[0].iso, days[6].iso);

  return (
    <div className="week-ring">
      <div className="week-ring__header">
        <span className="week-ring__title">{weekLabel}</span>
        <div className="week-streaks">
          {streakCount > 0 && (
            <div className="week-streak" role="img" aria-label={`Workouts: ${streakCount} day${streakCount === 1 ? '' : 's'} in a row`} title={`Workouts: ${streakCount} day${streakCount === 1 ? '' : 's'} in a row`}>
              <svg width="11" height="14" viewBox="0 0 11 14" fill="var(--accent)" aria-hidden="true">
                <path d="M6.5 0S2 4 2 7.5a4.5 4.5 0 009 0C11 4 6.5 0 6.5 0zM6.5 11a2.5 2.5 0 01-2.5-2.5c0-1.5 1.2-3 2.5-4.2 1.3 1.2 2.5 2.7 2.5 4.2A2.5 2.5 0 016.5 11z"/>
              </svg>
              <span className="week-streak__count">{streakCount}D</span>
            </div>
          )}
          {kcalStreak >= 2 && (
            <div className="week-streak week-streak--kcal" role="img" aria-label={`Calories on target: ${kcalStreak} days in a row`} title={`Calories on target: ${kcalStreak} days in a row`}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--kcal)" strokeWidth="3.2" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
              </svg>
              <span className="week-streak__count">{kcalStreak}D</span>
            </div>
          )}
          {waterStreak >= 2 && (
            <div className="week-streak week-streak--water" role="img" aria-label={`Water goal: ${waterStreak} days in a row`} title={`Water goal: ${waterStreak} days in a row`}>
              <svg width="11" height="14" viewBox="0 0 12 15" aria-hidden="true">
                <path d={DROP_PATH} fill="var(--water)" />
              </svg>
              <span className="week-streak__count">{waterStreak}D</span>
            </div>
          )}
        </div>
      </div>

      <div className="week-ring__days">
        {days.flatMap((day, i) => {
          const connector = i > 0
            ? <div key={`c${i}`} className={`week-conn${days[i - 1].isStreak && day.isStreak ? ' week-conn--on' : ''}`} />
            : null;

          const kcalHit = day.kcalState === 'hit';
          const showTrack = day.isSelected || (!!day.goal && !day.isFuture);
          const title = [
            day.hasWorkout ? 'Workout done' : null,
            day.goal ? `${day.kcal.toLocaleString()} / ${day.goal.toLocaleString()} kcal` : null,
            day.waterGoal ? `${(day.waterMl / 1000).toFixed(1)} / ${(day.waterGoal / 1000).toFixed(1)} L water` : null,
          ].filter(Boolean).join(' · ');
          const waterFill = day.waterGoal ? Math.min(1, day.waterMl / day.waterGoal) : day.waterMl > 0 ? 1 : 0;

          const sq = (
            <div
              key={day.iso}
              className="week-day"
              onClick={() => !day.isFuture && onSelect(day.iso)}
              style={!day.isFuture ? { cursor: 'pointer' } : undefined}
              title={title || undefined}
            >
              <div className="week-sq-wrap">
                {showTrack && (
                  <svg className="week-kcal-ring" viewBox="0 0 48 48" aria-hidden="true">
                    <path
                      d={RING_PATH}
                      pathLength={100}
                      className={`week-kcal-ring__track${day.isSelected ? ' week-kcal-ring__track--selected' : ''}`}
                    />
                    {day.kcalProgress > 0 && (
                      <path
                        d={RING_PATH}
                        pathLength={100}
                        className={`week-kcal-ring__fill week-kcal-ring__fill--${day.kcalState}`}
                        strokeDasharray={`${day.kcalProgress * 100} 100`}
                      />
                    )}
                  </svg>
                )}
                <div className={[
                  'week-sq',
                  day.hasWorkout && kcalHit ? 'week-sq--both' : day.hasWorkout ? 'week-sq--done' : kcalHit ? 'week-sq--kcal' : '',
                  day.isToday && !day.hasWorkout && !kcalHit ? 'week-sq--today' : '',
                  day.isFuture ? 'week-sq--future' : '',
                  day.isSelected ? 'week-sq--selected' : '',
                ].filter(Boolean).join(' ')}>
                  {day.hasWorkout || kcalHit
                    ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                    : !day.isFuture ? <div className="week-sq__dot" /> : null
                  }
                </div>
              </div>
              {water && (
                <svg className={`week-drop${waterFill >= 1 && day.waterGoal ? ' week-drop--met' : ''}`} width="10" height="12" viewBox="0 0 12 15" aria-hidden="true">
                  <clipPath id={`wd-${day.iso}`}>
                    <rect x="0" y={1 + 14 * (1 - waterFill)} width="12" height="15" />
                  </clipPath>
                  <path d={DROP_PATH} className="week-drop__track" />
                  {waterFill > 0 && <path d={DROP_PATH} className="week-drop__fill" clipPath={`url(#wd-${day.iso})`} />}
                </svg>
              )}
              <span className={[
                'week-day__lbl',
                day.isToday ? 'week-day__lbl--today' : '',
                day.isSelected ? 'week-day__lbl--selected' : '',
              ].filter(Boolean).join(' ')}>{day.letter}</span>
            </div>
          );

          return connector ? [connector, sq] : [sq];
        })}
      </div>
    </div>
  );
}
