import { useEffect, useMemo, useState } from 'react';
import { useActiveSession } from '../../context/ActiveSessionContext';
import { getAllExercises } from '../../db/exercises';
import { Modal } from '../../components/Modal/Modal';
import { SearchBar } from '../../components/SearchBar/SearchBar';
import { Topbar } from '../../components/Topbar/Topbar';
import { MiniPlayer } from '../../components/Workout/MiniPlayer';
import { groupClass } from '../../components/Workout/groupClass';
import { CategoryIcon, CATEGORY_COLOR, CATEGORY_LABEL } from '../../components/CategoryIcon/CategoryIcon';
import { FilterChips } from '../../components/FilterChips/FilterChips';
import { uid } from '../../lib/ids';
import type { Session, SessionBlock, SessionSet, Exercise } from '../../types';
import { useTrainingSummaries } from '../../hooks/useStats';
import { lastPerformance } from '../../stats/derive';
import type { PrevBest } from '../../stats/derive';
import './Session.css';

// The session being logged: groups, blocks and sets, the rest timer, add-on-the-fly.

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

export function ActiveSessionView({ onFinish }: { onFinish: (session: Session) => void }) {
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
          const gClass = groupClass(group.groupType);
          const completedCount = group.blocks.reduce((a, b) => a + b.sets.filter(st => st.completed).length, 0);
          const totalCount = group.blocks.reduce((a, b) => a + b.sets.length, 0);

          return (
            <div key={group.id} className={`group ${gClass}`}>
              <div className="group-head">
                <span className="gname">{group.name}</span>
                <div className="sess-hstack">
                  <span className="gmeta">{completedCount}/{totalCount}</span>
                  <button
                    className="icon-btn group-head__add"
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
                      <div className="browse-row__dots" onClick={() => setExpandedBlock(isOpen ? null : blockKey)}>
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
                            <div className="focus-panel__actions">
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
                          <span className="focus-panel__setnum">
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="focus-panel__done-icon">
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
      {miniVideoUrl && <MiniPlayer url={miniVideoUrl} onClose={() => setMiniVideoUrl(null)} />}

      <Modal open={confirmExit} onClose={() => setConfirmExit(false)} title={isEditing ? 'Cancel editing?' : 'Exit session?'} size="sm">
        <div className="confirm-dialog">
          <p className="confirm-dialog__text">
            {isEditing ? 'Your changes will not be saved. The original session remains.' : 'Your progress is saved. Come back anytime to continue.'}
          </p>
          <div className="confirm-actions">
            <button className="btn outline btn-full" onClick={() => setConfirmExit(false)}>{isEditing ? 'Keep editing' : 'Keep going'}</button>
            {!isEditing && (
              <button className="btn primary btn-full" onClick={() => { setConfirmExit(false); pauseSession(); }}>Save &amp; exit</button>
            )}
            <button className="btn btn-full btn-danger" onClick={() => discardSession()}>{isEditing ? 'Cancel changes' : 'Discard session'}</button>
          </div>
        </div>
      </Modal>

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
      <div className="session-picker">
        <SearchBar value={search} onChange={setSearch} placeholder="Search…" />
        <FilterChips options={PICKER_CATEGORY_OPTIONS} value={category} onChange={setCategory} />
        <FilterChips options={PICKER_EQUIPMENT_OPTIONS} value={equipment} onChange={setEquipment} />
        {filtered.length === 0 ? (
          <div className="empty-state session-picker__empty">
            <p>No exercises found. Import the library from the Library tab.</p>
          </div>
        ) : (
          <div className="session-picker__list">
            {filtered.map(ex => {
              const iconColor = CATEGORY_COLOR[ex.category] ?? 'var(--fg-mute)';
              return (
                <button
                  key={ex.id}
                  className="lib-row session-picker__row"
                  onClick={() => onPick(ex)}
                >
                  <div className="sess-hstack">
                    <div className="session-picker__icon" style={{ color: iconColor }}>
                      <CategoryIcon category={ex.category} size={14} color={iconColor} />
                    </div>
                    <div>
                      <div className="lib-name">{ex.name}</div>
                      <div className="lib-tags">
                        <span className="chip" style={{ color: iconColor, borderColor: `color-mix(in srgb, ${iconColor} 33%, transparent)` }}>{CATEGORY_LABEL[ex.category] ?? ex.category}</span>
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
