import { useEffect, useState } from 'react';
import { putSession } from '../../db/sessions';
import { getAllExercises } from '../../db/exercises';
import { Modal } from '../../components/Modal/Modal';
import { Topbar } from '../../components/Topbar/Topbar';
import { CoachComments } from '../../components/Comments/CoachComments';
import { groupClass } from '../../components/Workout/groupClass';
import { formatDuration } from '../../lib/date';
import { estimateWithBodyweight } from '../../lib/calorieEstimator';
import { MUSCLE_REGIONS } from '../Analyze/muscles';
import { normaliseScores } from '../Analyze/analyzeEngine';
import { BodySvg } from '../Analyze/BodySvg';
import type { Session, Exercise, SessionComment } from '../../types';
import { computeSessionMuscles, REGION_DISPLAY } from './sessionMuscles';
import { effectiveSessionDuration } from './sessionTime';
import './Session.css';

/** A logged session, read-only and full screen, with the coach's comments. */
export function SessionDetailPage({ session, comments, onBack, onEdit, onDelete, onUpdate }: {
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
          <div className="sess-detail-actions">
            <button className="btn outline btn-sm" onClick={onEdit}>Edit</button>
            <button className="btn outline btn-sm btn-danger-outline" onClick={() => setConfirmDelete(true)}>Delete</button>
          </div>
        }
      />

      {confirmDelete && (
        <div className="sess-delete-confirm">
          <span>Delete this session? This can't be undone.</span>
          <div className="sess-delete-confirm__actions">
            <button className="btn btn-sm btn-danger" onClick={onDelete}>Delete</button>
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
          <div className="summary-stat summary-stat--tap" onClick={() => { setKcalInput(String(session.estimatedKcal ?? '')); setKcalModalOpen(true); }}>
            <span className="summary-stat__val summary-stat__val--icon">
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

        <CoachComments comments={comments} />

        {/* Groups / blocks / sets */}
        {session.groups.map(group => {
          const gClass = groupClass(group.groupType);
          const completedSets = group.blocks.reduce((a, b) => a + b.sets.filter(st => st.completed).length, 0);
          const totalGroupSets = group.blocks.reduce((a, b) => a + b.sets.length, 0);

          return (
            <div key={group.id} className={`group ${gClass} group-editor`}>
              <div className="group-head group-editor__header">
                <span className="gname">{group.name}</span>
                <span className="gmeta sess-detail-group-meta">{completedSets}/{totalGroupSets} sets</span>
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

      <Modal open={kcalModalOpen} onClose={() => setKcalModalOpen(false)} title="Calories burned" size="sm">
        <div className="kcal-edit-sheet">
            <div className="kcal-edit-sheet__manual">
              <input
                type="number"
                className="ed-input"
                value={kcalInput}
                onChange={e => setKcalInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') saveKcal(); }}
                placeholder="Enter kcal"
                autoFocus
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
      </Modal>
    </div>
  );
}
