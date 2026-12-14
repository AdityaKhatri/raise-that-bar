import { getAllExercises, putExercise } from '../db/exercises';
import { uid } from './ids';
import type { AssignedWorkout, Exercise, Session, SessionGroup, SessionSet, WorkoutGroup, AssignedBlock } from '../types';

type TemplateGroup = Omit<WorkoutGroup, 'blocks'> & { blocks: AssignedBlock[] };

/**
 * A session's groups from a template: `targetSets` empty sets per block, pre-filled
 * with the targets (CLAUDE.md "sessions"). Names come from the local library,
 * then from the block itself (trainer-planned workouts carry them).
 */
export function templateToSessionGroups(groups: TemplateGroup[], exerciseMap: Map<string, Exercise>): SessionGroup[] {
  return groups.map(g => ({
    id: g.id,
    name: g.name,
    groupType: g.groupType,
    blocks: g.blocks.map(b => {
      const setCount = b.targetSets ?? 3;
      const sets: SessionSet[] = Array.from({ length: setCount }, () => ({
        completed: false,
        weight: b.targetWeight ?? null,
        reps: b.targetReps ? parseInt(b.targetReps) || null : null,
        time: b.targetTime ?? null,
        distance: null,
        rpe: null,
        notes: '',
      }));
      return {
        id: b.id,
        exerciseId: b.exerciseId,
        exerciseName: exerciseMap.get(b.exerciseId)?.name ?? b.exerciseName ?? b.exerciseId,
        skipped: false,
        skipReason: '',
        sets,
      };
    }),
  }));
}

/**
 * A new session from a trainer-planned workout. The trainer's custom exercises
 * the workout uses are added to this user's own exercises first (spec §2), so
 * the session and Progress know how to show them.
 */
export async function sessionFromAssigned(a: AssignedWorkout, date: string): Promise<Session> {
  const exercises = await getAllExercises();
  const known = new Set(exercises.map(e => e.id));
  for (const e of a.exercises ?? []) {
    if (known.has(e.id)) continue;
    const copy: Exercise = { ...e, source: 'custom', archived: false, updatedAt: Date.now() };
    await putExercise(copy);
    exercises.push(copy);
  }
  const now = Date.now();
  return {
    id: uid('sess'),
    date,
    startedAt: now,
    finishedAt: null,
    durationMs: null,
    workoutId: null,
    workoutName: a.workout.name,
    unplanned: false,
    assignedId: a.id,
    groups: templateToSessionGroups(a.workout.groups, new Map(exercises.map(e => [e.id, e]))),
    notes: '',
    updatedAt: now,
  };
}
