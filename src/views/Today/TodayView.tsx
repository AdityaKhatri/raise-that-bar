import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useActiveSession } from '../../context/ActiveSessionContext';
import { usePlanDay } from '../../hooks/usePlanDay';
import { useAssignedForDate } from '../../hooks/useAssignedWorkouts';
import { LogoMark } from '../../components/Logo/Logo';
import { deleteSession, putSession } from '../../db/sessions';
import { deleteWorkout, getWorkout, getAllWorkouts, putWorkout } from '../../db/workouts';
import { blankWorkout } from '../Workouts/workoutTools';
import { WorkoutEditor } from '../Workouts/WorkoutsView';
import { AIImportSheet } from '../../components/AIImportSheet/AIImportSheet';
import { getSessionsByDate } from '../../db/sessions';
import { getAllExercises } from '../../db/exercises';
import { kcalStatus } from '../../lib/calories';
import { useSessionComments } from '../../hooks/useSessionComments';
import { useNutritionComments } from '../../hooks/useNutritionComments';
import { Modal } from '../../components/Modal/Modal';
import { BottomSheet } from '../../components/BottomSheet/BottomSheet';
import { SearchBar } from '../../components/SearchBar/SearchBar';
import { Topbar } from '../../components/Topbar/Topbar';
import { CategoryIcon, CATEGORY_COLOR, CATEGORY_LABEL } from '../../components/CategoryIcon/CategoryIcon';
import { FilterChips } from '../../components/FilterChips/FilterChips';
import { today, toISODate, formatDisplayDate, formatDuration } from '../../lib/date';
import { extractYouTubeId } from '../../lib/youtube';
import { uid } from '../../lib/ids';
import { sessionFromAssigned, templateToSessionGroups } from '../../lib/sessionFromTemplate';
import { estimateWithBodyweight } from '../../lib/calorieEstimator';
import { MUSCLE_GROUP_MAP, MUSCLE_REGIONS, type MuscleRegion } from '../Analyze/bodyModel';
import { normaliseScores, type MuscleStats } from '../Analyze/analyzeEngine';
import { BodySvg } from '../Analyze/BodySvg';
import { useSyncContext } from '../../context/SyncContext';
import type { Session, SessionBlock, SessionSet, Workout, Exercise, AssignedWorkout, AssignedBlock, SessionComment } from '../../types';
import { useCanWrite, useModules } from '../../access/accountContext';
import { useDataChanged } from '../../hooks/useDataChanged';
import { useHistory } from '../../hooks/useHistory';
import { useNutritionDays, useTrainingSummaries } from '../../hooks/useStats';
import { lastPerformance, workoutDates } from '../../stats/derive';
import type { PrevBest } from '../../stats/derive';
import { useNutrients } from '../../hooks/useNutrients';
import { WaterCard } from '../../components/Water/WaterCard';
import { AddMealSheet } from '../Nutrition/AddMealSheet';
import { useDayMeals } from '../Nutrition/useMeals';
import { useGoals, useWaterDays } from '../Nutrition/useNutritionData';
import { NutritionCard } from './NutritionCard';
import { daysInARow } from '../../lib/plate';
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

const GROUP_CLASS: Record<string, string> = {
  warmup: 'g-warmup',
  mobility: 'g-mobility',
  activation: 'g-activation',
  main: 'g-main',
  accessory: 'g-accessory',
  cardio: 'g-cardio',
  cooldown: 'g-cooldown',
};

// ─── Idle Today View ──────────────────────────────────────────────────────────

export function TodayView({ onOpenNutrition }: {
  /** Opens the Nutrition tab on a day; absent with the nutrition module off. */
  onOpenNutrition?: (date: string) => void;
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="plan-section-label" style={{ marginBottom: 0 }}>Workouts</span>
                    {(() => {
                      const totalBurned = allSessions.reduce((sum, s) => sum + (s.estimatedKcal ?? 0), 0);
                      return totalBurned > 0 ? <span className="nutrition-burned-pill">{`−${totalBurned}`} kcal</span> : null;
                    })()}
                  </div>
                  {!pausedSession && canWrite && (
                    <div style={{ display: 'flex', gap: 6 }}>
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
                    className="plan-card plan-card--done"
                    style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
                    onClick={() => setViewingSession(s)}
                  >
                    <div style={{ flex: 1 }}>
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

// ─── Week Ring ────────────────────────────────────────────────────────────────

const DAY_LETTER: Record<number, string> = { 0: 'S', 1: 'M', 2: 'T', 3: 'W', 4: 'T', 5: 'F', 6: 'S' };
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function formatWeekRange(startIso: string, endIso: string): string {
  const [, sm, sd] = startIso.split('-').map(Number);
  const [, em, ed] = endIso.split('-').map(Number);
  if (sm === em) return `${MONTHS[sm - 1]} ${sd}–${ed}`;
  return `${MONTHS[sm - 1]} ${sd} – ${MONTHS[em - 1]} ${ed}`;
}

// Rounded-square path hugging the day tile (viewBox 0 0 48 48, tile spans 5→43).
// Starts at top-centre so progress fills clockwise like a watch ring.
const RING_PATH = 'M24 2H33A13 13 0 0 1 46 15V33A13 13 0 0 1 33 46H15A13 13 0 0 1 2 33V15A13 13 0 0 1 15 2Z';

// A drop under each day, filled toward the day's water goal (viewBox 0 0 12 15).
const DROP_PATH = 'M6 1C6 1 1.5 6.4 1.5 9.5a4.5 4.5 0 0 0 9 0C10.5 6.4 6 1 6 1Z';

function WeekRing({ sessionDates, kcalTotals, goalForDate, water, selectedDate, onSelect }: {
  sessionDates: Set<string>;
  kcalTotals: Map<string, number>;
  goalForDate: (iso: string) => number | null;
  /** Water per day and its goal; null with the nutrition module off. */
  water: { totals: Map<string, number>; goalMlOn: (iso: string) => number | null } | null;
  selectedDate: string;
  onSelect: (date: string) => void;
}) {
  const todayDate = new Date(TODAY + 'T00:00:00');
  const selDate = new Date(selectedDate + 'T00:00:00');

  // Week anchors to whichever Saturday is on or before selectedDate
  const daysSinceSat = selDate.getDay() === 6 ? 0 : selDate.getDay() + 1;

  // Streak — always computed backwards from TODAY, regardless of which week is shown
  const streakDates = new Set<string>();
  const streakCur = new Date(todayDate);
  if (!sessionDates.has(TODAY)) streakCur.setDate(streakCur.getDate() - 1);
  while (true) {
    const iso = toISODate(streakCur);
    if (sessionDates.has(iso)) { streakDates.add(iso); streakCur.setDate(streakCur.getDate() - 1); }
    else break;
  }
  const streakCount = streakDates.size;
  // Calories and water: days in a row at the goal, shown from 2.
  const kcalStreak = daysInARow(iso => kcalStatus(kcalTotals.get(iso) ?? 0, goalForDate(iso)) === 'hit', TODAY);
  const waterStreak = water
    ? daysInARow(iso => { const g = water.goalMlOn(iso); return !!g && (water.totals.get(iso) ?? 0) >= g; }, TODAY)
    : 0;

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(selDate);
    d.setDate(selDate.getDate() - daysSinceSat + i);
    const iso = toISODate(d);
    const kcal = kcalTotals.get(iso) ?? 0;
    const goal = goalForDate(iso);
    return {
      iso,
      kcal,
      goal,
      kcalProgress: goal ? Math.min(kcal / goal, 1) : 0,
      kcalState: kcalStatus(kcal, goal),
      letter: DAY_LETTER[d.getDay()],
      isToday: iso === TODAY,
      isSelected: iso === selectedDate,
      isFuture: d > todayDate,
      hasWorkout: sessionDates.has(iso),
      isStreak: streakDates.has(iso),
      waterMl: water?.totals.get(iso) ?? 0,
      waterGoal: water?.goalMlOn(iso) ?? null,
    };
  });

  const isCurrentWeek = days.some(d => d.isToday);
  const weekLabel = isCurrentWeek ? 'This week' : formatWeekRange(days[0].iso, days[6].iso);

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

// ─── Date Nav ────────────────────────────────────────────────────────────────

function DateNav({ date, onChange }: { date: string; onChange: (d: string) => void }) {
  const isToday = date === TODAY;

  function shift(delta: number) {
    const d = new Date(date + 'T00:00:00');
    d.setDate(d.getDate() + delta);
    const next = toISODate(d);
    if (next <= TODAY) onChange(next);
  }

  const label = isToday ? 'Today' : formatDisplayDate(date);

  return (
    <div className="date-nav">
      <button className="icon-btn date-nav__arrow" onClick={() => shift(-1)} aria-label="Previous day">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <polyline points="15 18 9 12 15 6" />
        </svg>
      </button>
      <span className="date-nav__label">{label}</span>
      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
        {!isToday && (
          <button className="btn outline btn-sm" onClick={() => onChange(TODAY)} style={{ fontSize: 10, padding: '2px 8px' }}>
            Today
          </button>
        )}
        <button className="icon-btn date-nav__arrow" onClick={() => shift(1)} disabled={isToday} aria-label="Next day">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/** A workout the trainer planned for this day. Read-only: the trainer moves or removes it. */
/** "2 comments from Subina" under a done workout. */
function CommentLine({ comments }: { comments: SessionComment[] | undefined }) {
  if (!comments?.length) return null;
  const authors = [...new Set(comments.map(c => c.authorName).filter(Boolean))];
  return (
    <div className="plan-card__comments">
      {comments.length} comment{comments.length === 1 ? '' : 's'}{authors.length ? ` from ${authors.join(', ')}` : ''}
    </div>
  );
}

function AssignedWorkoutCard({ assigned, doneSession, pausedSession, onEdit, onResume, onView, onViewSession, comments }: {
  assigned: AssignedWorkout;
  doneSession: Session | null;
  pausedSession: Session | null;
  onEdit: () => void;
  onResume: () => void;
  onView: () => void;
  onViewSession: (s: Session) => void;
  comments?: SessionComment[];
}) {
  const isDone = doneSession !== null;
  const isPausedMatch = pausedSession !== null && pausedSession.assignedId === assigned.id;
  const exCount = assigned.workout.groups.reduce((a, g) => a + g.blocks.length, 0);

  function handleCardClick() {
    if (isDone) onViewSession(doneSession);
    else if (isPausedMatch) onResume();
    else onView();
  }

  return (
    <div className={`plan-card plan-card--assigned${isDone ? ' plan-card--done' : ''}`} style={{ cursor: 'pointer' }} onClick={handleCardClick}>
      <div style={{ flex: 1 }}>
        <div className="plan-card__name">{assigned.workout.name}</div>
        <div className="plan-card__meta">
          {`${exCount} exercise${exCount !== 1 ? 's' : ''}`}
          {assigned.note ? ` · ${assigned.note}` : ''}
          {isDone && effectiveSessionDuration(doneSession) ? ` · ${formatDuration(effectiveSessionDuration(doneSession)!)}` : ''}
        </div>
        <div className="plan-card__by">Planned by {assigned.assignedByName || 'your trainer'}</div>
        <CommentLine comments={comments} />
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }} onClick={e => e.stopPropagation()}>
        {isDone ? (
          <>
            <span className="plan-card__done-badge">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              Done
            </span>
            <button className="btn outline btn-sm" onClick={e => { e.stopPropagation(); onEdit(); }}>Edit</button>
          </>
        ) : isPausedMatch ? (
          <button className="btn primary btn-sm" onClick={e => { e.stopPropagation(); onResume(); }}>Resume</button>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        )}
      </div>
    </div>
  );
}

function PlannedWorkoutCard({ workoutId, note, doneSession, pausedSession, onEdit, onResume, onView, onViewSession, comments }: {
  workoutId: string;
  note: string;
  doneSession: Session | null;
  pausedSession: Session | null;
  onEdit: () => void;
  onResume: () => void;
  onView: (w: Workout) => void;
  onViewSession: (s: Session) => void;
  comments?: SessionComment[];
}) {
  const [workout, setWorkout] = useState<Workout | null>(null);

  useEffect(() => {
    getWorkout(workoutId).then(w => { if (w) setWorkout(w); });
  }, [workoutId]);

  const isDone = doneSession !== null;
  const isPausedMatch = pausedSession !== null && pausedSession.workoutId === workoutId;
  const name = workout?.name ?? workoutId;
  const exCount = workout ? workout.groups.reduce((a, g) => a + g.blocks.length, 0) : null;

  function handleCardClick() {
    if (isDone) onViewSession(doneSession);
    else if (isPausedMatch) onResume();
    else if (workout) onView(workout);
  }

  return (
    <div
      className={`plan-card${isDone ? ' plan-card--done' : ''}`}
      style={{ cursor: 'pointer' }}
      onClick={handleCardClick}
    >
      <div style={{ flex: 1 }}>
        <div className="plan-card__name">{name}</div>
        <div className="plan-card__meta">
          {exCount !== null ? `${exCount} exercise${exCount !== 1 ? 's' : ''}` : ''}
          {note ? ` · ${note}` : ''}
          {isDone && doneSession && effectiveSessionDuration(doneSession) ? ` · ${formatDuration(effectiveSessionDuration(doneSession)!)}` : ''}
        </div>
        <CommentLine comments={comments} />
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }} onClick={e => e.stopPropagation()}>
        {isDone ? (
          <>
            <span className="plan-card__done-badge">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              Done
            </span>
            <button className="btn outline btn-sm" onClick={e => { e.stopPropagation(); onEdit(); }}>Edit</button>
          </>
        ) : isPausedMatch ? (
          <button className="btn primary btn-sm" onClick={e => { e.stopPropagation(); onResume(); }}>Resume</button>
        ) : (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        )}
      </div>
    </div>
  );
}

function effectiveSessionDuration(session: Session): number | null {
  const sessionMs = session.durationMs ?? 0;
  let timedSetsTotalSec = 0;
  for (const g of session.groups) {
    for (const b of g.blocks) {
      if (b.skipped) continue;
      for (const s of b.sets) {
        if (s.completed && s.time != null) timedSetsTotalSec += s.time;
      }
    }
  }
  const timedMs = timedSetsTotalSec * 1000;
  const result = Math.max(sessionMs, timedMs);
  return result > 0 ? result : null;
}

// ─── Active Session View ──────────────────────────────────────────────────────

function isTimeBased(ex: Exercise | undefined): boolean {
  if (!ex) return false;
  if (ex.defaultUnit === 'sec' || ex.defaultUnit === 'min') return true;
  if (ex.category === 'cardio' || ex.category === 'stretching' || ex.category === 'yoga' || ex.category === 'meditation' || ex.category === 'breathing') return true;
  return false;
}

function formatTime(secs: number): string {
  if (secs >= 60) {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return s > 0 ? `${m}m ${s}s` : `${m}m`;
  }
  return `${secs}s`;
}

function formatTimerDisplay(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function prescriptionLabel(block: SessionBlock, ex?: Exercise): string {
  const n = block.sets.length;
  const first = block.sets[0];
  if (!first) return `${n} set${n !== 1 ? 's' : ''}`;
  if (isTimeBased(ex)) {
    const t = first.time != null ? formatTime(first.time) : '?';
    return `${n} × ${t}`;
  }
  const reps = first.reps != null ? first.reps : '?';
  const weight = first.weight != null ? ` @ ${first.weight}kg` : '';
  return `${n} × ${reps}${weight}`;
}

function ActiveSessionView({ onFinish }: { onFinish: (session: Session) => void }) {
  const { session, updateSession, finishSession, discardSession, pauseSession } = useActiveSession();
  const [confirmExit, setConfirmExit] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [pickerGroupId, setPickerGroupId] = useState<string | null>(null);
  const [exerciseMap, setExerciseMap] = useState<Map<string, Exercise>>(new Map());
  const [expandedBlock, setExpandedBlock] = useState<string | null>(null);
  const [showAllSetsFor, setShowAllSetsFor] = useState<string | null>(null);
  const [miniVideoUrl, setMiniVideoUrl] = useState<string | null>(null);
  const summaries = useTrainingSummaries();
  // Per-set timer: key is `${groupId}:${blockId}:${setIndex}`
  const [timerKey, setTimerKey] = useState<string | null>(null);
  const [timerStartedAt, setTimerStartedAt] = useState<number | null>(null);
  const [timerSecs, setTimerSecs] = useState(0);

  const isEditing = session?.finishedAt !== null && session?.finishedAt !== undefined;

  useEffect(() => {
    getAllExercises().then(all => {
      setExerciseMap(new Map(all.map(e => [e.id, e])));
    });
  }, []);

  const sessionId = session?.id ?? null;

  // "Prev:" per exercise: the heaviest set of the latest finished session that did it (all history).
  const prevBestMap = useMemo<Map<string, PrevBest>>(
    () => lastPerformance(summaries ?? [], sessionId),
    [summaries, sessionId],
  );

  const sessionStartedAt = session?.startedAt ?? null;
  useEffect(() => {
    if (!sessionStartedAt) return;
    const interval = setInterval(() => setElapsed(Date.now() - sessionStartedAt), 1000);
    return () => clearInterval(interval);
  }, [sessionStartedAt]);

  useEffect(() => {
    if (!timerKey || !timerStartedAt) return;
    const interval = setInterval(() => {
      setTimerSecs(Math.floor((Date.now() - timerStartedAt) / 1000));
    }, 500);
    return () => clearInterval(interval);
  }, [timerKey, timerStartedAt]);

  if (!session) return null;
  const s = session;

  const mins = Math.floor(elapsed / 60000);
  const secs = Math.floor((elapsed % 60000) / 1000);

  // Overall progress
  const totalSets = s.groups.reduce((a, g) => a + g.blocks.reduce((b, bl) => b + bl.sets.length, 0), 0);
  const doneSets = s.groups.reduce((a, g) => a + g.blocks.reduce((b, bl) => b + bl.sets.filter(st => st.completed).length, 0), 0);
  const progress = totalSets > 0 ? doneSets / totalSets : 0;

  function updateSet(groupId: string, blockId: string, setIndex: number, patch: Partial<SessionSet>) {
    const groups = s.groups.map(g => {
      if (g.id !== groupId) return g;
      return {
        ...g,
        blocks: g.blocks.map(b => {
          if (b.id !== blockId) return b;
          const sets = b.sets.map((set, i) => i === setIndex ? { ...set, ...patch } : set);
          return { ...b, sets };
        }),
      };
    });
    updateSession({ ...s, groups });
  }

  function addSet(groupId: string, blockId: string) {
    const groups = s.groups.map(g => {
      if (g.id !== groupId) return g;
      return {
        ...g,
        blocks: g.blocks.map(b => {
          if (b.id !== blockId) return b;
          const lastSet = b.sets[b.sets.length - 1];
          const timeBased = isTimeBased(exerciseMap.get(b.exerciseId));
          const newSet: SessionSet = {
            completed: false,
            weight: lastSet?.weight ?? null,
            reps: timeBased ? null : (lastSet?.reps ?? null),
            time: timeBased ? (lastSet?.time ?? null) : null,
            distance: null, rpe: null, notes: '',
          };
          return { ...b, sets: [...b.sets, newSet] };
        }),
      };
    });
    updateSession({ ...s, groups });
  }

  function addExerciseToGroup(groupId: string, exercise: Exercise) {
    const block: SessionBlock = {
      id: uid('b'),
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      skipped: false,
      skipReason: '',
      sets: [{ completed: false, weight: null, reps: null, time: null, distance: null, rpe: null, notes: '' }],
    };
    const groups = s.groups.map(g =>
      g.id === groupId ? { ...g, blocks: [...g.blocks, block] } : g
    );
    updateSession({ ...s, groups });
  }

  function logSet(groupId: string, block: SessionBlock) {
    const si = block.sets.findIndex(st => !st.completed);
    if (si < 0) return;

    // If a timer was running for this set, stop it and use its value
    const thisTimerKey = `${groupId}:${block.id}:${si}`;
    let effectiveTime = block.sets[si].time;
    if (timerKey === thisTimerKey && timerSecs > 0) {
      effectiveTime = timerSecs;
      setTimerKey(null);
      setTimerStartedAt(null);
      setTimerSecs(0);
    }

    const logged = { ...block.sets[si], time: effectiveTime };
    const nextIdx = si + 1;
    const groups = s.groups.map(g => {
      if (g.id !== groupId) return g;
      return {
        ...g,
        blocks: g.blocks.map(b => {
          if (b.id !== block.id) return b;
          const sets = b.sets.map((set, i) => {
            if (i === si) return { ...set, completed: true, time: effectiveTime };
            // Pre-fill the immediately next set with the just-logged values
            if (i === nextIdx) return { ...set, weight: logged.weight, reps: logged.reps, time: logged.time };
            return set;
          });
          return { ...b, sets };
        }),
      };
    });
    updateSession({ ...s, groups });
    if (si === block.sets.length - 1) setExpandedBlock(null);
  }

  return (
    <div className="today-view">
      <Topbar title={isEditing ? 'Session / Editing' : 'Session / In progress'} />

      {/* Editing banner */}
      {isEditing && (
        <div className="session-edit-banner">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          Completed session — editing
        </div>
      )}

      {/* Session header + progress bar */}
      <div className="session-header">
        <div className="session-header__left">
          {!isEditing && (
            <div className="session-timer mono">
              {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
            </div>
          )}
          <div className="session-name">{s.workoutName}</div>
        </div>
        <div className="session-header__right">
          <span className="session-progress-label">{doneSets}/{totalSets}</span>
          {!isEditing && (
            <button
              className="icon-btn session-pause-btn"
              onClick={() => pauseSession()}
              aria-label="Pause session"
              title="Pause & exit"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <rect x="5" y="4" width="4" height="16" rx="1" />
                <rect x="15" y="4" width="4" height="16" rx="1" />
              </svg>
            </button>
          )}
        </div>
      </div>
      <div className="session-progress">
        <div className="session-progress__bar" style={{ width: `${progress * 100}%` }} />
      </div>

      {/* Scrollable groups — Browse → Focus */}
      <div className="session-scroll">
        {s.groups.map(group => {
          const groupClass = GROUP_CLASS[group.groupType] ?? 'g-main';
          const completedCount = group.blocks.reduce((a, b) => a + b.sets.filter(st => st.completed).length, 0);
          const totalCount = group.blocks.reduce((a, b) => a + b.sets.length, 0);

          return (
            <div key={group.id} className={`group ${groupClass}`}>
              <div className="group-head">
                <span className="gname">{group.name}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className="gmeta">{completedCount}/{totalCount}</span>
                  <button
                    className="icon-btn"
                    style={{ width: 22, height: 22, borderRadius: 3 }}
                    onClick={() => setPickerGroupId(group.id)}
                    title="Add exercise"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                  </button>
                </div>
              </div>

              {group.blocks.map(block => {
                const ex = exerciseMap.get(block.exerciseId);
                const timeBased = isTimeBased(ex);
                const blockKey = `${group.id}:${block.id}`;
                const isOpen = expandedBlock === blockKey;
                const pendingIdx = block.sets.findIndex(st => !st.completed);
                const allDone = pendingIdx === -1;

                return (
                  <div key={block.id} className={`browse-block${isOpen ? ' browse-block--open' : ''}${allDone ? ' browse-block--done' : ''}`}>
                    {/* Compact row */}
                    <div className="browse-row">
                      <button
                        className="browse-row__tap"
                        onClick={() => setExpandedBlock(isOpen ? null : blockKey)}
                      >
                        <div className="browse-row__left">
                          <div className="browse-row__name-row">
                            <span className="browse-row__name">{block.exerciseName}</span>
                            {ex?.videoUrl && (
                              <button
                                className="video-play-btn"
                                onClick={e => {
                                  e.stopPropagation();
                                  setMiniVideoUrl(miniVideoUrl === ex.videoUrl ? null : ex.videoUrl!);
                                }}
                                aria-label="Play video"
                              >
                                <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor">
                                  <polygon points="5,3 19,12 5,21" />
                                </svg>
                              </button>
                            )}
                          </div>
                          <span className="browse-row__prescription">{prescriptionLabel(block, ex)}</span>
                          {(() => {
                            const prev = prevBestMap.get(block.exerciseId);
                            if (!prev) return null;
                            const label = timeBased
                              ? (prev.time != null ? formatTime(prev.time) : '')
                              : [prev.weight != null ? `${prev.weight}kg` : null, prev.reps != null ? `${prev.reps} reps` : null]
                                  .filter(Boolean).join(' × ');
                            if (!label) return null;
                            return <span className="browse-row__prev">Prev: {label}</span>;
                          })()}
                        </div>
                      </button>
                      <div className="browse-row__dots" onClick={() => setExpandedBlock(isOpen ? null : blockKey)} style={{ cursor: 'pointer' }}>
                        {block.sets.map((set, i) => (
                          <span
                            key={i}
                            className={`sdot${set.completed ? ' sdot--done' : i === pendingIdx ? ' sdot--next' : ''}`}
                          />
                        ))}
                      </div>
                    </div>

                    {/* Focus panel — next pending set */}
                    {isOpen && !allDone && (() => {
                      const si = pendingIdx;
                      const set = block.sets[si];
                      return (
                        <div className="focus-panel">
                          <div className="focus-panel__header">
                            <span className="focus-panel__setnum">SET {si + 1} / {block.sets.length}</span>
                            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                              <button
                                className="focus-panel__add-set"
                                onClick={() => {
                                  const allKey = blockKey + ':all';
                                  setShowAllSetsFor(showAllSetsFor === allKey ? null : allKey);
                                }}
                              >{showAllSetsFor === blockKey + ':all' ? 'Focus' : 'All sets'}</button>
                              <button
                                className="focus-panel__add-set"
                                onClick={() => addSet(group.id, block.id)}
                              >+ set</button>
                              <button
                                className="focus-panel__skip"
                                onClick={() => {
                                  updateSet(group.id, block.id, si, { completed: true });
                                  if (si === block.sets.length - 1) setExpandedBlock(null);
                                }}
                              >Skip</button>
                            </div>
                          </div>

                          {showAllSetsFor === blockKey + ':all' ? (
                            /* All-sets edit view */
                            <div className="all-sets-list">
                              {block.sets.map((setItem, sii) => (
                                <div key={sii} className={`all-set-row${setItem.completed ? ' all-set-row--done' : sii === si ? ' all-set-row--current' : ''}`}>
                                  <span className="all-set-num">{sii + 1}</span>
                                  <input
                                    className="all-set-input"
                                    type="number"
                                    inputMode="decimal"
                                    placeholder="wt"
                                    value={setItem.weight ?? ''}
                                    onChange={e => updateSet(group.id, block.id, sii, { weight: e.target.value ? parseFloat(e.target.value) : null })}
                                  />
                                  <input
                                    className="all-set-input"
                                    type="number"
                                    inputMode="numeric"
                                    placeholder={timeBased ? 'sec' : 'reps'}
                                    value={timeBased ? (setItem.time ?? '') : (setItem.reps ?? '')}
                                    onChange={e => {
                                      const v = e.target.value ? parseInt(e.target.value) : null;
                                      if (timeBased) updateSet(group.id, block.id, sii, { time: v });
                                      else updateSet(group.id, block.id, sii, { reps: v });
                                    }}
                                  />
                                  <button
                                    className={`all-set-toggle${setItem.completed ? ' done' : ''}`}
                                    onClick={() => updateSet(group.id, block.id, sii, { completed: !setItem.completed })}
                                  >
                                    <span className="dot" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <>
                              <div className="focus-inputs">
                                {/* Weight — only for weighted exercises */}
                                {!timeBased && (ex?.defaultUnit === 'kg' || ex?.defaultUnit === 'lb') && (
                                  <div className="focus-field">
                                    <div className="focus-field__label">Weight ({ex.defaultUnit})</div>
                                    <div className="focus-field__row">
                                      <button className="nudge-btn" onClick={() => updateSet(group.id, block.id, si, { weight: Math.max(0, (set.weight ?? 0) - 2.5) })}>−2.5</button>
                                      <input
                                        className="focus-input"
                                        type="number"
                                        inputMode="decimal"
                                        placeholder="—"
                                        value={set.weight ?? ''}
                                        onChange={e => updateSet(group.id, block.id, si, { weight: e.target.value ? parseFloat(e.target.value) : null })}
                                      />
                                      <button className="nudge-btn" onClick={() => updateSet(group.id, block.id, si, { weight: (set.weight ?? 0) + 2.5 })}>+2.5</button>
                                    </div>
                                  </div>
                                )}

                                {/* Reps — for non-time-based */}
                                {!timeBased && (
                                  <div className="focus-field">
                                    <div className="focus-field__label">Reps</div>
                                    <div className="focus-field__row">
                                      <button className="nudge-btn" onClick={() => updateSet(group.id, block.id, si, { reps: Math.max(1, (set.reps ?? 0) - 1) })}>−1</button>
                                      <input
                                        className="focus-input"
                                        type="number"
                                        inputMode="numeric"
                                        placeholder="—"
                                        value={set.reps ?? ''}
                                        onChange={e => updateSet(group.id, block.id, si, { reps: e.target.value ? parseInt(e.target.value) : null })}
                                      />
                                      <button className="nudge-btn" onClick={() => updateSet(group.id, block.id, si, { reps: (set.reps ?? 0) + 1 })}>+1</button>
                                    </div>
                                  </div>
                                )}

                                {/* Time — timer + manual input for time-based */}
                                {timeBased && (() => {
                                  const thisTimerKey = `${group.id}:${block.id}:${si}`;
                                  const isRunning = timerKey === thisTimerKey;
                                  return (
                                    <div className="focus-field">
                                      <div className="focus-field__label">Time</div>

                                      {isRunning ? (
                                        /* ── Live timer ── */
                                        <div className="timer-live">
                                          <span className="timer-live__dot" />
                                          <span className="timer-live__display">{formatTimerDisplay(timerSecs)}</span>
                                          <button
                                            className="timer-live__stop"
                                            onClick={() => {
                                              updateSet(group.id, block.id, si, { time: timerSecs });
                                              setTimerKey(null);
                                              setTimerStartedAt(null);
                                              setTimerSecs(0);
                                            }}
                                          >
                                            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
                                              <rect x="4" y="4" width="16" height="16" rx="2" />
                                            </svg>
                                            Stop
                                          </button>
                                        </div>
                                      ) : (
                                        /* ── Manual input + start button ── */
                                        <>
                                          <div className="focus-field__row">
                                            <button className="nudge-btn" onClick={() => updateSet(group.id, block.id, si, { time: Math.max(1, (set.time ?? 0) - 5) })}>−5</button>
                                            <input
                                              className="focus-input"
                                              type="number"
                                              inputMode="numeric"
                                              placeholder="—"
                                              value={set.time ?? ''}
                                              onChange={e => updateSet(group.id, block.id, si, { time: e.target.value ? parseInt(e.target.value) : null })}
                                            />
                                            <button className="nudge-btn" onClick={() => updateSet(group.id, block.id, si, { time: (set.time ?? 0) + 5 })}>+5</button>
                                          </div>
                                          <button
                                            className="focus-timer-start"
                                            onClick={() => {
                                              setTimerKey(thisTimerKey);
                                              setTimerStartedAt(Date.now());
                                              setTimerSecs(0);
                                            }}
                                          >
                                            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
                                              <polygon points="5,3 19,12 5,21" />
                                            </svg>
                                            Start timer
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>

                              <button
                                className="btn primary btn-full"
                                onClick={() => logSet(group.id, block)}
                              >
                                Log Set {si + 1}
                              </button>
                            </>
                          )}
                        </div>
                      );
                    })()}

                    {/* All done — editable sets list */}
                    {isOpen && allDone && (
                      <div className="focus-panel">
                        <div className="focus-panel__header">
                          <span className="focus-panel__setnum" style={{ color: 'var(--accent)' }}>
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" style={{ marginRight: 5 }}>
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                            All done
                          </span>
                          <button className="focus-panel__add-set" onClick={() => addSet(group.id, block.id)}>+ extra set</button>
                        </div>
                        <div className="all-sets-list">
                          {block.sets.map((setItem, sii) => (
                            <div key={sii} className={`all-set-row${setItem.completed ? ' all-set-row--done' : ''}`}>
                              <span className="all-set-num">{sii + 1}</span>
                              <input
                                className="all-set-input"
                                type="number"
                                inputMode="decimal"
                                placeholder="wt"
                                value={setItem.weight ?? ''}
                                onChange={e => updateSet(group.id, block.id, sii, { weight: e.target.value ? parseFloat(e.target.value) : null })}
                              />
                              <input
                                className="all-set-input"
                                type="number"
                                inputMode="numeric"
                                placeholder={timeBased ? 'sec' : 'reps'}
                                value={timeBased ? (setItem.time ?? '') : (setItem.reps ?? '')}
                                onChange={e => {
                                  const v = e.target.value ? parseInt(e.target.value) : null;
                                  if (timeBased) updateSet(group.id, block.id, sii, { time: v });
                                  else updateSet(group.id, block.id, sii, { reps: v });
                                }}
                              />
                              <button
                                className={`all-set-toggle${setItem.completed ? ' done' : ''}`}
                                onClick={() => updateSet(group.id, block.id, sii, { completed: !setItem.completed })}
                              >
                                <span className="dot" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

            </div>
          );
        })}

        {/* Action buttons — at end of scroll, not sticky */}
        <div className="session-actions">
          <button className="btn primary btn-full" onClick={async () => {
            const finished = await finishSession();
            if (finished && !isEditing) onFinish(finished);
          }}>
            {isEditing ? 'Save changes' : 'Finish session'}
          </button>
          <button className="btn ghost btn-full" onClick={() => setConfirmExit(true)}>
            {isEditing ? 'Cancel' : 'Exit'}
          </button>
        </div>
      </div>

      {/* Mini video player */}
      {miniVideoUrl && (() => {
        const videoId = extractYouTubeId(miniVideoUrl);
        if (!videoId) return null;
        return (
          <div className="mini-player">
            <div className="mini-player__video">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 'none' }}
              />
            </div>
            <button
              className="mini-player__close"
              onClick={() => setMiniVideoUrl(null)}
              aria-label="Close video"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        );
      })()}

      {/* Exit sheet */}
      {confirmExit && (
        <div className="discard-overlay">
          <div className="discard-sheet">
            <button className="sheet-close-btn" onClick={() => setConfirmExit(false)} aria-label="Close">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            </button>
            {isEditing ? (
              <>
                <h3>Cancel editing?</h3>
                <p>Your changes will not be saved. The original session remains.</p>
                <div className="discard-actions">
                  <button className="btn outline btn-full" onClick={() => setConfirmExit(false)}>Keep editing</button>
                  <button
                    className="btn btn-full"
                    style={{ background: '#E53E3E', borderColor: '#E53E3E', color: '#fff' }}
                    onClick={() => discardSession()}
                  >Cancel changes</button>
                </div>
              </>
            ) : (
              <>
                <h3>Exit session?</h3>
                <p>Your progress is saved. Come back anytime to continue.</p>
                <div className="discard-actions">
                  <button className="btn outline btn-full" onClick={() => setConfirmExit(false)}>Keep going</button>
                  <button className="btn primary btn-full" onClick={() => { setConfirmExit(false); pauseSession(); }}>
                    Save &amp; Exit
                  </button>
                  <button
                    className="btn btn-full"
                    style={{ background: '#E53E3E', borderColor: '#E53E3E', color: '#fff' }}
                    onClick={() => discardSession()}
                  >Discard session</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <SessionExercisePicker
        open={pickerGroupId !== null}
        onClose={() => setPickerGroupId(null)}
        onPick={ex => {
          if (pickerGroupId) addExerciseToGroup(pickerGroupId, ex);
          setPickerGroupId(null);
        }}
      />
    </div>
  );
}

const PICKER_CATEGORY_OPTIONS = [
  { value: 'muscle', label: 'Strength' },
  { value: 'warmup', label: 'Warm-up' },
  { value: 'stretching', label: 'Stretching' },
  { value: 'cardio', label: 'Cardio' },
  { value: 'cooldown', label: 'Cool-down' },
  { value: 'yoga', label: 'Yoga' },
  { value: 'meditation', label: 'Meditation' },
  { value: 'breathing', label: 'Breathing' },
];

const PICKER_EQUIPMENT_OPTIONS = [
  { value: 'barbell', label: 'Barbell' },
  { value: 'dumbbell', label: 'Dumbbell' },
  { value: 'bodyweight', label: 'Bodyweight' },
  { value: 'cable', label: 'Cable' },
  { value: 'machine', label: 'Machine' },
  { value: 'kettlebell', label: 'Kettlebell' },
  { value: 'band', label: 'Band' },
];

function SessionExercisePicker({ open, onClose, onPick }: {
  open: boolean;
  onClose: () => void;
  onPick: (ex: Exercise) => void;
}) {
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [equipment, setEquipment] = useState('');

  useEffect(() => {
    if (open) getAllExercises().then(all => setExercises(all.filter(e => !e.archived)));
  }, [open]);

  const filtered = exercises
    .filter(e => !search || e.name.toLowerCase().includes(search.toLowerCase()) || e.muscleGroup.toLowerCase().includes(search.toLowerCase()))
    .filter(e => !category || e.category === category)
    .filter(e => !equipment || e.equipment === equipment)
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <Modal open={open} onClose={onClose} title="Add exercise" size="full">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <SearchBar value={search} onChange={setSearch} placeholder="Search…" />
        <FilterChips options={PICKER_CATEGORY_OPTIONS} value={category} onChange={setCategory} />
        <FilterChips options={PICKER_EQUIPMENT_OPTIONS} value={equipment} onChange={setEquipment} />
        {filtered.length === 0 ? (
          <div className="empty-state" style={{ padding: '32px 0' }}>
            <p>No exercises found. Import the library from the Library tab.</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {filtered.map(ex => {
              const iconColor = CATEGORY_COLOR[ex.category] ?? 'var(--fg-mute)';
              return (
                <button
                  key={ex.id}
                  className="lib-row"
                  onClick={() => onPick(ex)}
                  style={{ width: '100%', background: 'transparent', border: 0, color: 'var(--fg)', textAlign: 'left', cursor: 'pointer' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ width: 28, height: 28, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', borderRadius: 4, flexShrink: 0, color: iconColor }}>
                      <CategoryIcon category={ex.category} size={14} color={iconColor} />
                    </div>
                    <div>
                      <div className="lib-name">{ex.name}</div>
                      <div className="lib-tags">
                        <span className="chip" style={{ color: iconColor, borderColor: `${iconColor}55` }}>{CATEGORY_LABEL[ex.category] ?? ex.category}</span>
                        <span className="chip">{ex.muscleGroup}</span>
                      </div>
                    </div>
                  </div>
                  <span className="lib-arrow">+</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ─── Workout Picker Modal ────────────────────────────────────────────────────

function WorkoutPickerModal({ open, onClose, onPick }: {
  open: boolean;
  onClose: () => void;
  onPick: (workoutId: string) => void;
}) {
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [search, setSearch] = useState('');
  const [createChoiceOpen, setCreateChoiceOpen] = useState(false);
  const [aiImporting, setAiImporting] = useState(false);
  const [editingWorkout, setEditingWorkout] = useState<Workout | null>(null);
  const [editingNew, setEditingNew] = useState(false);

  useEffect(() => {
    if (open) getAllWorkouts().then(all => setWorkouts(all.filter(w => !w.archived)));
  }, [open]);

  const filtered = workouts
    .filter(w => !search || w.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  function createNewWorkout() {
    // Not saved until the first Save (see discardNewWorkout).
    const w = blankWorkout(uid, Date.now());
    setEditingNew(true);
    setEditingWorkout(w);
  }

  async function saveEditingWorkout(w: Workout) {
    const updated = { ...w, updatedAt: Date.now() };
    await putWorkout(updated);
    setWorkouts(prev => prev.some(x => x.id === updated.id) ? prev.map(x => x.id === updated.id ? updated : x) : [...prev, updated]);
    setEditingWorkout(updated);
  }

  // A workout made with "Build manually" left without exercises: thrown away (deleted if it was saved).
  async function discardNewWorkout() {
    if (editingWorkout && workouts.some(x => x.id === editingWorkout.id)) {
      await deleteWorkout(editingWorkout.id);
      setWorkouts(prev => prev.filter(x => x.id !== editingWorkout.id));
    }
    setEditingWorkout(null);
    setEditingNew(false);
  }

  if (editingWorkout) {
    return (
      <WorkoutEditor
        workout={editingWorkout}
        onSave={saveEditingWorkout}
        onBack={() => { setEditingWorkout(null); setEditingNew(false); }}
        onDiscard={() => { setEditingWorkout(null); setEditingNew(false); }}
        isNew={editingNew}
        onDiscardNew={discardNewWorkout}
      />
    );
  }

  return (
    <>
      <Modal
        open={open && !createChoiceOpen && !aiImporting}
        onClose={() => { onClose(); setSearch(''); }}
        title="Start workout"
        size="full"
        headerRight={
          <button className="btn outline btn-sm" onClick={() => setCreateChoiceOpen(true)}>
            + New
          </button>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <SearchBar value={search} onChange={setSearch} placeholder="Search workouts…" />
          {filtered.length === 0 ? (
            <div className="empty-state" style={{ padding: '32px 0' }}>
              <p>{search ? `No workouts match "${search}"` : 'No workout templates yet. Tap "+ New" to create one.'}</p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {filtered.map(w => (
                <button
                  key={w.id}
                  className="exercise-picker-row"
                  onClick={() => { onPick(w.id); setSearch(''); }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14, textAlign: 'left' }}>{w.name}</div>
                    <div style={{ fontFamily: 'var(--body)', fontSize: 10, color: 'var(--fg-mute)', marginTop: 3, textAlign: 'left' }}>
                      {w.groups.length} group{w.groups.length !== 1 ? 's' : ''} · {w.groups.reduce((a, g) => a + g.blocks.length, 0)} exercises
                    </div>
                  </div>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <BottomSheet open={createChoiceOpen} onClose={() => setCreateChoiceOpen(false)} title="New Workout">
            <button
              onClick={() => { setCreateChoiceOpen(false); createNewWorkout(); }}
              className="bottom-sheet-action"
              style={{ borderBottom: '1px solid var(--line-1)' }}
            >
              <span style={{ color: 'var(--fg-mute)' }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <rect x="3" y="4" width="18" height="18" rx="2" />
                  <line x1="12" y1="9" x2="12" y2="17" /><line x1="8" y1="13" x2="16" y2="13" />
                </svg>
              </span>
              Build manually
            </button>
            <button
              onClick={() => { setCreateChoiceOpen(false); setAiImporting(true); }}
              className="bottom-sheet-action"
            >
              <span style={{ color: 'var(--fg-mute)' }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M12 2a4 4 0 0 1 4 4v1h1a3 3 0 0 1 0 6h-1v1a4 4 0 0 1-8 0v-1H7a3 3 0 0 1 0-6h1V6a4 4 0 0 1 4-4z"/>
                  <line x1="9" y1="12" x2="15" y2="12"/><line x1="12" y1="9" x2="12" y2="15"/>
                </svg>
              </span>
              Import with AI
            </button>
            <div style={{ height: 8 }} />
      </BottomSheet>

      {aiImporting && (
        <AIImportSheet
          onDone={() => {
            setAiImporting(false);
            getAllWorkouts().then(all => setWorkouts(all.filter(w => !w.archived)));
          }}
          onCancel={() => setAiImporting(false)}
        />
      )}
    </>
  );
}

// ─── Session Summary Screen (shown after finishing) ─────────────────────────

function computeSessionMuscles(session: Session, exercises: Map<string, Exercise>): MuscleStats[] {
  const scores = new Map<MuscleRegion, number>();
  for (const r of MUSCLE_REGIONS) scores.set(r, 0);

  for (const group of session.groups) {
    for (const block of group.blocks) {
      if (block.skipped) continue;
      const ex = exercises.get(block.exerciseId);
      if (!ex) continue;
      const completedSets = block.sets.filter(s => s.completed).length;
      if (completedSets === 0) continue;

      const primaryRegions = MUSCLE_GROUP_MAP[ex.muscleGroup] ?? [];
      const pw = primaryRegions.length > 0 ? completedSets / primaryRegions.length : 0;
      for (const r of primaryRegions) scores.set(r, (scores.get(r) ?? 0) + pw);

      for (const sec of ex.secondaryMuscles) {
        const secRegions = MUSCLE_GROUP_MAP[sec] ?? [];
        const sw = secRegions.length > 0 ? (completedSets * 0.5) / secRegions.length : 0;
        for (const r of secRegions) scores.set(r, (scores.get(r) ?? 0) + sw);
      }
    }
  }

  return MUSCLE_REGIONS.map(r => ({
    region: r,
    label: r,
    score: Math.round((scores.get(r) ?? 0) * 10) / 10,
    totalSets: Math.round((scores.get(r) ?? 0) * 10) / 10,
    lastTrained: null,
  })).filter(m => m.score > 0).sort((a, b) => b.score - a.score);
}

const REGION_DISPLAY: Record<string, string> = {
  'chest': 'Chest', 'upper-back': 'Upper back', 'lower-back': 'Lower back',
  'shoulders': 'Shoulders', 'biceps': 'Biceps', 'triceps': 'Triceps',
  'forearms': 'Forearms', 'core': 'Core', 'glutes': 'Glutes',
  'quads': 'Quads', 'hamstrings': 'Hamstrings', 'calves': 'Calves',
  'neck': 'Neck', 'hip-flexors': 'Hip flexors',
};

function SessionSummaryScreen({ session, onDismiss }: { session: Session; onDismiss: () => void }) {
  const [exerciseMap, setExerciseMap] = useState<Map<string, Exercise>>(new Map());

  useEffect(() => {
    getAllExercises().then(all => setExerciseMap(new Map(all.map(e => [e.id, e]))));
  }, []);

  const muscles = computeSessionMuscles(session, exerciseMap);
  const heatmapScores = normaliseScores(
    MUSCLE_REGIONS.map(r => {
      const found = muscles.find(m => m.region === r);
      return found ?? { region: r, label: r, score: 0, totalSets: 0, lastTrained: null };
    })
  );
  const topMuscles = muscles.slice(0, 5);

  const totalSets = session.groups.reduce((a, g) => a + g.blocks.reduce((b, bl) => b + bl.sets.filter(s => s.completed).length, 0), 0);
  const totalExercises = new Set(session.groups.flatMap(g => g.blocks.filter(b => !b.skipped && b.sets.some(s => s.completed)).map(b => b.exerciseId))).size;

  return (
    <div className="summary-screen">
      <div className="summary-screen__content">
        <div className="summary-header">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <h2 className="summary-title">{session.workoutName}</h2>
          <span className="summary-subtitle">Workout complete</span>
        </div>

        <div className="summary-stats">
          {effectiveSessionDuration(session) != null && (
            <div className="summary-stat">
              <span className="summary-stat__val">{formatDuration(effectiveSessionDuration(session)!)}</span>
              <span className="summary-stat__label">Duration</span>
            </div>
          )}
          {session.estimatedKcal != null && (
            <div className="summary-stat">
              <span className="summary-stat__val">~{session.estimatedKcal}</span>
              <span className="summary-stat__label">kcal burned</span>
            </div>
          )}
          <div className="summary-stat">
            <span className="summary-stat__val">{totalExercises}</span>
            <span className="summary-stat__label">Exercises</span>
          </div>
          <div className="summary-stat">
            <span className="summary-stat__val">{totalSets}</span>
            <span className="summary-stat__label">Sets</span>
          </div>
        </div>

        {muscles.length > 0 && (
          <div className="summary-body-section">
            <span className="summary-section-label">Muscles targeted</span>
            <BodySvg scores={heatmapScores} onTapMuscle={() => {}} />
            <div className="summary-muscle-chips">
              {topMuscles.map(m => (
                <span key={m.region} className="summary-muscle-chip">
                  {REGION_DISPLAY[m.region] ?? m.region}
                </span>
              ))}
            </div>
          </div>
        )}

        <button className="btn primary btn-full summary-done-btn" onClick={onDismiss}>Done</button>
      </div>
    </div>
  );
}

// ─── Session Detail Page (read-only, full screen) ────────────────────────────

function SessionDetailPage({ session, comments, onBack, onEdit, onDelete, onUpdate }: {
  session: Session;
  comments: SessionComment[];
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onUpdate: (session: Session) => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exerciseMap, setExerciseMap] = useState<Map<string, Exercise>>(new Map());
  const [kcalModalOpen, setKcalModalOpen] = useState(false);
  const [kcalInput, setKcalInput] = useState('');
  const [regenerating, setRegenerating] = useState(false);

  useEffect(() => {
    getAllExercises().then(all => setExerciseMap(new Map(all.map(e => [e.id, e]))));
  }, []);

  const muscles = computeSessionMuscles(session, exerciseMap);
  const heatmapScores = normaliseScores(
    MUSCLE_REGIONS.map(r => {
      const found = muscles.find(m => m.region === r);
      return found ?? { region: r, label: r, score: 0, totalSets: 0, lastTrained: null };
    })
  );
  const topMuscles = muscles.slice(0, 5);
  const totalSets = session.groups.reduce((a, g) => a + g.blocks.reduce((b, bl) => b + bl.sets.filter(s => s.completed).length, 0), 0);
  const totalExercises = new Set(session.groups.flatMap(g => g.blocks.filter(b => !b.skipped && b.sets.some(s => s.completed)).map(b => b.exerciseId))).size;

  async function saveKcal() {
    const val = Math.round(Number(kcalInput));
    if (isNaN(val) || val < 0) { setKcalModalOpen(false); return; }
    const updated: Session = { ...session, estimatedKcal: val || null, updatedAt: Date.now() };
    await putSession(updated);
    onUpdate(updated);
    setKcalModalOpen(false);
  }

  async function regenerateKcal() {
    setRegenerating(true);
    const kcal = await estimateWithBodyweight(session);
    const updated: Session = { ...session, estimatedKcal: kcal, updatedAt: Date.now() };
    await putSession(updated);
    onUpdate(updated);
    setKcalInput(String(kcal ?? ''));
    setRegenerating(false);
  }

  return (
    <div className="workout-editor">
      <Topbar
        title={session.workoutName}
        onBack={onBack}
        right={
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn outline btn-sm" onClick={onEdit}>Edit</button>
            <button className="btn outline btn-sm" style={{ color: '#E53E3E', borderColor: '#E53E3E' }} onClick={() => setConfirmDelete(true)}>Delete</button>
          </div>
        }
      />

      {confirmDelete && (
        <div className="sess-delete-confirm">
          <span>Delete this session? This can't be undone.</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-sm" style={{ background: '#E53E3E', borderColor: '#E53E3E', color: '#fff' }} onClick={onDelete}>Delete</button>
            <button className="btn outline btn-sm" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </div>
        </div>
      )}

      <div className="workout-editor__body">
        {/* Stats grid */}
        <div className="summary-stats sess-detail-stats">
          {effectiveSessionDuration(session) != null && (
            <div className="summary-stat">
              <span className="summary-stat__val">{formatDuration(effectiveSessionDuration(session)!)}</span>
              <span className="summary-stat__label">Duration</span>
            </div>
          )}
          <div className="summary-stat" style={{ cursor: 'pointer' }} onClick={() => { setKcalInput(String(session.estimatedKcal ?? '')); setKcalModalOpen(true); }}>
            <span className="summary-stat__val" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {session.estimatedKcal != null ? `~${session.estimatedKcal}` : '—'}
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
              </svg>
            </span>
            <span className="summary-stat__label">kcal burned</span>
          </div>
          <div className="summary-stat">
            <span className="summary-stat__val">{totalExercises}</span>
            <span className="summary-stat__label">Exercises</span>
          </div>
          <div className="summary-stat">
            <span className="summary-stat__val">{totalSets}</span>
            <span className="summary-stat__label">Sets</span>
          </div>
        </div>

        {/* Muscle heatmap */}
        {muscles.length > 0 && (
          <div className="summary-body-section">
            <span className="summary-section-label">Muscles targeted</span>
            <BodySvg scores={heatmapScores} onTapMuscle={() => {}} />
            <div className="summary-muscle-chips">
              {topMuscles.map(m => (
                <span key={m.region} className="summary-muscle-chip">
                  {REGION_DISPLAY[m.region] ?? m.region}
                </span>
              ))}
            </div>
          </div>
        )}

        {session.notes?.trim() && (
          <div className="sess-detail-meta">
            <span className="sess-detail-notes">{session.notes}</span>
          </div>
        )}

        {comments.length > 0 && (
          <section className="sess-comments" aria-label="Trainer comments">
            <span className="summary-section-label">From your trainer</span>
            {comments.map(c => (
              <div key={c.id} className="sess-comment">
                <span className="sess-comment__meta">
                  {c.authorName} · {new Date(c.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                </span>
                <p className="sess-comment__text">{c.text}</p>
              </div>
            ))}
          </section>
        )}

        {/* Groups / blocks / sets */}
        {session.groups.map(group => {
          const groupClass = GROUP_CLASS[group.groupType] ?? 'g-main';
          const completedSets = group.blocks.reduce((a, b) => a + b.sets.filter(st => st.completed).length, 0);
          const totalGroupSets = group.blocks.reduce((a, b) => a + b.sets.length, 0);

          return (
            <div key={group.id} className={`group ${groupClass} group-editor`}>
              <div className="group-head group-editor__header">
                <span className="gname">{group.name}</span>
                <span className="gmeta" style={{ marginLeft: 'auto' }}>{completedSets}/{totalGroupSets} sets</span>
              </div>

              {group.blocks.map(block => {
                const completedCount = block.skipped ? 0 : block.sets.filter(st => st.completed).length;
                const totalCount = block.sets.length;
                const allDone = completedCount === totalCount;
                const noneDone = completedCount === 0;

                return (
                  <div key={block.id} className="sess-detail-block">
                    <div className="sess-detail-block__header">
                      <span className="sess-detail-name">{block.exerciseName}</span>
                      <span className={`sess-set-fraction${allDone ? ' sess-set-fraction--all' : noneDone ? ' sess-set-fraction--none' : ''}`}>
                        {completedCount}/{totalCount}
                      </span>
                    </div>

                    {!block.skipped && (
                      <div className="sess-detail-sets">
                        {block.sets.map((set, i) => (
                          <div key={i} className={`sess-detail-set${set.completed ? ' sess-detail-set--done' : ' sess-detail-set--skip'}`}>
                            <span className="sess-detail-set__num">{i + 1}</span>
                            {set.completed ? (
                              <span className="sess-detail-set__vals">
                                {set.weight != null && <>{set.weight}kg</>}
                                {set.weight != null && (set.reps != null || set.time != null) && <> × </>}
                                {set.reps != null && <>{set.reps} reps</>}
                                {set.time != null && <>{set.time}s</>}
                                {set.weight == null && set.reps == null && set.time == null && '—'}
                              </span>
                            ) : (
                              <span className="sess-detail-set__vals sess-detail-set__vals--skip">skipped</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {block.skipped && (
                      <div className="sess-detail-skipped">
                        {block.skipReason ? `Skipped — ${block.skipReason}` : 'Skipped'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      <BottomSheet open={kcalModalOpen} onClose={() => setKcalModalOpen(false)} title="Calories burned">
        <div className="bottom-sheet-body">
            <div className="kcal-edit-sheet__manual">
              <input
                type="number"
                className="ed-input"
                value={kcalInput}
                onChange={e => setKcalInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') saveKcal(); }}
                placeholder="Enter kcal"
                autoFocus
                style={{ flex: 1, textAlign: 'center', fontSize: 20, fontWeight: 700 }}
              />
              <button className="btn primary" onClick={saveKcal}>Save</button>
            </div>
            <div className="kcal-edit-sheet__divider">
              <span>or</span>
            </div>
            <button className="btn outline btn-full" onClick={regenerateKcal} disabled={regenerating}>
              {regenerating ? 'Calculating…' : 'Recalculate from workout'}
            </button>
        </div>
      </BottomSheet>
    </div>
  );
}

// ─── Workout Detail Page (read-only, full screen) ────────────────────────────

const WORKOUT_GROUP_CLASS: Record<string, string> = {
  warmup: 'g-warmup', mobility: 'g-mobility', activation: 'g-activation',
  main: 'g-main', accessory: 'g-accessory', cardio: 'g-cardio', cooldown: 'g-cooldown',
};

function WorkoutDetailPage({ workout, subtitle, onBack, onStart }: {
  workout: Workout;
  /** e.g. who planned it. */
  subtitle?: string;
  onBack: () => void;
  onStart?: () => void;
}) {
  const [exerciseMap, setExerciseMap] = useState<Map<string, Exercise>>(new Map());
  const [miniVideoUrl, setMiniVideoUrl] = useState<string | null>(null);

  useEffect(() => {
    getAllExercises().then(all => setExerciseMap(new Map(all.map(e => [e.id, e]))));
  }, []);

  return (
    <div className="workout-editor">
      <Topbar title={workout.name} onBack={onBack} />

      <div className="workout-editor__body">
        {subtitle && (
          <div className="plan-card__by" style={{ padding: '0 20px 12px' }}>{subtitle}</div>
        )}
        {workout.notes && (
          <div style={{ padding: '0 20px 16px', color: 'var(--fg-dim)', fontSize: 14, lineHeight: 1.55 }}>
            {workout.notes}
          </div>
        )}
        {workout.groups.map(group => {
          const groupClass = WORKOUT_GROUP_CLASS[group.groupType] ?? 'g-main';
          return (
            <div key={group.id} className={`group ${groupClass} group-editor`}>
              <div className="group-head group-editor__header">
                <span className="gname">{group.name}</span>
                <span className="gmeta" style={{ marginLeft: 'auto' }}>
                  {group.blocks.length} exercise{group.blocks.length !== 1 ? 's' : ''}
                </span>
              </div>
              {group.blocks.length === 0 && (
                <div style={{ color: 'var(--fg-mute)', fontFamily: 'var(--body)', fontSize: 11, padding: '6px 0 8px' }}>
                  No exercises
                </div>
              )}
              {group.blocks.map(block => {
                const ex = exerciseMap.get(block.exerciseId);
                return (
                  <div key={block.id} className="viewer-block-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="block-row__name">{ex?.name ?? (block as AssignedBlock).exerciseName ?? block.exerciseId}</span>
                        {ex?.videoUrl && (
                          <button
                            className="video-play-btn"
                            onClick={() => setMiniVideoUrl(miniVideoUrl === ex.videoUrl ? null : ex.videoUrl!)}
                            aria-label="Play video"
                          >
                            <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor">
                              <polygon points="5,3 19,12 5,21" />
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="viewer-block-row__targets">
                      {block.targetSets != null && <span className="viewer-target">{block.targetSets} sets</span>}
                      {block.targetReps != null && <span className="viewer-target">{block.targetReps} reps</span>}
                      {block.targetWeight != null && <span className="viewer-target">{block.targetWeight} kg</span>}
                      {block.targetTime != null && <span className="viewer-target">{block.targetTime}s</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {onStart && (
        <div className="workout-editor__footer">
          <button className="btn primary btn-full" onClick={onStart}>
            Start workout
          </button>
        </div>
      )}

      {miniVideoUrl && (() => {
        const videoId = extractYouTubeId(miniVideoUrl);
        if (!videoId) return null;
        return (
          <div className="mini-player">
            <div className="mini-player__video">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 'none' }}
              />
            </div>
            <button className="mini-player__close" onClick={() => setMiniVideoUrl(null)} aria-label="Close video">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        );
      })()}
    </div>
  );
}

// Suppress unused import warning for useRef
const _useRef = useRef;
void _useRef;
