import { useMemo, useState } from 'react';
import { ProgressTabs } from '../views/Progress/ProgressView';
import type { ProgressData } from '../views/Progress/ProgressView';
import type { Modules } from '../access/types';
import type { AssignedWorkout, CalorieGoalLog, Exercise, NutritionComment, ProfileRecord, SessionComment, Workout } from '../types';
import { bodyweightFromDocs, daysFromDocs, summariesFromDocs } from '../stats/derive';
import type { StatsDoc } from '../stats/derive';
import { clientName, useClientDocs } from './data';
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
  trainerExpiresAt: number | null;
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

export function ClientDetail({ client, planModules, trainer, trainerExpiresAt, canWrite, focus, library, onBack, onPlan, onEditAssigned, onCopyWeek, onNotice }: Props) {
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

  // The client's data, live (rules let the current trainer read it). Their
  // history comes from the stats the server keeps (functions/src/stats.ts):
  // a few docs instead of every session and meal. The Plan and Workouts tabs
  // query only the month or the page they show.
  const stats = useClientDocs<StatsDoc>(client.uid, 'stats');
  const workouts = useClientDocs<Workout>(client.uid, 'workouts');
  const customExercises = useClientDocs<Exercise>(client.uid, 'exercises');
  const targets = useClientDocs<CalorieGoalLog>(client.uid, 'targets');
  const bodyProfile = useClientDocs<ProfileRecord>(client.uid, 'bodyProfile');
  const comments = useClientDocs<SessionComment>(client.uid, 'sessionComments');
  const dayComments = useClientDocs<NutritionComment>(client.uid, 'nutritionComments');

  const summaries = useMemo(() => summariesFromDocs(stats.docs), [stats.docs]);

  // Library exercises from this device, the client's own custom ones from their account.
  const exercises = useMemo(() => {
    const m = new Map([...library].filter(([, e]) => e.source === 'library'));
    for (const e of customExercises.docs) m.set(e.id, e);
    return [...m.values()];
  }, [library, customExercises.docs]);

  const progress: ProgressData = useMemo(() => ({
    summaries,
    exercises,
    bodyweight: bodyweightFromDocs(stats.docs),
    nutritionDays: daysFromDocs(stats.docs),
    calorieGoals: [...targets.docs].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    unit: bodyProfile.docs[0]?.unit ?? 'kg',
  }), [summaries, exercises, stats.docs, targets.docs, bodyProfile.docs]);

  const access = accessSummary(client, now);
  const loadError = [stats, workouts].find(r => r.error)?.error;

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
          <span className="cl-client__email">{client.email}</span>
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

      {loadError && <div className="cl-hint cl-hint--error">Could not load this client's data: {loadError}</div>}

      <div className="cl-client__body">
        {tab === 'plan' && (
          <ClientPlan
            clientUid={client.uid}
            ownWorkouts={workouts.docs}
            summaries={summaries}
            canPlan={canWrite}
            comments={comments.docs}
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
            comments={comments.docs}
            trainer={trainer}
            canComment={canWrite && modules.workout}
            onNotice={onNotice}
          />
        )}
        {tab === 'nutrition' && (
          <ClientNutrition
            clientUid={client.uid}
            targets={targets.docs}
            comments={dayComments.docs}
            trainer={trainer}
            canComment={canWrite && modules.nutrition}
            onNotice={onNotice}
            initialWeek={focus?.week}
          />
        )}
        {tab === 'progress' && (
          <div className="cl-progress">
            <ProgressTabs data={progress} modules={modules} loading={!stats.loaded} />
          </div>
        )}
        {tab === 'manage' && (
          <ClientManage
            client={client}
            planModules={planModules}
            trainerExpiresAt={trainerExpiresAt}
            canWrite={canWrite}
            targets={modules.nutrition ? targets.docs : null}
            onNotice={onNotice}
            onRemoved={onBack}
          />
        )}
      </div>
    </div>
  );
}
