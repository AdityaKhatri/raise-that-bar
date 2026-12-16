import { useState } from 'react';
import { formatDisplayDate, today } from '../lib/date';
import type { Modules } from '../access/types';
import type { AssignedWorkout } from '../types';
import { clientName, useClientDocsBetween, useClientStats, useClientTargets, useLastWorkout } from './data';
import { daysFromDocs, summariesFromDocs } from '../stats/derive';
import type { Client } from './data';
import {
  accessSummary, addDays, adherenceOf, effectiveModules, nutritionDaysFromTotals, nutritionDocIds, trainingDocIds, weekDates, weekLabel, weekStart, workoutDays,
} from './model';
import { NutritionBars, WeekNav, WorkoutStrip } from './WeekCharts';
import type { ClientFocus } from './ClientDetail';

interface Props {
  clients: Client[];
  planModules: Modules;
  /** The org's end date (ADR 0005). */
  orgExpiresAt: number | null;
  onOpen: (uid: string, focus?: ClientFocus) => void;
  /** Phones only: back to the list. */
  onBack: () => void;
}

/**
 * The trainer's dashboard (spec §6a): every client's week (Sunday to
 * Saturday) at a glance: workouts per day against the trainer's plan, calories
 * per day against the target, last workout and access end. Each row reads
 * only the week shown.
 */
export function ClientsOverview({ clients, planModules, orgExpiresAt, onOpen, onBack }: Props) {
  const [now] = useState(() => Date.now());
  const todayStr = today();
  const thisWeek = weekStart(todayStr);
  const [start, setStart] = useState(thisWeek);
  const nutrition = planModules.nutrition;

  return (
    <div className="cl-ov">
      <div className="cl-client__head">
        <button className="icon-btn cl-back" onClick={onBack} aria-label="Back to clients">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <div className="cl-client__who">
          <span className="cl-client__name">Dashboard</span>
          <span className="cl-client__email">{start === thisWeek ? 'This week' : 'Week'} · {weekLabel(start)}</span>
        </div>
        <WeekNav start={start} thisWeek={thisWeek} onChange={setStart} />
      </div>

      {clients.length === 0 ? (
        <div className="cl-placeholder">Your clients' weeks show here once someone accepts an invite.</div>
      ) : (
        <div className={`cl-ov__table${nutrition ? '' : ' cl-ov__table--no-nutrition'}`} role="table" aria-label={`Clients, week of ${weekLabel(start)}`}>
          <div className="cl-ov__row cl-ov__row--head" role="row">
            <span role="columnheader">Client</span>
            <span role="columnheader">Workouts</span>
            {nutrition && <span role="columnheader">Calories</span>}
            <span role="columnheader">Access</span>
          </div>
          {clients.map(c => (
            <OverviewRow
              key={c.uid}
              client={c}
              planModules={planModules}
              orgExpiresAt={orgExpiresAt}
              start={start}
              todayStr={todayStr}
              now={now}
              showNutrition={nutrition}
              onOpen={focus => onOpen(c.uid, focus)}
            />
          ))}
        </div>
      )}
      <p className="cl-item__meta cl-ov__foot">
        Workouts: a filled day was trained; a ring is a workout you planned that is still to come, × one that was missed.
        {nutrition && ' Calories: each bar is a day’s intake, the tick its target; on target is within 15%. The counts and average cover finished days logged in full: today, and days with meals waiting for an AI estimate (striped), are left out.'}
      </p>
    </div>
  );
}

function OverviewRow({ client, planModules, orgExpiresAt, start, todayStr, now, showNutrition, onOpen }: {
  client: Client;
  planModules: Modules;
  orgExpiresAt: number | null;
  start: string;
  todayStr: string;
  now: number;
  showNutrition: boolean;
  onOpen: (focus?: ClientFocus) => void;
}) {
  const modules = effectiveModules(client, planModules);
  const recent = useLastWorkout(client.uid, todayStr);
  const access = accessSummary(client, orgExpiresAt, now);
  const last = recent?.last ? { date: recent.last } : null;

  return (
    <div className="cl-ov__row" role="row">
      <button className="cl-ov__name" role="cell" onClick={() => onOpen()}>
        <span className="cl-row__name">{clientName(client)}</span>
        <span className="cl-row__meta">{recent === null ? '…' : last ? `Last workout ${formatDisplayDate(last.date)}` : 'No workouts yet'}</span>
      </button>
      {modules.workout ? (
        <WorkoutCell uid={client.uid} start={start} todayStr={todayStr} onOpen={() => onOpen({ tab: 'workouts' })} />
      ) : (
        <span className="cl-ov__cell" role="cell" data-label="Workouts"><span className="cl-row__meta">Off</span></span>
      )}
      {showNutrition && (modules.nutrition ? (
        <NutritionCell uid={client.uid} start={start} todayStr={todayStr} onOpen={() => onOpen({ tab: 'nutrition', week: start })} />
      ) : (
        <span className="cl-ov__cell" role="cell" data-label="Calories"><span className="cl-row__meta">Off</span></span>
      ))}
      <span className="cl-ov__cell cl-ov__access" role="cell" data-label="Access">
        <span className={`cl-badge cl-badge--${access.tone}`} title={access.long}>{access.short}</span>
      </span>
    </div>
  );
}

function WorkoutCell({ uid, start, todayStr, onOpen }: { uid: string; start: string; todayStr: string; onOpen: () => void }) {
  const end = addDays(start, 6);
  // Done workouts from the month's stats doc (shared with the row's last workout), not the sessions themselves.
  const stats = useClientStats(uid, trainingDocIds(start, end));
  const assigned = useClientDocsBetween<AssignedWorkout>(uid, 'assignedWorkouts', start, end);
  const loaded = stats.loaded && assigned.loaded;
  // Stats hold finished sessions only.
  const finished = summariesFromDocs(stats.docs).map(x => ({ date: x.date, assignedId: x.assignedId, finishedAt: x.startedAt + x.durationMs || 1 }));
  const days = workoutDays(finished, assigned.docs, weekDates(start), todayStr);
  const done = days.reduce((n, d) => n + d.sessions, 0);
  const planned = days.reduce((n, d) => n + d.planned, 0);
  const planDone = days.reduce((n, d) => n + d.done, 0);
  const missed = days.reduce((n, d) => n + d.missed, 0);
  const over = addDays(start, 6) < todayStr;

  return (
    <button className="cl-ov__cell" role="cell" data-label="Workouts" onClick={onOpen} title="Open workouts">
      {!loaded ? <span className="cl-row__meta">…</span> : (
        <>
          <WorkoutStrip days={days} todayStr={todayStr} />
          <span className="cl-ov__sum">
            <span className={done === 0 && over ? 'cl-ov__warn' : ''}>{done} workout{done === 1 ? '' : 's'}</span>
            {planned > 0 && <> · {planDone} of {planned} planned</>}
            {missed > 0 && <span className="cl-ov__warn"> · {missed} missed</span>}
          </span>
        </>
      )}
    </button>
  );
}

function NutritionCell({ uid, start, todayStr, onOpen }: { uid: string; start: string; todayStr: string; onOpen: () => void }) {
  // Day totals from the year's stats doc (one read, not every meal), and only the targets in force.
  const end = addDays(start, 6);
  const stats = useClientStats(uid, nutritionDocIds(start, end));
  const targets = useClientTargets(uid, start, end);
  const days = nutritionDaysFromTotals(daysFromDocs(stats.docs), targets.docs, weekDates(start));
  // Counts cover finished days: today is still going.
  const a = adherenceOf(days.filter(d => d.date < todayStr));
  const waiting = days.filter(d => d.status === 'pending').length;
  const todayLogged = days.some(d => d.date === todayStr && d.mealCount > 0);

  return (
    <button className="cl-ov__cell" role="cell" data-label="Calories" onClick={onOpen} title="Open the food log">
      {!stats.loaded || !targets.loaded ? <span className="cl-row__meta">…</span> : (
        <>
          <NutritionBars days={days} todayStr={todayStr} />
          <span className="cl-ov__sum">
            {a.noTarget ? <span className="cl-ov__warn">No target</span>
              : a.logged > 0 && (
                <span className={a.hit < a.logged / 2 ? 'cl-ov__warn' : ''}>{a.hit} of {a.logged} day{a.logged === 1 ? '' : 's'} on target</span>
              )}
            {a.avgKcal != null && <> · avg {a.avgKcal.toLocaleString()} kcal</>}
            {a.logged === 0 && (
              <span className={a.noTarget ? '' : waiting || todayLogged || start >= todayStr ? 'cl-row__meta' : 'cl-ov__warn'}>
                {a.noTarget ? ' · ' : ''}
                {waiting > 0 ? `${waiting} day${waiting === 1 ? '' : 's'} waiting for estimates` : todayLogged ? 'Logging today' : 'Nothing logged'}
              </span>
            )}
            {a.logged > 0 && waiting > 0 && <span className="cl-row__meta"> · {waiting} waiting</span>}
          </span>
        </>
      )}
    </button>
  );
}
