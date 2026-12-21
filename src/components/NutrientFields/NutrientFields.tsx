import { MAX_TARGET_G, NUTRIENTS, NUTRIENT_LABEL, shownList } from '../../lib/nutrients';
import type { Grams, NutrientSet } from '../../lib/nutrients';
import './NutrientFields.css';

// Form pieces for nutrients (docs/spec/nutrition.md §4): gram targets and the
// "nutrients shown" checkboxes. Used by Profile, the coach's Manage tab and the
// admin view, each with its own surrounding card.

/** A gram target per nutrient in `shown`; an empty field is no target. */
export function GramTargetFields({ shown, value, onChange, idPrefix, disabled }: {
  shown: NutrientSet;
  value: Grams;
  onChange: (g: Grams) => void;
  idPrefix: string;
  disabled?: boolean;
}) {
  return (
    <div className="nf-grams">
      {shownList(shown).map(n => (
        <div key={n} className="nf-gram">
          <label className="nf-gram__label" htmlFor={`${idPrefix}-${n}`}>{NUTRIENT_LABEL[n]}</label>
          <input
            id={`${idPrefix}-${n}`}
            className="nf-gram__input"
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_TARGET_G}
            step={1}
            placeholder="–"
            disabled={disabled}
            value={value[n] ?? ''}
            onChange={e => onChange({ ...value, [n]: e.target.value === '' ? null : Number(e.target.value) })}
          />
          <span className="nf-gram__unit">g</span>
        </div>
      ))}
    </div>
  );
}

/** Four checkboxes: which nutrients a user sees. */
export function NutrientChecks({ value, onChange, checkClassName = 'nf-check', disabled }: {
  value: NutrientSet;
  onChange: (v: NutrientSet) => void;
  checkClassName?: string;
  disabled?: boolean;
}) {
  return (
    <div className="nf-checks">
      {NUTRIENTS.map(n => (
        <label key={n} className={checkClassName}>
          <input
            type="checkbox"
            disabled={disabled}
            checked={value[n]}
            onChange={e => onChange({ ...value, [n]: e.target.checked })}
          />
          {NUTRIENT_LABEL[n]}
        </label>
      ))}
    </div>
  );
}
