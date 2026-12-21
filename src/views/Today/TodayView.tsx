import { useCallback, useEffect, useMemo, useState } from 'react';
import { useActiveSession } from '../../context/ActiveSessionContext';
import { usePlanDay } from '../../hooks/usePlanDay';
import { useAssignedForDate } from '../../hooks/useAssignedWorkouts';
import { LogoMark } from '../../components/Logo/Logo';
import { deleteSession, getSession } from '../../db/sessions';
import { getWorkout } from '../../db/workouts';
import { getSessionsByDate } from '../../db/sessions';
import { getAllExercises } from '../../db/exercises';
import { useSessionComments } from '../../hooks/useSessionComments';
import { useNutritionComments } from '../../hooks/useNutritionComments';
import { WorkoutDetailPage } from '../../components/Workout/WorkoutDetailPage';
import { formatDuration, today } from '../../lib/date';
import { uid } from '../../lib/ids';
import { sessionFromAssigned, templateToSessionGroups } from '../../lib/sessionFromTemplate';
import { useSyncContext } from '../../context/SyncContext';
import type { Session, Workout, AssignedWorkout } from '../../types';
import { useCanWrite, useModules } from '../../access/accountContext';
import { useDataChanged } from '../../hooks/useDataChanged';
import { useHistory } from '../../hooks/useHistory';
import { useNutritionDays, useTrainingSummaries } from '../../hooks/useStats';
import { workoutDates } from '../../stats/derive';
import { useNutrients } from '../../hooks/useNutrients';
import { WaterCard } from '../../components/Water/WaterCard';
import { AddMealSheet } from '../Nutrition/AddMealSheet';
import { useDayMeals } from '../Nutrition/useMeals';
import { useGoals, useWaterDays } from '../Nutrition/useNutritionData';
import { NutritionCard } from './NutritionCard';
import { WeekRing } from './WeekRing';
import { DateNav } from './DateNav';
import { AssignedWorkoutCard, CommentLine, PlannedWorkoutCard } from './WorkoutCards';
import { WorkoutPickerModal } from './WorkoutPickerModal';
import { ActiveSessionView } from '../Session/ActiveSessionView';
import { SessionSummaryScreen } from '../Session/SessionSummary';
import { SessionDetailPage } from '../Session/SessionDetailPage';
import { effectiveSessionDuration } from '../Session/sessionTime';
import './Today.css';

const TODAY = today();

const QUOTES = [
  "The only bad workout is the one that didn't happen.",
  "Push yourself, because no one else is going to do it for you.",
  "Your body can stand almost anything. It's your mind you have to convince.",
  "Strength doesn't come from what you can do — it comes from overcoming what you thought you couldn't.",
  "The pain you feel today will be the strength you feel tomorrow.",
  "Success isn't always about greatness. It's about consistency.",
  "You don't have to be great to start, but you have to start to be great.",
  "No matter how slow you go, you are still lapping everyone on the couch.",
  "Discipline is choosing between what you want now and what you want most.",
  "Champions keep playing until they get it right.",
  "Every rep counts. Every session adds up.",
  "Show up. Do the work. Trust the process.",
];

function getDailyQuote(): string {
  const seed = new Date().toDateString();
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return QUOTES[Math.abs(hash) % QUOTES.length];
}

function getGreeting(name: string): string {
  const h = new Date().getHours();
  const timeGreet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return name ? `${timeGreet}, ${name.split(' ')[0]}` : timeGreet;
}

// ─── Idle Today View ──────────────────────────────────────────────────────────

export function TodayView({ onOpenNutrition, openSession }: {
  /** Opens the Nutrition tab on a day; absent with the nutrition module off. */
  onOpenNutrition?: (date: string) => void;
  /** A tapped notification about a session (docs/spec/notifications.md §3): show its day and details. `n` repeats a tap. */
  openSession?: { id: string; n: number } | null;
} = {}) {
  const { session, paused, startSession, resumeSession, unpauseSession } = useActiveSession();
  const { account, syncing, lastSync, syncNow } = useSyncContext();
  const modules = useModules();
  const canWrite = useCanWrite();
  const [selectedNutritionDate, setSelectedNutritionDate] = useState(TODAY);
  const { day } = usePlanDay(selectedNutritionDate);
  const assignedToday = useAssignedForDate(selectedNutritionDate);
  const [viewingAssigned, setViewingAssigned] = useState<AssignedWorkout | null>(null);
  // All finished sessions for the selected date, keyed by session id
  const [doneSessions, setDoneSessions] = useState<Map<string, Session>>(new Map());
  const [viewingWorkout, setViewingWorkout] = useState<Workout | null>(null);
  const [viewingSession, setViewingSession] = useState<Session | null>(null);
  const commentsBySession = useSessionComments();
  const commentsByDay = useNutritionComments();
  const [profileName, setProfileName] = useState('');
  // The day's meals and targets (add-meal sheet and the nutrition card); the Nutrition tab has the rest.
  const meals = useDayMeals(selectedNutritionDate);
  // Per-day totals across all dates (older days from the server's stats): the week ring.
  const nutritionDays = useNutritionDays(meals.version);
  const kcalTotals = useMemo(
    () => new Map([...(nutritionDays ?? new Map<string, { kcal: number }>())].map(([d, day]) => [d, day.kcal])),
    [nutritionDays],
  );
  const nutrients = useNutrients();
  const goalOn = useGoals();
  const [waterVersion, setWaterVersion] = useState(0);
  const water = useWaterDays(waterVersion, goalOn);
  const [showAddMeal, setShowAddMeal] = useState(false);
  // Dates with a finished workout, all history: week ticks and the streak.
  const summaries = useTrainingSummaries(session?.id ?? null);
  const weekSessionDates = useMemo(() => workoutDates(summaries ?? []), [summaries]);
  const [showWorkoutPicker, setShowWorkoutPicker] = useState(false);
  const [finishedSummary, setFinishedSummary] = useState<Session | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    if (!openSession) return;
    let live = true;
    getSession(openSession.id).then(s => {
      if (!live || !s || s.finishedAt === null) return;
      setSelectedNutritionDate(s.date);
      setViewingSession(s);
    }).catch(() => { /* stays on Today */ });
    return () => { live = false; };
  }, [openSession]);

  // A past day this device doesn't hold yet (account mode pulls recent history
  // first): fetch its records. They show through the reloads below.
  useHistory(['sessions', 'nutritionLog', 'nutritionComments', 'plan', 'assignedWorkouts'], selectedNutritionDate);

  // Load finished sessions for the selected date
  const loadDoneSessions = useCallback(() => {
    getSessionsByDate(selectedNutritionDate).then(sessions => {
      setDoneSessions(new Map(
        sessions.filter(s => s.finishedAt).map(s => [s.id, s])
      ));
    });
  }, [selectedNutritionDate]);
  useEffect(loadDoneSessions, [loadDoneSessions, session]); // re-run on date change or when active session finishes
  useDataChanged(['sessions'], loadDoneSessions);

  useEffect(() => {
    import('../../db/meta').then(m => m.getProfile()).then(p => { if (p.name) setProfileName(p.name); });
  }, []);

  function goalForDate(iso: string): number | null {
    return goalOn(iso)?.targetCalories ?? null;
  }

  async function startFreestyle() {
    const s: Session = {
      id: uid('sess'),
      date: selectedNutritionDate,
      startedAt: Date.now(),
      finishedAt: null,
      durationMs: null,
      workoutId: null,
      workoutName: 'Freestyle',
      unplanned: true,
      groups: [{ id: uid('g'), name: 'Main', groupType: 'main', blocks: [] }],
      notes: '',
      updatedAt: Date.now(),
    };
    await startSession(s);
  }

  async function startFromTemplate(workoutId: string) {
    const [workout, exercises] = await Promise.all([getWorkout(workoutId), getAllExercises()]);
    if (!workout) return;
    const exerciseMap = new Map(exercises.map(e => [e.id, e]));
    const s: Session = {
      id: uid('sess'),
      date: selectedNutritionDate,
      startedAt: Date.now(),
      finishedAt: null,
      durationMs: null,
      workoutId: workout.id,
      workoutName: workout.name,
      unplanned: false,
      groups: templateToSessionGroups(workout.groups, exerciseMap),
      notes: '',
      updatedAt: Date.now(),
    };
    await startSession(s);
  }

  async function startFromAssigned(a: AssignedWorkout) {
    await startSession(await sessionFromAssigned(a, selectedNutritionDate));
  }

  if (session && !paused) return <ActiveSessionView onFinish={s => setFinishedSummary(s)} />;

  if (finishedSummary) {
    return <SessionSummaryScreen session={finishedSummary} onDismiss={() => setFinishedSummary(null)} />;
  }

  if (viewingSession) {
    return (
      <SessionDetailPage
        comments={commentsBySession.get(viewingSession.id) ?? []}
        session={viewingSession}
        onBack={() => setViewingSession(null)}
        onEdit={() => { setViewingSession(null); resumeSession(viewingSession); }}
        onDelete={async () => {
          await deleteSession(viewingSession.id);
          setDoneSessions(prev => { const m = new Map(prev); m.delete(viewingSession.id); return m; });
          setViewingSession(null);
        }}
        onUpdate={(updated) => {
          setViewingSession(updated);
          setDoneSessions(prev => { const m = new Map(prev); m.set(updated.id, updated); return m; });
        }}
      />
    );
  }

  if (viewingAssigned) {
    const a = viewingAssigned;
    return (
      <WorkoutDetailPage
        workout={{ id: a.id, name: a.workout.name, notes: a.workout.notes, groups: a.workout.groups, archived: false, updatedAt: a.updatedAt }}
        subtitle={`Planned by ${a.assignedByName || 'your trainer'}${a.note ? ` · ${a.note}` : ''}`}
        onBack={() => setViewingAssigned(null)}
        onStart={paused && session ? undefined : () => { setViewingAssigned(null); void startFromAssigned(a); }}
      />
    );
  }

  if (viewingWorkout) {
    return (
      <WorkoutDetailPage
        workout={viewingWorkout}
        onBack={() => setViewingWorkout(null)}
        onStart={paused && session ? undefined : () => { setViewingWorkout(null); startFromTemplate(viewingWorkout.id); }}
      />
    );
  }

  return (
    <div className="today-view">

      {paused && session && (
        <div className="session-resume-banner">
          <div className="session-resume-banner__info">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
            </svg>
            <span>{session.workoutName} in progress</span>
          </div>
          <button className="btn primary btn-sm" onClick={unpauseSession}>Resume</button>
        </div>
      )}

      <div className="today-idle">
        <div className="today-hero">
          <div className="today-hero-top">
            <LogoMark size={28} />
            <div className="today-greeting">{getGreeting(profileName)}</div>
            {account && (
              <button
                className={`sync-indicator${syncing ? ' --syncing' : ''}${!syncing && lastSync && now - lastSync > 6 * 3600_000 ? ' --stale' : ''}`}
                onClick={syncNow}
                disabled={syncing}
                aria-label="Sync"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.5 2v6h-6" /><path d="M2.5 22v-6h6" />
                  <path d="M2.5 11.5a10 10 0 0 1 17.1-5.6L21.5 8" />
                  <path d="M21.5 12.5a10 10 0 0 1-17.1 5.6L2.5 16" />
                </svg>
              </button>
            )}
          </div>
          <div className="today-quote">"{getDailyQuote()}"</div>
        </div>

        {/* Weekly ring + date nav */}
        <WeekRing
          sessionDates={weekSessionDates}
          kcalTotals={kcalTotals}
          goalForDate={goalForDate}
          water={modules.nutrition ? water : null}
          selectedDate={selectedNutritionDate}
          onSelect={setSelectedNutritionDate}
        />
        <DateNav date={selectedNutritionDate} onChange={setSelectedNutritionDate} />

        {/* Workouts | Nutrition: stacked on phones, side by side on wide screens (styles/desktop.css). */}
        <div className="today-cols">
          {/* Workouts / Movement */}
          {modules.workout && (() => {
            const allSessions = Array.from(doneSessions.values());
            const plannedWorkoutIds = new Set(day?.workouts.map(pw => pw.workoutId) ?? []);
            const assignedIds = new Set(assignedToday.map(a => a.id));
            const unplannedSessions = allSessions.filter(s => s.assignedId
              ? !assignedIds.has(s.assignedId)
              : !s.workoutId || !plannedWorkoutIds.has(s.workoutId));
            const hasPlanned = day && day.workouts.length > 0;
            const hasAnything = hasPlanned || assignedToday.length > 0 || unplannedSessions.length > 0;

            const pausedSession = paused && session ? session : null;

            return (
              <div className="plan-section">
                <div className="plan-section-header">
                  <div className="plan-section-header__title">
                    <span className="plan-section-label plan-section-label--flush">Workouts</span>
                    {(() => {
                      const totalBurned = allSessions.reduce((sum, s) => sum + (s.estimatedKcal ?? 0), 0);
                      return totalBurned > 0 ? <span className="nutrition-burned-pill">{`−${totalBurned}`} kcal</span> : null;
                    })()}
                  </div>
                  {!pausedSession && canWrite && (
                    <div className="plan-section-header__actions">
                      <button className="btn outline btn-sm" onClick={() => setShowWorkoutPicker(true)}>
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                        </svg>
                        Workout
                      </button>
                      <button className="btn outline btn-sm" onClick={startFreestyle}>
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                        </svg>
                        Freestyle
                      </button>
                    </div>
                  )}
                </div>

                {hasPlanned && day!.workouts.map(pw => {
                  const doneSession = allSessions.find(s => s.workoutId === pw.workoutId) ?? null;
                  return (
                    <PlannedWorkoutCard
                      key={pw.workoutId}
                      workoutId={pw.workoutId}
                      note={pw.note}
                      doneSession={doneSession}
                      pausedSession={pausedSession}
                      onEdit={() => resumeSession(doneSession!)}
                      onResume={unpauseSession}
                      onView={w => setViewingWorkout(w)}
                      onViewSession={s => setViewingSession(s)}
                      comments={doneSession ? commentsBySession.get(doneSession.id) : undefined}
                    />
                  );
                })}

                {assignedToday.map(a => {
                  const doneSession = allSessions.find(s => s.assignedId === a.id) ?? null;
                  return (
                    <AssignedWorkoutCard
                      key={a.id}
                      assigned={a}
                      doneSession={doneSession}
                      pausedSession={pausedSession}
                      onEdit={() => resumeSession(doneSession!)}
                      onResume={unpauseSession}
                      onView={() => setViewingAssigned(a)}
                      onViewSession={s => setViewingSession(s)}
                      comments={doneSession ? commentsBySession.get(doneSession.id) : undefined}
                    />
                  );
                })}

                {unplannedSessions.map(s => (
                  <button
                    key={s.id}
                    className="plan-card plan-card--done plan-card--tap plan-card--wide"
                    onClick={() => setViewingSession(s)}
                  >
                    <div className="plan-card__body">
                      <div className="plan-card__name">{s.workoutName}</div>
                      <div className="plan-card__meta">
                        {s.groups.reduce((a, g) => a + g.blocks.length, 0)} exercises
                        {effectiveSessionDuration(s) ? ` · ${formatDuration(effectiveSessionDuration(s)!)}` : ''}
                      </div>
                      <CommentLine comments={commentsBySession.get(s.id)} />
                    </div>
                    <span className="plan-card__done-badge">
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                      Done
                    </span>
                  </button>
                ))}

                {!hasAnything && (
                  <div className="plan-empty">
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="plan-empty__icon">
                      <rect x="3" y="4" width="18" height="18" rx="2" />
                      <line x1="16" y1="2" x2="16" y2="6" />
                      <line x1="8" y1="2" x2="8" y2="6" />
                      <line x1="3" y1="10" x2="21" y2="10" />
                    </svg>
                    <span>Nothing planned for this day</span>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Nutrition (docs/spec/nutrition.md §7.4): the card opens the Nutrition tab. */}
          {modules.nutrition && (
            <NutritionCard
              logs={meals.logs}
              goal={meals.goal}
              nutrients={nutrients}
              comments={commentsByDay.get(selectedNutritionDate) ?? []}
              canWrite={canWrite}
              onAdd={() => setShowAddMeal(true)}
              onOpen={onOpenNutrition ? () => onOpenNutrition(selectedNutritionDate) : undefined}
            />
          )}

          {/* Water: the bottle shelf; the glass and the goal are on the Nutrition tab. */}
          {modules.nutrition && (
            <WaterCard
              date={selectedNutritionDate}
              today={TODAY}
              target={meals.goal}
              canWrite={canWrite}
              variant="shelf"
              onChange={() => setWaterVersion(v => v + 1)}
            />
          )}
        </div>
      </div>

      <WorkoutPickerModal
        open={showWorkoutPicker}
        onClose={() => setShowWorkoutPicker(false)}
        onPick={workoutId => { setShowWorkoutPicker(false); startFromTemplate(workoutId); }}
      />

      {showAddMeal && (
        <AddMealSheet
          nutrients={nutrients}
          onClose={() => setShowAddMeal(false)}
          onSave={async entry => { await meals.add(entry); setShowAddMeal(false); }}
        />
      )}
    </div>
  );
}
