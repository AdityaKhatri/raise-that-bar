import { useState } from 'react';
import { today } from '../lib/date';
import { NUTRIENTS, NUTRIENT_LABEL, NUTRIENT_SHORT } from '../lib/nutrients';
import type { NutritionComment, NutritionLog, ProfileRecord, WaterLog } from '../types';
import { formatMl, totalsByDate, waterGoalFor } from '../lib/hydration';
import { newDayComment, removeDayComment, saveDayComment, useClientDoc, useClientDocsBetween, useClientTargets } from './data';
import { CommentThread } from './CommentThread';
import type { Notice } from './ClientsView';
import { addDays, adherenceOf, nutritionDays, targetOn, weekDates, weekLabel, weekStart } from './model';
import type { DayStatus, NutritionDay } from './model';
import { NutritionBars, WeekNav } from './WeekCharts';

const MEAL_LABEL: Record<string, string> = {
  breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack', misc: 'Other',
};

const STATUS_BADGE: Record<DayStatus, { text: string; tone: string } | null> = {
  empty: null,
  pending: { text: 'Waiting for estimates', tone: 'warn' },
  none: { text: 'No target', tone: 'note' },
  partial: { text: 'Under target', tone: 'warn' },
  hit: { text: 'On target', tone: 'ok' },
  over: { text: 'Over target', tone: 'off' },
};

/**
 * A client's food log, one week at a time (spec §6a, Nutrition tab): every
 * meal as they entered it, with each day's totals against the target in force.
 * Reads only the week shown; read-only for the trainer.
 */
interface CommentProps {
  clientUid: string;
  trainer: { uid: string; name: string };
  /** Rules: an active trainer, and the client's Nutrition module on. */
  canComment: boolean;
  onNotice: (n: Notice) => void;
}

export function ClientNutrition({ clientUid, trainer, canComment, onNotice, initialWeek }: CommentProps & {
  initialWeek?: string;
}) {
  const todayStr = today();
  const thisWeek = weekStart(todayStr);
  const [start, setStart] = useState(initialWeek ?? thisWeek);
  const end = addDays(start, 6);
  // The week shown: its meals, the targets in force, the trainer's comments on its days.
  const logs = useClientDocsBetween<NutritionLog>(clientUid, 'foodLogs', start, end);
  const targets = useClientTargets(clientUid, start, end).docs;
  const comments = useClientDocsBetween<NutritionComment>(clientUid, 'nutritionComments', start, end).docs.filter(c => !(c as { deleted?: boolean }).deleted);
  const days = nutritionDays(logs.docs, targets, weekDates(start));
  // Water (docs/spec/nutrition.md §6): each day's total against the goal that applied.
  const waterLogs = useClientDocsBetween<WaterLog>(clientUid, 'waterLogs', start, end).docs;
  const body = useClientDoc<ProfileRecord>(clientUid, 'bodyProfile', 'profile').doc;
  const waterTotals = totalsByDate(waterLogs);
  const waterOf = (date: string): DayWater | null => {
    const ml = waterTotals.get(date) ?? 0;
    const goal = waterGoalFor(targetOn(targets, date), body)?.ml ?? null;
    return ml > 0 || goal ? { ml, goal } : null;
  };
  // Counts and averages cover finished days: today is still going.
  const past = days.filter(d => d.date < todayStr);
  const a = adherenceOf(past);
  const full = past.filter(d => d.status !== 'empty' && d.status !== 'pending');
  const avg = (f: (d: NutritionDay) => number) => (full.length ? Math.round(full.reduce((n, d) => n + f(d), 0) / full.length) : null);
  const meals = days.reduce((n, d) => n + d.mealCount, 0);
  const pastWater = past.map(d => waterTotals.get(d.date) ?? 0).filter(ml => ml > 0);
  const avgWater = pastWater.length ? Math.round(pastWater.reduce((n, ml) => n + ml, 0) / pastWater.length) : null;
  // Newest day first; future days only when something is logged on them.
  const shown = [...days].reverse().filter(d => d.date <= todayStr || d.mealCount > 0);

  const scrollTo = (date: string) => document.getElementById(`cl-nday-${date}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="cl-nut">
      <div className="cl-plan__bar">
        <span className="cl-plan__month cl-nut__week">{weekLabel(start)}</span>
        <WeekNav start={start} thisWeek={thisWeek} onChange={setStart} />
      </div>

      {logs.error && <div className="cl-hint cl-hint--error">Could not load the food log: {logs.error}</div>}

      {!logs.loaded ? <div className="cl-hint">Loading…</div> : (
        <>
          <div className="cl-card cl-nut__summary">
            <NutritionBars days={days} todayStr={todayStr} large onDay={scrollTo} />
            <div className="cl-nut__stats">
              <Stat label="Days on target" value={a.noTarget ? 'No target' : a.logged ? `${a.hit} of ${a.logged}` : '–'} />
              <Stat label="Avg kcal" value={a.avgKcal?.toLocaleString() ?? '–'} />
              {/* Coaches see every nutrient, whatever the client sees (docs/spec/nutrition.md §1). */}
              {NUTRIENTS.map(n => {
                const v = avg(d => d[n]);
                return <Stat key={n} label={`Avg ${NUTRIENT_LABEL[n].toLowerCase()}`} value={v != null ? `${v} g` : '–'} />;
              })}
              <Stat label="Avg water" value={avgWater != null ? formatMl(avgWater) : '–'} />
              <Stat label="Meals logged" value={String(meals)} />
            </div>
            <p className="cl-item__meta">Counts and averages cover finished days logged in full: today, and days with a meal waiting for an AI estimate, are left out.</p>
          </div>

          {meals === 0 && <div className="cl-hint">No meals logged this week.</div>}

          <div className="cl-nut__days">
            {shown.map(d => (
              <Day
                key={d.date}
                day={d}
                water={waterOf(d.date)}
                isToday={d.date === todayStr}
                comments={comments.filter(c => c.date === d.date)}
                clientUid={clientUid}
                trainer={trainer}
                canComment={canComment}
                onNotice={onNotice}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="cl-nut__stat">
      <span className="cl-nut__stat-val">{value}</span>
      <span className="cl-nut__stat-label">{label}</span>
    </div>
  );
}

function DayComments({ date, comments, clientUid, trainer, canComment, onNotice }: CommentProps & { date: string; comments: NutritionComment[] }) {
  return (
    <CommentThread
      comments={comments}
      trainerUid={trainer.uid}
      canComment={canComment}
      compact
      title="Your comments"
      addLabel="Comment on this day"
      emptyText=""
      placeholder="A note for your client on this day's food…"
      onAdd={text => saveDayComment(clientUid, newDayComment(date, text, trainer))}
      onSave={(c, text) => saveDayComment(clientUid, { ...c, text, updatedAt: Date.now() })}
      onRemove={c => removeDayComment(clientUid, c.id)}
      onNotice={onNotice}
    />
  );
}

interface DayWater { ml: number; goal: number | null }

function waterText(w: DayWater): string {
  return `${formatMl(w.ml)}${w.goal ? ` / ${formatMl(w.goal)}` : ''} water`;
}

function Day({ day, water, isToday, comments, ...commentProps }: CommentProps & {
  day: NutritionDay;
  water: DayWater | null;
  isToday: boolean;
  comments: NutritionComment[];
}) {
  const title = new Date(`${day.date}T00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
  // Under target is not a verdict yet while the day is still going.
  const badge = isToday && day.status === 'partial' ? { text: 'So far today', tone: 'note' } : STATUS_BADGE[day.status];

  if (day.meals.length === 0) {
    return (
      <div className="cl-nday cl-nday--empty" id={`cl-nday-${day.date}`}>
        <div className="cl-nday__emptyrow">
          <span className="cl-nday__title">{title}</span>
          <span className="cl-row__meta">{water?.ml ? `No meals · ${waterText(water)}` : 'Nothing logged'}</span>
        </div>
        <DayComments date={day.date} comments={comments} {...commentProps} />
      </div>
    );
  }

  return (
    <section className="cl-nday" id={`cl-nday-${day.date}`} aria-label={title}>
      <header className="cl-nday__head">
        <span className="cl-nday__title">{title}</span>
        {badge && <span className={`cl-badge cl-badge--${badge.tone}`}>{badge.text}</span>}
        <span className="cl-nday__totals">
          <strong>{day.kcal.toLocaleString()}</strong>{day.target ? ` / ${day.target.toLocaleString()}` : ''} kcal
          {NUTRIENTS.filter(n => day[n] > 0).map(n => <span key={n}> · {day[n]} g {NUTRIENT_LABEL[n].toLowerCase()}</span>)}
          {water && <span> · {waterText(water)}</span>}
          {day.pending > 0 && <span className="cl-ov__warn"> · {day.pending} waiting</span>}
        </span>
      </header>
      <ul className="cl-meals">
        {day.meals.map(m => <Meal key={m.id} meal={m} />)}
      </ul>
      <div className="cl-nday__comments">
        <DayComments date={day.date} comments={comments} {...commentProps} />
      </div>
    </section>
  );
}

function Meal({ meal }: { meal: NutritionLog }) {
  const pending = meal.estimateState === 'pending';
  const name = meal.name || meal.aiDescription || 'Unnamed meal';
  const typed = meal.aiDescription && meal.aiDescription.trim() !== (meal.name ?? '').trim() ? meal.aiDescription : null;
  const loggedAt = meal.createdAt ? new Date(meal.createdAt) : null;
  const loggedText = loggedAt && !Number.isNaN(loggedAt.getTime())
    ? loggedAt.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <li className="cl-meal">
      <div className="cl-meal__when">
        <span className="cl-meal__time">{meal.time || '—'}</span>
        <span className="cl-meal__cat">{MEAL_LABEL[meal.category] ?? meal.category}</span>
      </div>
      <div className="cl-meal__what">
        <span className="cl-meal__name">{name}</span>
        {typed && <span className="cl-meal__typed">Typed: “{typed}”</span>}
        {meal.notes && <span className="cl-meal__notes">{meal.notes}</span>}
        {pending && meal.estimateError && <span className="cl-meal__error">Estimate failed: {meal.estimateError}</span>}
        <span className="cl-meal__meta">
          {pending ? 'Waiting for an AI estimate' : meal.estimateState === 'ai-triggered' ? 'AI estimate' : 'Entered by the client'}
          {loggedText && <> · logged {loggedText}</>}
        </span>
      </div>
      <div className="cl-meal__nums">
        {pending ? <span className="cl-ov__warn">Pending</span> : (
          <>
            <span className="cl-meal__kcal">{meal.kcal.toLocaleString()} kcal</span>
            <span className="cl-meal__macros">
              {NUTRIENTS.filter(n => meal[n] != null).map(n => (
                <span key={n} title={NUTRIENT_LABEL[n]}>{meal[n]} g {NUTRIENT_SHORT[n]}</span>
              ))}
            </span>
          </>
        )}
      </div>
    </li>
  );
}
