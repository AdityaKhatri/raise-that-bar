import { useMemo, useState } from 'react';
import { ProgressTabs } from '../views/Progress/ProgressView';
import type { ProgressData } from '../views/Progress/ProgressView';
import type { Modules } from '../access/types';
import type { AssignedWorkout, CalorieGoalLog, Exercise, ProfileRecord } from '../types';
import { bodyweightFromDocs, daysFromDocs, summariesFromDocs } from '../stats/derive';
import type { StatsDoc } from '../stats/derive';
import { clientName, useClientDoc, useClientDocs } from './data';
import type { Client } from './data';
import { accessSummary, effectiveModules } from './model';
import { ClientPlan } from './ClientPlan';
import { ClientSessions } from './ClientSessions';
import { ClientManage } from './ClientManage';
import { ClientNutrition } from './ClientNutrition';
import type { Notice } from './ClientsView';

export type Tab = 'plan' | 'workouts' | 'nutrition' | 'progress' | 'manage';

/** Where to open a client: a tab, and for Nutrition the week to show. */
export interface ClientFocus {
  tab: Tab;
  week?: string;
}

interface Props {
  client: Client;
  planModules: Modules;
  trainer: { uid: string; name: string };
  /** The org's end date: clients' access ends at it at the latest (ADR 0005). */
  orgExpiresAt: number | null;
  /** The org's coaches, for the lead coach. */
  coaches: Client[];
  canWrite: boolean;
  focus?: ClientFocus;
  /** The trainer's local exercise library (names, units, custom exercises). */
  library: Map<string, Exercise>;
  onBack: () => void;
  onPlan: (dates: string[]) => void;
  onEditAssigned: (a: AssignedWorkout) => void;
  onCopyWeek: (weekStart: string) => void;
  onNotice: (n: Notice) => void;
}

export function ClientDetail({ client, planModules, trainer, orgExpiresAt, coaches, canWrite, focus, library, onBack, onPlan, onEditAssigned, onCopyWeek, onNotice }: Props) {
  const modules = effectiveModules(client, planModules);
  const tabs: { id: Tab; label: string }[] = [
    ...(modules.workout ? [{ id: 'plan' as const, label: 'Plan' }, { id: 'workouts' as const, label: 'Workouts' }] : []),
    ...(modules.nutrition ? [{ id: 'nutrition' as const, label: 'Nutrition' }] : []),
    { id: 'progress', label: 'Progress' },
    { id: 'manage', label: 'Manage' },
  ];
  const [requested, setTab] = useState<Tab>(focus?.tab ?? tabs[0].id);
  const [now] = useState(() => Date.now());
  const tab = tabs.some(t => t.id === requested) ? requested : tabs[0].id;

  // Each tab reads only what it shows (rules let the org's coaches read it):
  // the Plan tab the month on screen, Workouts a page of sessions, Nutrition
  // the week, Progress the server's stats docs, Manage the target in force.
  const access = accessSummary(client, orgExpiresAt, now);

  return (
    <div className="cl-client">
      <div className="cl-client__head">
        <button className="icon-btn cl-back" onClick={onBack} aria-label="Back to clients">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <div className="cl-client__who">
          <span className="cl-client__name">{clientName(client)}</span>
          <span className="cl-client__email">
            {client.email}
            {client.leadCoachId && ` · Lead coach: ${client.leadCoachId === trainer.uid ? 'you' : client.leadCoachName || 'a coach'}`}
          </span>
        </div>
        <span className={`cl-badge cl-badge--${access.tone}`} title={access.long}>{access.long}</span>
      </div>

      <div className="cl-tabs" role="tablist">
        {tabs.map(t => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`cl-tab${tab === t.id ? ' is-on' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="cl-client__body">
        {tab === 'plan' && (
          <ClientPlan
            clientUid={client.uid}
            canPlan={canWrite}
            trainer={trainer}
            canComment={canWrite && modules.workout}
            onPlan={onPlan}
            onEditAssigned={onEditAssigned}
            onCopyWeek={onCopyWeek}
            onNotice={onNotice}
          />
        )}
        {tab === 'workouts' && (
          <ClientSessions
            clientUid={client.uid}
            trainer={trainer}
            canComment={canWrite && modules.workout}
            onNotice={onNotice}
          />
        )}
        {tab === 'nutrition' && (
          <ClientNutrition
            clientUid={client.uid}
            trainer={trainer}
            canComment={canWrite && modules.nutrition}
            onNotice={onNotice}
            initialWeek={focus?.week}
          />
        )}
        {tab === 'progress' && (
          <ClientProgress clientUid={client.uid} library={library} modules={modules} />
        )}
        {tab === 'manage' && (
          <ClientManage
            client={client}
            planModules={planModules}
            orgExpiresAt={orgExpiresAt}
            coaches={coaches}
            me={trainer.uid}
            canWrite={canWrite}
            nutrition={modules.nutrition}
            onNotice={onNotice}
            onRemoved={onBack}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The client's charts and records over their whole history, from the stats
 * docs the server keeps (functions/src/stats.ts): about one small doc per
 * month instead of every session and meal. Read only while this tab is open.
 */
function ClientProgress({ clientUid, library, modules }: { clientUid: string; library: Map<string, Exercise>; modules: Modules }) {
  const stats = useClientDocs<StatsDoc>(clientUid, 'stats');
  const customExercises = useClientDocs<Exercise>(clientUid, 'exercises');
  const targets = useClientDocs<CalorieGoalLog>(clientUid, 'targets');
  const bodyProfile = useClientDoc<ProfileRecord>(clientUid, 'bodyProfile', 'profile');

  // Library exercises from this device, the client's own custom ones from their account.
  const exercises = useMemo(() => {
    const m = new Map([...library].filter(([, e]) => e.source === 'library'));
    for (const e of customExercises.docs) m.set(e.id, e);
    return [...m.values()];
  }, [library, customExercises.docs]);

  const progress: ProgressData = useMemo(() => ({
    summaries: summariesFromDocs(stats.docs),
    exercises,
    bodyweight: bodyweightFromDocs(stats.docs),
    nutritionDays: daysFromDocs(stats.docs),
    calorieGoals: [...targets.docs].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    unit: bodyProfile.doc?.unit ?? 'kg',
  }), [exercises, stats.docs, targets.docs, bodyProfile.doc]);

  return (
    <div className="cl-progress">
      {stats.error && <div className="cl-hint cl-hint--error">Could not load this client's history: {stats.error}</div>}
      <ProgressTabs data={progress} modules={modules} loading={!stats.loaded} />
    </div>
  );
}
