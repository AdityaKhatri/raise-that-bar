import type { NutrientSet } from '../lib/nutrients';

// ─── View Routing ────────────────────────────────────────────────────────────
export type ViewId = 'today' | 'plan' | 'nutrition' | 'workouts' | 'library' | 'profile' | 'progress' | 'editor' | 'analyze' | 'clients' | 'admin';

// ─── Exercises ───────────────────────────────────────────────────────────────
export type EquipmentType =
  | 'bodyweight' | 'barbell' | 'dumbbell' | 'cable'
  | 'machine' | 'kettlebell' | 'band' | 'other';

export type CategoryType =
  | 'warmup' | 'stretching' | 'muscle' | 'cardio' | 'cooldown'
  | 'yoga' | 'meditation' | 'breathing';

export type DefaultUnit = 'kg' | 'lb' | 'sec' | 'min' | null;

export interface Exercise {
  id: string;
  name: string;
  muscleGroup: string;
  secondaryMuscles: string[];
  equipment: EquipmentType;
  category: CategoryType;
  videoUrl: string | null;
  defaultUnit: DefaultUnit;
  source: 'library' | 'custom';
  archived: boolean;
  updatedAt: number;
}

// ─── Workout Templates ────────────────────────────────────────────────────────
export type GroupType =
  | 'warmup' | 'mobility' | 'activation' | 'main'
  | 'accessory' | 'cardio' | 'cooldown';

export interface WorkoutBlock {
  id: string;
  exerciseId: string;
  targetSets: number | null;
  targetReps: string | null;
  targetWeight: number | null;
  targetTime: number | null;
  targetDistance: number | null;
  restSec: number | null;
  notes: string;
}

export interface WorkoutGroup {
  id: string;
  name: string;
  groupType: GroupType;
  blocks: WorkoutBlock[];
}

export interface Workout {
  id: string;
  name: string;
  notes: string;
  groups: WorkoutGroup[];
  archived: boolean;
  /** Free-form labels ("push", "week 1"), lower-cased, ≤ 10, each ≤ 40 chars. */
  tags?: string[];
  updatedAt: number;
}

// ─── Trainer-planned workouts (account mode) ──────────────────────────────────
/** A template block copied for a client; carries the name in case the client lacks the exercise. */
export interface AssignedBlock extends WorkoutBlock {
  exerciseName?: string;
}

/** One workout the trainer planned on one day (assignedWorkouts, spec §2). Written only by the trainer. */
export interface AssignedWorkout {
  id: string;                  // 'aw_<random>'
  date: string;                // "YYYY-MM-DD"
  workout: {
    name: string;
    notes: string;
    groups: (Omit<WorkoutGroup, 'blocks'> & { blocks: AssignedBlock[] })[];
  };
  /** Snapshots of the trainer's custom exercises used by the workout. */
  exercises: Exercise[];
  sourceWorkoutId: string | null;
  note: string;
  assignedBy: string;          // coach who planned it
  assignedByName: string;
  /** Coach who saved it last (any coach of the org may edit it; ADR 0005). */
  updatedBy?: string;
  updatedByName?: string;
  updatedAt: number;
}

/** A trainer's comment on one of this user's sessions (sessionComments). Written only by the trainer. */
export interface SessionComment {
  id: string;                  // 'sc_<random>'
  sessionId: string;
  text: string;
  authorId: string;            // trainer uid
  authorName: string;
  createdAt: number;
  updatedAt: number;
}

/** A trainer's comment on one day of this user's eating (nutritionComments). Written only by the trainer. */
export interface NutritionComment {
  id: string;                  // 'nc_<random>'
  date: string;                // "YYYY-MM-DD"
  text: string;
  authorId: string;            // trainer uid
  authorName: string;
  createdAt: number;
  updatedAt: number;
}

// ─── Plan ─────────────────────────────────────────────────────────────────────
export interface PlanDayWorkout {
  workoutId: string;
  note: string;
}

export interface PlanDay {
  date: string;       // "2026-04-30" ISO
  workouts: PlanDayWorkout[];
  notes: string;
  updatedAt: number;
}

// ─── Sessions ─────────────────────────────────────────────────────────────────
export interface SessionSet {
  completed: boolean;
  weight: number | null;
  reps: number | null;
  time: number | null;
  distance: number | null;
  rpe: number | null;
  notes: string;
}

export interface SessionBlock {
  id: string;
  exerciseId: string;
  exerciseName: string;
  skipped: boolean;
  skipReason: string;
  sets: SessionSet[];
}

export interface SessionGroup {
  id: string;
  name: string;
  groupType: string;
  blocks: SessionBlock[];
}

export interface Session {
  id: string;
  date: string;
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
  workoutId: string | null;
  workoutName: string;
  unplanned: boolean;
  groups: SessionGroup[];
  notes: string;
  estimatedKcal?: number | null;
  /** The trainer-planned workout (AssignedWorkout id) this session was started from. */
  assignedId?: string | null;
  updatedAt: number;
}

// ─── Bodyweight ───────────────────────────────────────────────────────────────
export interface Bodyweight {
  date: string;
  weight: number;
  unit: 'kg' | 'lb';
  notes: string;
  updatedAt: number;
}

// ─── User Profile ─────────────────────────────────────────────────────────────
/** Canonical profile record — stored in dedicated 'profile' IDB store */
export interface ProfileRecord {
  id: 'profile';
  name: string;
  dateOfBirth: string | null;   // "YYYY-MM-DD"
  heightCm: number | null;
  sex: 'male' | 'female' | null;
  activityLevel: number | null; // 1.2 | 1.375 | 1.55 | 1.725 | 1.9
  unit: 'kg' | 'lb';
  goalWeight: number | null;
  /** The user's own daily water goal in ml (docs/spec/nutrition.md §6); a coach's on the target wins. */
  waterGoalMl?: number | null;
  /** For protein ideas in notifications (docs/spec/notifications.md §5); unset reads as 'egg'. */
  diet?: Diet | null;
  /** The nutrients the user chose to see (docs/spec/nutrition.md §1); a client's coaches choose theirs. */
  nutrients?: NutrientSet | null;
  updatedAt: number;
}

/** Vegetarian, vegetarian + eggs, non-vegetarian. */
export type Diet = 'veg' | 'egg' | 'nonveg';

// ─── Nutrition ────────────────────────────────────────────────────────────────
export type MealCategory = 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'misc';

/**
 * Where a meal's kcal/macros came from:
 * - pending:      saved with only a description — waiting for AI extraction (kcal is 0 until then)
 * - ai-triggered: numbers filled by AI and left as-is
 * - user-updated: numbers typed or edited by the user
 */
export type EstimateState = 'pending' | 'ai-triggered' | 'user-updated';

export interface NutritionLog {
  id: string;              // 'nl_<timestamp>'
  date: string;            // "YYYY-MM-DD"
  name: string;            // "Dal Bhat" — may be '' while pending (UI falls back to aiDescription)
  category: MealCategory;
  kcal: number;            // 0 while pending
  protein?: number;        // grams
  carbs?: number;          // grams
  fat?: number;            // grams
  fiber?: number;          // grams
  time?: string;           // "HH:MM" — optional meal time
  notes: string;
  aiDescription?: string;  // raw description entered for AI estimation
  estimateState: EstimateState;
  estimateError?: string;  // last AI failure reason for a pending log
  createdAt: string;       // ISO datetime
  updatedAt: number;
}

export interface CalorieGoalLog {
  id: string;                    // 'cg_<timestamp>'
  date: string;                  // "YYYY-MM-DD" — date goal was set
  targetCalories: number;
  calculatedMaintenance: number; // TDEE at time of setting
  weightAtTime: number;          // snapshot from bodyweight log
  note: string;
  /** Daily gram targets set with the calorie target (docs/spec/nutrition.md §2); absent = none. */
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  fiberG?: number;
  /** Daily water goal in ml, set by a coach with the targets (§6); absent = none. */
  waterMl?: number;
  /** Account mode: who set it (sync fills in the user's own uid / 'self'). */
  setBy?: string;
  setByRole?: 'self' | 'trainer';
  /** The coach who set it (trainerSetTargets, ADR 0005). Pulled, never pushed. */
  setByName?: string;
  updatedAt?: number;
}

// ─── Hydration (docs/spec/nutrition.md §6) ───────────────────────────────────
export type BottleKind = 'bottle' | 'tumbler' | 'cup' | 'mug' | 'glass' | 'shaker' | 'flask';
export type BottleColor = 'ocean' | 'sky' | 'mint' | 'lime' | 'sunny' | 'peach' | 'coral' | 'berry' | 'grape' | 'slate';

export interface Bottle {
  id: string;              // 'bt_<timestamp>' or 'bt_default_<ml>'
  name: string;            // optional label; '' shows "<size> <kind>"
  ml: number;              // 50..3000
  kind: BottleKind;
  color: BottleColor;
  order: number;
  archived: boolean;
  updatedAt: number;
}

export interface WaterLog {
  id: string;              // 'wl_<timestamp>'
  date: string;            // "YYYY-MM-DD"
  ml: number;              // 1..3000
  bottleId: string | null; // null = a typed amount
  time: string;            // "HH:MM"
  createdAt: string;       // ISO datetime
  updatedAt: number;
}

// ─── Meta ─────────────────────────────────────────────────────────────────────
export interface MetaRecord {
  key: string;
  value: unknown;
}

export interface Preferences {
  unit: 'kg' | 'lb';
  restTimerSound: boolean;
  theme: 'system' | 'light' | 'dark';
  /** Before 2026-12-22, legacy mode kept the user's choice here; now `ProfileRecord.nutrients`. Read as a fallback. */
  nutrients?: NutrientSet;
}

// ─── CSV / Library ────────────────────────────────────────────────────────────
export interface ExerciseFilters {
  search?: string;
  category?: CategoryType | '';
  muscleGroup?: string;
  equipment?: EquipmentType | '';
  showArchived?: boolean;
}
