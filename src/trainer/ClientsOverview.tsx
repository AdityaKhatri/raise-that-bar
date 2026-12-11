import { useState } from 'react';
import { formatDisplayDate, today } from '../lib/date';
import type { Modules } from '../access/types';
import type { AssignedWorkout, CalorieGoalLog, NutritionLog } from '../types';
import { clientName, useClientDocs, useClientDocsBetween, useClientDocsSince, useRecentSessions } from './data';
import type { Client } from './data';
import { accessSummary, addDays, adherence, effectiveModules, weekDates, weekLabel, weekStart } from './model';

interface Props {
  clients: Client[];
  planModules: Modules;
  onSelect: (uid: string) => void;
  /** Phones only: back to the list. */
  onBack: () => void;
}

/**
 * All clients at a glance for this week (Sunday to Saturday): who trained,
 * how much of the trainer's plan is done, days on calorie target, access end.
 */
export function ClientsOverview({ clients, planModules, onSelect, onBack }: Props) {
  const [now] = useState(() => Date.now());
  const start = weekStart(today());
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
          <span className="cl-client__name">This week</span>
          <span className="cl-client__email">{weekLabel(start)}</span>
        </div>
      </div>

      {clients.length === 0 ? (
        <div className="cl-placeholder">Your clients' week shows here once someone accepts an invite.</div>
      ) : (
        <div className="cl-ov__table" role="table" aria-label="Clients this week">
          <div className="cl-ov__row cl-ov__row--head" role="row">
            <span role="columnheader">Client</span>
            <span role="columnheader">Workouts</span>
            <span role="columnheader">Your plan</span>
            {nutrition && <span role="columnheader">On target</span>}
            <span role="columnheader">Access</span>
          </div>
          {clients.map(c => (
            <OverviewRow key={c.uid} client={c} planModules={planModules} start={start} now={now} showNutrition={nutrition} onSelect={() => onSelect(c.uid)} />
          ))}
        </div>
      )}
      <p className="cl-item__meta cl-ov__foot">
        On target: days logged within 15% of the calorie target, out of the days logged in full (days with meals
        waiting for an estimate are left out).
      </p>
    </div>
  );
}

function OverviewRow({ client, planModules, start, now, showNutrition, onSelect }: {
  client: Client;
  planModules: Modules;
  start: string;
  now: number;
  showNutrition: boolean;
  onSelect: () => void;
}) {
  const modules = effectiveModules(client, planModules);
  const end = addDays(start, 6);
  const todayStr = today();
  const recent = useRecentSessions(client.uid)?.list ?? null;
  // Only this week's: later weeks may hold many planned workouts.
  const assigned = useClientDocsBetween<AssignedWorkout>(client.uid, 'assignedWorkouts', start, end);
  const access = accessSummary(client, now);

  const week = recent?.filter(s => s.date >= start && s.date <= end) ?? null;
  const last = recent?.[0];
  const planned = assigned.loaded ? assigned.docs : null;
  const doneIds = new Set((week ?? []).map(s => s.assignedId).filter(Boolean));
  const due = planned?.filter(a => a.date <= todayStr) ?? [];
  const missed = due.filter(a => !doneIds.has(a.id) && a.date < todayStr).length;

  return (
    <button className="cl-ov__row" role="row" onClick={onSelect}>
      <span className="cl-ov__name" role="cell">
        <span className="cl-row__name">{clientName(client)}</span>
        <span className="cl-row__meta">{recent === null ? '…' : last ? `Last workout ${formatDisplayDate(last.date)}` : 'No workouts yet'}</span>
      </span>
      <span role="cell" data-label="Workouts">
        {!modules.workout ? <span className="cl-row__meta">Off</span> : week === null ? '…' : (
          <span className={week.length === 0 ? 'cl-ov__warn' : ''}>{week.length}</span>
        )}
      </span>
      <span role="cell" data-label="Your plan">
        {!modules.workout ? <span className="cl-row__meta">Off</span> : planned === null ? '…' : planned.length === 0 ? (
          <span className="cl-row__meta">Nothing planned</span>
        ) : (
          <>
            {planned.filter(a => doneIds.has(a.id)).length} of {planned.length} done
            {missed > 0 && <span className="cl-ov__warn"> · {missed} missed</span>}
          </>
        )}
      </span>
      {showNutrition && (
        <span role="cell" data-label="On target">
          {modules.nutrition ? <NutritionCell uid={client.uid} start={start} /> : <span className="cl-row__meta">Off</span>}
        </span>
      )}
      <span role="cell" data-label="Access">
        <span className={`cl-badge cl-badge--${access.tone}`}>{access.short}</span>
      </span>
    </button>
  );
}

function NutritionCell({ uid, start }: { uid: string; start: string }) {
  const logs = useClientDocsSince<NutritionLog>(uid, 'foodLogs', start);
  const targets = useClientDocs<CalorieGoalLog>(uid, 'targets');
  if (logs === null || !targets.loaded) return <>…</>;
  const a = adherence(logs, targets.docs, weekDates(start).filter(d => d <= today()));
  if (a.noTarget) return <span className="cl-ov__warn">No target</span>;
  if (a.logged === 0) return <span className="cl-row__meta">Nothing logged</span>;
  return (
    <span className={a.hit < a.logged / 2 ? 'cl-ov__warn' : ''}>
      {a.hit} of {a.logged} days{a.over > 0 ? ` · ${a.over} over` : ''}
    </span>
  );
}
