import type { Exercise, Session } from '../../types';
import { MUSCLE_GROUP_MAP, MUSCLE_REGIONS, type MuscleRegion } from '../Analyze/muscles';
import { type MuscleStats } from '../Analyze/analyzeEngine';

// The muscles a session worked, for the summary and the session page.

/** Display names of the body model's regions. */
export const REGION_DISPLAY: Record<string, string> = {
  'chest': 'Chest', 'upper-back': 'Upper back', 'lower-back': 'Lower back',
  'shoulders': 'Shoulders', 'biceps': 'Biceps', 'triceps': 'Triceps',
  'forearms': 'Forearms', 'core': 'Core', 'glutes': 'Glutes',
  'quads': 'Quads', 'hamstrings': 'Hamstrings', 'calves': 'Calves',
  'neck': 'Neck', 'hip-flexors': 'Hip flexors',
};

export function computeSessionMuscles(session: Session, exercises: Map<string, Exercise>): MuscleStats[] {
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
