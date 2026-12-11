import { useMemo, useState } from 'react';
import { ProgressTabs } from '../views/Progress/ProgressView';
import type { ProgressData } from '../views/Progress/ProgressView';
import type { Modules } from '../access/types';
import type {
  AssignedWorkout, Bodyweight, CalorieGoalLog, Exercise, NutritionLog, PlanDay, ProfileRecord, Session, SessionComment, Workout,
} from '../types';
import { clientName, useClientDocs } from './data';
import type { Client } from './data';
import { accessSummary, effectiveModules } from './model';
import { ClientPlan } from './ClientPlan';
import { ClientSessions } from './ClientSessions';
import { ClientManage } from './ClientManage';
import type { Notice } from './ClientsView';

type Tab = 'plan' | 'workouts' | 'progress' | 'manage';

interface Props {
  client: Client;
  planModules: Modules;
  trainer: { uid: string; name: string };
  trainerExpiresAt: number | null;
  canWrite: boolean;
  /** The trainer's local exercise library (names, units, custom exercises). */
  library: Map<string, Exercise>;
  onBack: () => void;
  onPlan: (dates: string[]) => void;
  onCopyWeek: (weekStart: string) => void;
  onNotice: (n: Notice) => void;
}

export function ClientDetail({ client, planModules, trainer, trainerExpiresAt, canWrite, library, onBack, onPlan, onCopyWeek, onNotice }: Props) {
  const modules = effectiveModules(client, planModules);
  const tabs: { id: Tab; label: string }[] = [
    ...(modules.workout ? [{ id: 'plan' as const, label: 'Plan' }, { id: 'workouts' as const, label: 'Workouts' }] : []),
    { id: 'progress', label: 'Progress' },
    { id: 'manage', label: 'Manage' },
  ];
  const [requested, setTab] = useState<Tab>(tabs[0].id);
  const [now] = useState(() => Date.now());
  const tab = tabs.some(t => t.id === requested) ? requested : tabs[0].id;

  // The client's data, live. Rules let the current trainer read it all.
  const sessions = useClientDocs<Session>(client.uid, 'sessions');
  const assigned = useClientDocs<AssignedWorkout>(client.uid, 'assignedWorkouts');
  const plan = useClientDocs<PlanDay>(client.uid, 'plan');
  const workouts = useClientDocs<Workout>(client.uid, 'workouts');
  const customExercises = useClientDocs<Exercise>(client.uid, 'exercises');
  const bodyweight = useClientDocs<Bodyweight>(client.uid, 'bodyweight');
  const foodLogs = useClientDocs<NutritionLog>(client.uid, 'foodLogs');
  const targets = useClientDocs<CalorieGoalLog>(client.uid, 'targets');
  const bodyProfile = useClientDocs<ProfileRecord>(client.uid, 'bodyProfile');
  const comments = useClientDocs<SessionComment>(client.uid, 'sessionComments');

  const finished = useMemo(
    () => sessions.docs.filter(s => s.finishedAt).sort((a, b) => b.date.localeCompare(a.date) || b.startedAt - a.startedAt),
    [sessions.docs],
  );

  // Library exercises from this device, the client's own custom ones from their account.
  const exercises = useMemo(() => {
    const m = new Map([...library].filter(([, e]) => e.source === 'library'));
    for (const e of customExercises.docs) m.set(e.id, e);
    return [...m.values()];
  }, [library, customExercises.docs]);

  const progress: ProgressData = useMemo(() => ({
    sessions: finished,
    exercises,
    bodyweight: bodyweight.docs,
    nutritionLogs: foodLogs.docs,
    calorieGoals: [...targets.docs].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    unit: bodyProfile.docs[0]?.unit ?? 'kg',
  }), [finished, exercises, bodyweight.docs, foodLogs.docs, targets.docs, bodyProfile.docs]);

  const access = accessSummary(client, now);
  const loadError = [sessions, assigned, plan].find(r => r.error)?.error;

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
            assigned={assigned.docs}
            ownPlan={plan.docs}
            ownWorkouts={workouts.docs}
            sessions={finished}
            canPlan={canWrite}
            onPlan={onPlan}
            onCopyWeek={onCopyWeek}
            onNotice={onNotice}
          />
        )}
        {tab === 'workouts' && (
          <ClientSessions
            clientUid={client.uid}
            sessions={finished}
            loaded={sessions.loaded}
            assigned={assigned.docs}
            comments={comments.docs}
            trainer={trainer}
            canComment={canWrite && modules.workout}
            onNotice={onNotice}
          />
        )}
        {tab === 'progress' && (
          <div className="cl-progress">
            <ProgressTabs data={progress} modules={modules} loading={!sessions.loaded} />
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
