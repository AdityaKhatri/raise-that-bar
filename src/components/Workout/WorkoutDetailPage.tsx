import { useEffect, useState } from 'react';
import { Topbar } from '../Topbar/Topbar';
import { getAllExercises } from '../../db/exercises';
import type { AssignedBlock, Exercise, Workout } from '../../types';
import { groupClass } from './groupClass';
import { MiniPlayer } from './MiniPlayer';
import './Workout.css';

/** A workout, read-only and full screen: its groups, exercises and targets, with an optional Start. */
export function WorkoutDetailPage({ workout, subtitle, onBack, onStart }: {
  workout: Workout;
  /** e.g. who planned it. */
  subtitle?: string;
  onBack: () => void;
  onStart?: () => void;
}) {
  const [exerciseMap, setExerciseMap] = useState<Map<string, Exercise>>(new Map());
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  useEffect(() => {
    getAllExercises().then(all => setExerciseMap(new Map(all.map(e => [e.id, e]))));
  }, []);

  return (
    <div className="workout-editor">
      <Topbar title={workout.name} onBack={onBack} />

      <div className="workout-editor__body">
        {subtitle && <div className="plan-card__by workout-detail__by">{subtitle}</div>}
        {workout.notes && <div className="workout-detail__notes">{workout.notes}</div>}
        {workout.groups.map(group => (
          <div key={group.id} className={`group ${groupClass(group.groupType)} group-editor`}>
            <div className="group-head group-editor__header">
              <span className="gname">{group.name}</span>
              <span className="gmeta workout-detail__count">
                {group.blocks.length} exercise{group.blocks.length !== 1 ? 's' : ''}
              </span>
            </div>
            {group.blocks.length === 0 && <div className="workout-detail__empty">No exercises</div>}
            {group.blocks.map(block => {
              const ex = exerciseMap.get(block.exerciseId);
              const url = ex?.videoUrl ?? null;
              return (
                <div key={block.id} className="viewer-block-row">
                  <div className="workout-detail__exercise">
                    <span className="block-row__name">{ex?.name ?? (block as AssignedBlock).exerciseName ?? block.exerciseId}</span>
                    {url && (
                      <button
                        className="video-play-btn"
                        onClick={() => setVideoUrl(videoUrl === url ? null : url)}
                        aria-label={`Play the video for ${ex?.name ?? 'this exercise'}`}
                      >
                        <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <polygon points="5,3 19,12 5,21" />
                        </svg>
                      </button>
                    )}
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
        ))}
      </div>

      {onStart && (
        <div className="workout-editor__footer">
          <button className="btn primary btn-full" onClick={onStart}>Start workout</button>
        </div>
      )}

      {videoUrl && <MiniPlayer url={videoUrl} onClose={() => setVideoUrl(null)} />}
    </div>
  );
}
