import { useEffect, useState } from 'react';
import { getAllExercises } from '../../db/exercises';
import { formatDuration } from '../../lib/date';
import { MUSCLE_REGIONS } from '../Analyze/muscles';
import { normaliseScores } from '../Analyze/analyzeEngine';
import { BodySvg } from '../Analyze/BodySvg';
import type { Session, Exercise } from '../../types';
import { computeSessionMuscles, REGION_DISPLAY } from './sessionMuscles';
import { effectiveSessionDuration } from './sessionTime';
import './Session.css';

/** Shown after finishing a session: totals and the muscles it worked. */
export function SessionSummaryScreen({ session, onDismiss }: { session: Session; onDismiss: () => void }) {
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
