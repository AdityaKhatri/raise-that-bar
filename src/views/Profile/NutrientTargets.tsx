import { useState } from 'react';
import { addCalorieGoal } from '../../db/calorieGoalLog';
import { suggestMacros } from '../../lib/calories';
import { NUTRIENTS, gramsOf, shownList, suggestedGrams, targetFields } from '../../lib/nutrients';
import type { Grams, NutrientSet } from '../../lib/nutrients';
import { saveLegacyNutrients } from '../../hooks/useNutrients';
import { GramTargetFields, NutrientChecks } from '../../components/NutrientFields/NutrientFields';
import type { CalorieGoalLog } from '../../types';

// Profile → Calorie goal (docs/spec/nutrition.md §4): gram targets for users
// who set their own, and in legacy mode the nutrients to track.

/** Gram targets under the kcal goal; saved as a new goal with the same kcal. */
export function GramTargetsCard({ goal, shown, weightKg, date, onSaved }: {
  goal: CalorieGoalLog;
  shown: NutrientSet;
  weightKg: number | null;
  date: string;
  onSaved: (goal: CalorieGoalLog) => void;
}) {
  const [grams, setGrams] = useState<Grams>(() => gramsOf(goal));
  const [busy, setBusy] = useState(false);
  const saved = gramsOf(goal);
  const changed = NUTRIENTS.some(n => (grams[n] ?? null) !== saved[n]);

  if (shownList(shown).length === 0) return null;

  async function save() {
    setBusy(true);
    try {
      const next = await addCalorieGoal({
        date,
        targetCalories: goal.targetCalories,
        calculatedMaintenance: goal.calculatedMaintenance,
        weightAtTime: goal.weightAtTime,
        note: '',
        ...targetFields(grams),
      });
      onSaved(next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="profile-card cal-card">
      <div className="cal-card-label cal-card-label--row">
        <span>Daily grams</span>
        <button
          type="button"
          className="btn ghost btn-sm"
          onClick={() => setGrams(g => suggestedGrams(g, shown, suggestMacros(goal.targetCalories, weightKg)))}
        >Suggest</button>
      </div>
      <div className="cal-grams">
        <GramTargetFields idPrefix="pf-g" shown={shown} value={grams} onChange={setGrams} />
        <span className="profile-field-hint">
          Suggest fills protein at 1.8 g per kg, fat at 25% of your kcal, fiber at 14 g per 1,000 kcal and carbs with
          the rest: a starting point to adjust. Leave a field empty for no target.
        </span>
        <button className="btn primary btn-sm cal-grams__save" disabled={!changed || busy} onClick={save}>
          {busy ? 'Saving…' : 'Save grams'}
        </button>
      </div>
    </div>
  );
}

/** Legacy mode: which nutrients to track next to calories. Saved as it changes. */
export function NutrientsToTrack({ value }: { value: NutrientSet }) {
  return (
    <div className="profile-card cal-card">
      <div className="cal-card-label">Nutrients to track</div>
      <div className="cal-grams">
        <NutrientChecks value={value} onChange={v => { void saveLegacyNutrients(v); }} />
        <span className="profile-field-hint">Every nutrient is still estimated and kept: hiding one loses nothing.</span>
      </div>
    </div>
  );
}
