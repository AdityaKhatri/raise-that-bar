// Sample data for a test client: six weeks of workouts, plan, bodyweight,
// meals and a calorie target, shaped like what the app syncs (src/sync/stores.ts).
// Shared by seed-dummy-client.ts and seed-emulator.ts.

import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { DocumentData, DocumentReference, Firestore } from 'firebase-admin/firestore';

export type Modules = { workout: boolean; nutrition: boolean };
export type NutrientSet = { protein: boolean; carbs: boolean; fiber: boolean; fat: boolean };
export interface ClientDoc { coll: string; id: string; data: DocumentData }

export interface SampleOptions {
  uid: string;
  name: string;
  modules: Modules;
  sex: 'male' | 'female';
  /** Starting bodyweight in kg. */
  bodyweight: number;
  /** Multiplies every starting load (1 = the defaults below). */
  strength: number;
  /** The client's coach: plans this week's workouts for them (assignedWorkouts) and comments. */
  trainer?: { uid: string; name: string };
  /** Another coach of the org who last edited one of those workouts (any coach may, ADR 0005). */
  coEditor?: { uid: string; name: string };
}

export const SUBCOLLECTIONS = [
  'sessions', 'workouts', 'plan', 'exercises', 'bodyweight', 'bodyProfile', 'foodLogs', 'targets', 'assignedWorkouts', 'sessionComments',
  'nutritionComments', 'bottles', 'waterLogs',
];

/**
 * A client profile in an organization, as acceptInvite writes it
 * (functions/src/invites.ts, ADR 0005): the org's id, and the inviting coach
 * as lead coach. Their access is their own `expiresAt` within the org's.
 */
export function traineeProfile(
  o: { email: string; name: string; modules: Modules; expiresAt: Timestamp | null; nutrients?: NutrientSet },
  orgId: string,
  lead: { uid: string; name: string } | null,
): DocumentData {
  const ts = Timestamp.now();
  return {
    email: o.email,
    displayName: o.name,
    role: 'trainee',
    status: 'active',
    modules: { ...o.modules },
    expiresAt: o.expiresAt,
    source: 'invite',
    createdAt: ts,
    approvedAt: ts,
    ...(lead ? { approvedBy: lead.uid, leadCoachId: lead.uid, leadCoachName: lead.name } : {}),
    orgId,
    targetsSetBy: 'self',
    // Nutrients shown, set by a coach (docs/spec/nutrition.md §1); absent = the org's default.
    ...(o.nutrients ? { nutrients: { ...o.nutrients } } : {}),
  };
}

/** Replaces users/{uid}'s profile and all its data with the given docs. */
export async function writeClient(db: Firestore, userRef: DocumentReference, profile: DocumentData, docs: ClientDoc[]): Promise<void> {
  const existing = await userRef.get();
  if (existing.exists) {
    // Start clean so data from an older run (other dates) does not linger.
    await Promise.all(SUBCOLLECTIONS.map(c => db.recursiveDelete(userRef.collection(c))));
    if (existing.get('createdAt')) profile = { ...profile, createdAt: existing.get('createdAt') };
  }
  await userRef.set(profile);
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db.batch();
    // syncedAt: devices sync changes from it (firestore.rules); without it a doc never reaches the app.
    for (const d of docs.slice(i, i + 400)) {
      batch.set(userRef.collection(d.coll).doc(d.id), { ...d.data, syncedAt: FieldValue.serverTimestamp() });
    }
    await batch.commit();
  }
}

export function countDocs(docs: ClientDoc[]): string {
  const counts: Record<string, number> = {};
  for (const d of docs) counts[d.coll] = (counts[d.coll] ?? 0) + 1;
  return Object.entries(counts).map(([c, k]) => `${k} ${c}`).join(', ');
}

// ─── Generator ───────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;

type Block = { id: string; exerciseId: string; name: string; sets: number; reps: number | null; time: number | null; start: number | null; step: number };
const UPPER: Block[] = [
  { id: 'b1', exerciseId: 'ex_flat_bench_bb_press', name: 'Flat Bench Barbell Press', sets: 4, reps: 8, time: null, start: 40, step: 2.5 },
  { id: 'b2', exerciseId: 'ex_wide_lat_pulldown', name: 'Wide Grip Lat Pull Down', sets: 3, reps: 10, time: null, start: 35, step: 2.5 },
  { id: 'b3', exerciseId: 'ex_seated_db_shoulder_press', name: 'Seated DB Shoulder Press', sets: 3, reps: 10, time: null, start: 10, step: 1 },
  { id: 'b4', exerciseId: 'ex_seated_cable_row', name: 'Seated Cable Row', sets: 3, reps: 12, time: null, start: 35, step: 2.5 },
  { id: 'b5', exerciseId: 'ex_db_bicep_curl', name: 'DB Bicep Curl', sets: 3, reps: 12, time: null, start: 8, step: 1 },
];
const LOWER: Block[] = [
  { id: 'b1', exerciseId: 'ex_high_bar_squat', name: 'High Bar Back Squat', sets: 4, reps: 6, time: null, start: 50, step: 2.5 },
  { id: 'b2', exerciseId: 'ex_romanian_deadlift_bb', name: 'Romanian Deadlift', sets: 3, reps: 8, time: null, start: 45, step: 2.5 },
  { id: 'b3', exerciseId: 'ex_leg_press', name: 'Leg Press', sets: 3, reps: 12, time: null, start: 80, step: 5 },
  { id: 'b4', exerciseId: 'ex_hip_thrust_bb', name: 'Barbell Hip Thrust', sets: 3, reps: 10, time: null, start: 50, step: 5 },
  { id: 'b5', exerciseId: 'ex_plank', name: 'Plank', sets: 3, reps: null, time: 45, start: null, step: 0 },
];
const WARMUP = { id: 'b0', exerciseId: 'ex_joint_rotations', name: 'Joint Rotations' };
const TEMPLATES = [
  { id: 'w_sample_upper', name: 'Upper Body A', blocks: UPPER },
  { id: 'w_sample_lower', name: 'Lower Body A', blocks: LOWER },
];
// [name, kcal, protein, carbs, fat, fiber, what the client typed when the AI estimated it]
const MEALS = [
  { category: 'breakfast', time: '08:00', options: [
    ['Oats with banana and peanut butter', 480, 16, 70, 14, 9, 'bowl of oats with a banana and a spoon of peanut butter'],
    ['Eggs and toast', 420, 24, 35, 20, 5, '2 scrambled eggs, 2 slices brown toast with butter'],
    ['Greek yogurt with granola', 380, 22, 48, 10, 3, 'greek yogurt 200g with granola and honey'],
  ] },
  { category: 'lunch', time: '13:00', options: [
    ['Dal bhat with chicken curry', 720, 38, 95, 22, 12, 'dal bhat with chicken curry and saag, one refill of rice'],
    ['Chicken rice bowl', 650, 42, 80, 16, 4, 'chicken rice bowl from the canteen'],
    ['Veg momo (10)', 560, 18, 82, 18, 6, '10 veg momos with achar'],
  ] },
  { category: 'snack', time: '16:30', options: [
    ['Protein shake', 180, 30, 6, 2, 0, 'one scoop whey in water'],
    ['Apple and almonds', 240, 6, 25, 14, 6, 'an apple and a handful of almonds'],
    ['Roasted chana', 210, 11, 30, 4, 9, 'small bowl of roasted chana'],
  ] },
  { category: 'dinner', time: '20:00', options: [
    ['Grilled fish with vegetables', 520, 40, 30, 24, 7, 'grilled fish fillet with mixed vegetables'],
    ['Chicken thukpa', 560, 34, 60, 16, 5, 'big bowl of chicken thukpa'],
    ['Paneer with roti', 610, 28, 55, 32, 6, 'paneer curry with 2 roti'],
  ] },
] as const;

/** An org's shared workout templates (orgs/{orgId}/workouts, ADR 0005), last saved by `by`. */
export function teamTemplateDocs(by: { uid: string; name: string }, now = Date.now()): ClientDoc[] {
  return trainerTemplateDocs(now).map(d => ({
    coll: 'workouts',
    id: `team_${d.id.replace(/^w_/, '')}`,
    data: {
      ...d.data, id: `team_${d.id.replace(/^w_/, '')}`, name: `${d.data.name} (team)`, tags: ['team', ...d.data.tags],
      exercises: [], updatedBy: by.uid, updatedByName: by.name,
    },
  }));
}

/** A trainer's own workout templates, tagged, to plan from and to try the Workouts tab with. */
export function trainerTemplateDocs(now = Date.now()): ClientDoc[] {
  const tags: Record<string, string[]> = { w_sample_upper: ['upper', 'strength'], w_sample_lower: ['lower', 'strength'] };
  return TEMPLATES.map(t => ({
    coll: 'workouts',
    id: t.id,
    data: {
      id: t.id, name: t.name, notes: '', archived: false, tags: tags[t.id] ?? [], updatedAt: now,
      groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: t.blocks.map(b => ({
        id: b.id, exerciseId: b.exerciseId, targetSets: b.sets, targetReps: b.reps === null ? null : String(b.reps),
        targetWeight: null, targetTime: b.time, targetDistance: null, restSec: 90, notes: '',
      })) }],
    },
  }));
}

export function sampleClientDocs(o: SampleOptions): ClientDoc[] {
  const now = Date.now();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const dayAt = (offset: number, hour = 0, minute = 0): Date => {
    const d = new Date(today);
    d.setDate(d.getDate() + offset);
    d.setHours(hour, minute, 0, 0);
    return d;
  };
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const round = (n: number, step: number) => Math.round(n / step) * step;

  const docs: ClientDoc[] = [];
  const put = (coll: string, id: string, data: DocumentData) => docs.push({ coll, id, data });

  put('bodyProfile', 'profile', {
    id: 'profile', name: o.name, dateOfBirth: '1996-04-12', heightCm: o.sex === 'female' ? 165 : 176, sex: o.sex,
    activityLevel: 1.55, unit: 'kg', goalWeight: Math.round(o.bodyweight - 4),
    ...(o.modules.nutrition ? { waterGoalMl: 2500 } : {}), updatedAt: now - 43 * DAY,
  });

  // Bodyweight every other day, drifting down.
  for (let offset = -42; offset <= 0; offset += 2) {
    const date = iso(dayAt(offset));
    const weight = Math.round((o.bodyweight + offset * 0.04 + Math.sin(offset) * 0.3) * 10) / 10;
    put('bodyweight', date, { date, weight, unit: 'kg', notes: '', updatedAt: dayAt(offset, 7).getTime() });
  }

  // This week's (Sunday first) workouts planned by the trainer: Mon, Tue, Wed, Fri.
  // Sessions on those days start from them; Tuesday is never done (missed once past).
  const planned = new Map<string, string>();
  if (o.modules.workout && o.trainer) {
    const sunday = -today.getDay();
    [1, 2, 3, 5].forEach((wd, k) => {
      const date = iso(dayAt(sunday + wd));
      const t = TEMPLATES[k % 2];
      const id = `aw_sample_${date}`;
      planned.set(date, id);
      // Friday's was last changed by another coach of the org, when there is one.
      const editor = k === 3 && o.coEditor ? o.coEditor : o.trainer!;
      put('assignedWorkouts', id, {
        id, date, sourceWorkoutId: null, exercises: [], note: k === 0 ? 'Keep the last set at RPE 8.' : '',
        assignedBy: o.trainer!.uid, assignedByName: o.trainer!.name,
        updatedBy: editor.uid, updatedByName: editor.name, updatedAt: now - 7 * DAY,
        workout: {
          name: t.name, notes: '',
          groups: [{ id: 'g1', name: 'Main', groupType: 'main', blocks: t.blocks.map(b => ({
            id: b.id, exerciseId: b.exerciseId, exerciseName: b.name, targetSets: b.sets, targetReps: b.reps === null ? null : String(b.reps),
            targetWeight: null, targetTime: b.time, targetDistance: null, restSec: 90, notes: '',
          })) }],
        },
      });
    });
  }

  if (o.modules.workout) {
    // Templates the client made themselves.
    for (const t of TEMPLATES) {
      put('workouts', t.id, {
        id: t.id, name: t.name, notes: '', archived: false, updatedAt: now - 43 * DAY,
        groups: [
          { id: 'g1', name: 'Warm-up', groupType: 'warmup', blocks: [
            { id: WARMUP.id, exerciseId: WARMUP.exerciseId, targetSets: 1, targetReps: null, targetWeight: null, targetTime: 300, targetDistance: null, restSec: null, notes: '' },
          ] },
          { id: 'g2', name: 'Main', groupType: 'main', blocks: t.blocks.map(b => ({
            id: b.id, exerciseId: b.exerciseId, targetSets: b.sets, targetReps: b.reps === null ? null : String(b.reps),
            targetWeight: null, targetTime: b.time, targetDistance: null, restSec: 90, notes: '',
          })) },
        ],
      });
    }

    // Sessions: Mon/Wed/Fri for six weeks, alternating upper and lower, slowly getting stronger.
    let n = 0;
    for (let offset = -42; offset < 0; offset++) {
      if (![1, 3, 5].includes(dayAt(offset).getDay())) continue;
      if (offset === -17) continue; // one missed day
      const t = TEMPLATES[n % 2];
      const week = Math.floor((offset + 42) / 7);
      const start = dayAt(offset, 18, 10);
      const durationMs = (55 + (n % 4) * 5) * 60 * 1000;
      const date = iso(start);
      put('sessions', `s_sample_${date}`, {
        id: `s_sample_${date}`, date, startedAt: start.getTime(), finishedAt: start.getTime() + durationMs, durationMs,
        workoutId: t.id, workoutName: t.name, unplanned: false, notes: n % 5 === 2 ? 'Felt strong today.' : '',
        assignedId: planned.get(date) ?? null,
        updatedAt: start.getTime() + durationMs,
        groups: [
          { id: 'g1', name: 'Warm-up', groupType: 'warmup', blocks: [
            { id: WARMUP.id, exerciseId: WARMUP.exerciseId, exerciseName: WARMUP.name, skipped: false, skipReason: '',
              sets: [{ completed: true, weight: null, reps: null, time: 300, distance: null, rpe: null, notes: '' }] },
          ] },
          { id: 'g2', name: 'Main', groupType: 'main', blocks: t.blocks.map(b => {
            const weight = b.start === null ? null : round(b.start * o.strength + week * b.step * 1.5, b.step);
            return {
              id: b.id, exerciseId: b.exerciseId, exerciseName: b.name, skipped: false, skipReason: '',
              sets: Array.from({ length: b.sets }, (_, i) => ({
                completed: true, weight,
                reps: b.reps === null ? null : Math.max(1, b.reps - (i === b.sets - 1 && n % 3 === 0 ? 1 : 0)),
                time: b.time === null ? null : b.time + week * 5,
                distance: null, rpe: i === b.sets - 1 ? 8 : null, notes: '',
              })),
            };
          }) },
        ],
      });
      n++;
    }

    // The client's own plan for the next week, so the calendar shows both kinds.
    for (let offset = 1; offset <= 7; offset++) {
      if (![1, 3, 5].includes(dayAt(offset).getDay())) continue;
      const date = iso(dayAt(offset));
      put('plan', date, { date, workouts: [{ workoutId: TEMPLATES[n % 2].id, note: '' }], notes: '', updatedAt: now });
      n++;
    }
  }

  if (o.modules.nutrition) {
    const goalAt = dayAt(-42, 9);
    const maintenance = Math.round(o.bodyweight * 32.5 / 50) * 50;
    const kcal = maintenance - 450;
    // Gram targets as suggestMacros (src/lib/calories.ts) gives them, so the plate fills against them.
    const r5 = (g: number) => Math.round(g / 5) * 5;
    const proteinG = r5(o.bodyweight * 1.8), fatG = r5(kcal * 0.25 / 9), fiberG = r5(kcal / 1000 * 14);
    const carbsG = r5((kcal - proteinG * 4 - fatG * 9) / 4);
    put('targets', `cg_${goalAt.getTime()}`, {
      id: `cg_${goalAt.getTime()}`, date: iso(goalAt), targetCalories: kcal, calculatedMaintenance: maintenance,
      proteinG, carbsG, fatG, fiberG,
      weightAtTime: o.bodyweight, note: 'Slow cut', setBy: o.uid, setByRole: 'self', updatedAt: goalAt.getTime(),
    });
    for (let offset = -20; offset <= 0; offset++) {
      const date = iso(dayAt(offset));
      MEALS.forEach((m, i) => {
        if (m.category === 'snack' && offset % 3 === 0) return;
        if (offset === 0 && i >= 2) return; // today is still going
        const [name, kcal, protein, carbs, fat, fiber, typed] = m.options[(offset + 21 + i) % m.options.length];
        const [h, min] = m.time.split(':').map(Number);
        const at = dayAt(offset, h, min);
        const id = `nl_sample_${date}_${i}`;
        if (offset === -1 && m.category === 'snack') {
          // Logged offline: still waiting for an AI estimate.
          put('foodLogs', id, {
            id, date, name: '', category: m.category, kcal: 0, time: m.time, notes: '',
            aiDescription: 'handful of cashews and a masala chai', estimateState: 'pending',
            estimateError: 'AI unavailable — try again or enter manually', createdAt: at.toISOString(), updatedAt: at.getTime(),
          });
          return;
        }
        // Every third meal was estimated by the AI from what the client typed.
        const ai = (offset + i) % 3 === 0;
        put('foodLogs', id, {
          id, date, name, category: m.category, kcal, protein, carbs, fat, fiber, time: m.time,
          notes: m.category === 'lunch' && offset % 4 === 0 ? 'Ate out with friends, portion was big.' : '',
          ...(ai ? { aiDescription: typed } : {}),
          estimateState: ai ? 'ai-triggered' : 'user-updated', createdAt: at.toISOString(), updatedAt: at.getTime(),
        });
      });
    }
    // Hydration (docs/spec/nutrition.md §6): a bottle of their own next to the
    // defaults, and six days of taps (goal 2.5 L: reached on most past days,
    // today still going).
    put('bottles', 'bt_sample_tumbler', {
      id: 'bt_sample_tumbler', name: 'Gym tumbler', ml: 750, kind: 'tumbler', color: 'coral', order: 3,
      archived: false, updatedAt: dayAt(-10, 18).getTime(),
    });
    const WATER_DAYS: [number, [string, string | null, number][]][] = [
      [-5, [['08:30', 'bt_default_500', 500], ['11:00', 'bt_sample_tumbler', 750], ['14:00', 'bt_default_1000', 1000], ['19:30', 'bt_default_300', 300]]],
      [-4, [['09:00', 'bt_default_500', 500], ['13:15', 'bt_default_500', 500], ['17:45', 'bt_sample_tumbler', 750]]],
      [-3, [['08:15', 'bt_default_1000', 1000], ['12:30', 'bt_sample_tumbler', 750], ['16:00', 'bt_default_500', 500], ['21:00', 'bt_default_300', 300]]],
      [-2, [['08:45', 'bt_default_500', 500], ['11:30', 'bt_sample_tumbler', 750], ['15:00', 'bt_default_1000', 1000], ['20:00', null, 250]]],
      [-1, [['07:50', 'bt_sample_tumbler', 750], ['12:00', 'bt_default_1000', 1000], ['18:10', 'bt_sample_tumbler', 750]]],
      [0, [['08:10', 'bt_default_500', 500], ['10:40', 'bt_sample_tumbler', 375]]],
    ];
    for (const [offset, taps] of WATER_DAYS) {
      const date = iso(dayAt(offset));
      taps.forEach(([time, bottleId, ml], k) => {
        const [h, min] = time.split(':').map(Number);
        const at = dayAt(offset, h, min);
        const id = `wl_sample_${date}_${k}`;
        put('waterLogs', id, { id, date, ml, bottleId, time, createdAt: at.toISOString(), updatedAt: at.getTime() });
      });
    }
    if (o.trainer) {
      // The trainer's comment on a day of eating, shown to the client on Today.
      const date = iso(dayAt(-2));
      const at = dayAt(-1, 9, 30).getTime();
      put('nutritionComments', `nc_sample_${date}`, {
        id: `nc_sample_${date}`, date, text: 'Good protein spread today. Try adding some vegetables at dinner.',
        authorId: o.trainer.uid, authorName: o.trainer.name, createdAt: at, updatedAt: at,
      });
    }
  }

  return docs;
}
