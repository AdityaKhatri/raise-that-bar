import type { Modules, OrgDoc, OrgRole } from '../access/types';
import { NutrientChecks } from '../components/NutrientFields/NutrientFields';
import type { NutrientSet } from '../lib/nutrients';
import { addMonthsInput } from './model';
import type { OrgChoiceForm } from './model';

// Form inputs shared by the user panel, the Organizations tab and invites.

export function UntilField({ value, onChange, current, now, id = 'adm-until', label = 'Last day of access' }: {
  id?: string;
  label?: string;
  value: string;
  onChange: (v: string) => void;
  current: number | null;
  now: number;
}) {
  return (
    <div className="adm-field">
      <label className="adm-label" htmlFor={id}>{label}</label>
      <input id={id} className="adm-input" type="date" value={value} onChange={e => onChange(e.target.value)} />
      <div className="adm-quick">
        {[1, 3, 12].map(m => (
          <button key={m} type="button" className="btn outline btn-sm" onClick={() => onChange(addMonthsInput(current, m, now))}>
            +{m === 12 ? '1 year' : `${m} month${m > 1 ? 's' : ''}`}
          </button>
        ))}
      </div>
      {current !== null && current > now && (
        <span className="adm-hint">Quick buttons extend from the current last day.</span>
      )}
    </div>
  );
}

export function ModulesField({ label, value, onChange, hint }: {
  label: string;
  value: Modules;
  onChange: (m: Modules) => void;
  hint?: string;
}) {
  return (
    <fieldset className="adm-field">
      <legend className="adm-label">{label}</legend>
      <label className="adm-check">
        <input type="checkbox" checked={value.workout} onChange={e => onChange({ ...value, workout: e.target.checked })} />
        Workout
      </label>
      <label className="adm-check">
        <input type="checkbox" checked={value.nutrition} onChange={e => onChange({ ...value, nutrition: e.target.checked })} />
        Nutrition
      </label>
      {hint && <span className="adm-hint">{hint}</span>}
    </fieldset>
  );
}

/** Which nutrients are shown next to calories (docs/spec/nutrition.md §1). */
export function NutrientsField({ label = 'Nutrients shown', value, onChange, hint }: {
  label?: string;
  value: NutrientSet;
  onChange: (v: NutrientSet) => void;
  hint?: string;
}) {
  return (
    <fieldset className="adm-field">
      <legend className="adm-label">{label}</legend>
      <NutrientChecks value={value} onChange={onChange} checkClassName="adm-check" />
      <span className="adm-hint">{hint ?? 'Next to calories. Every nutrient is still estimated and kept.'}</span>
    </fieldset>
  );
}

export function NumberField({ id, label, value, onChange, min, max, hint }: {
  id: string;
  label: string;
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
  hint?: string;
}) {
  return (
    <div className="adm-field">
      <label className="adm-label" htmlFor={id}>{label}</label>
      <input
        id={id}
        className="adm-input adm-input--narrow"
        type="number"
        min={min}
        max={max}
        step={1}
        value={Number.isNaN(value) ? '' : value}
        onChange={e => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
      />
      {hint && <span className="adm-hint">{hint}</span>}
    </div>
  );
}

export interface NewOrgValues {
  name: string;
  until: string;
  planModules: Modules;
  seatLimit: number;
  coachLimit: number;
}

/** Name, end date, plan and seats of a new organization. */
export function NewOrgFields<T extends NewOrgValues>({ value, onChange, now, idPrefix }: {
  value: T;
  onChange: (v: T) => void;
  now: number;
  idPrefix: string;
}) {
  const set = <K extends keyof NewOrgValues>(k: K, v: NewOrgValues[K]) => onChange({ ...value, [k]: v });
  return (
    <>
      <div className="adm-field">
        <label className="adm-label" htmlFor={`${idPrefix}-name`}>Organization name</label>
        <input id={`${idPrefix}-name`} className="adm-input" maxLength={80} value={value.name} onChange={e => set('name', e.target.value)} />
      </div>
      <UntilField id={`${idPrefix}-until`} value={value.until} onChange={v => set('until', v)} current={null} now={now} />
      <ModulesField
        label="Plan modules"
        value={value.planModules}
        onChange={v => set('planModules', v)}
        hint="What the coaches use and give to their clients."
      />
      <NumberField
        id={`${idPrefix}-seats`} label="Client seats" min={0} max={10000}
        value={value.seatLimit} onChange={v => set('seatLimit', v)} hint="Clients the organization can have at once."
      />
      <NumberField
        id={`${idPrefix}-coaches`} label="Coach seats" min={1} max={1000}
        value={value.coachLimit} onChange={v => set('coachLimit', v)} hint="Coaches, managers included."
      />
    </>
  );
}

export function OrgRoleField({ value, onChange, id }: { value: OrgRole; onChange: (r: OrgRole) => void; id: string }) {
  return (
    <div className="adm-field">
      <label className="adm-label" htmlFor={id}>Organization role</label>
      <select id={id} className="adm-input adm-input--narrow" value={value} onChange={e => onChange(e.target.value as OrgRole)}>
        <option value="coach">Coach</option>
        <option value="manager">Manager</option>
      </select>
      <span className="adm-hint">Managers also edit the organization, invite and remove coaches.</span>
    </div>
  );
}

/** Where a new coach goes: an existing organization, or a new organization they manage. */
export function OrgChoiceFields({ value, onChange, orgs, now, idPrefix, newDefaults }: {
  value: OrgChoiceForm;
  onChange: (v: OrgChoiceForm) => void;
  orgs: readonly OrgDoc[];
  now: number;
  idPrefix: string;
  /** The form a switch to "New organization" starts from. */
  newDefaults: OrgChoiceForm;
}) {
  const open = orgs.filter(o => o.status !== 'closed');
  return (
    <>
      <div className="adm-field">
        <span className="adm-label">Organization</span>
        <div className="adm-seg" role="radiogroup" aria-label="Organization">
          <button
            type="button" role="radio" aria-checked={value.mode === 'new'}
            className={`adm-seg__opt ${value.mode === 'new' ? 'is-on' : ''}`}
            onClick={() => value.mode !== 'new' && onChange(newDefaults.mode === 'new' ? newDefaults : value)}
          >New organization</button>
          <button
            type="button" role="radio" aria-checked={value.mode === 'existing'} disabled={open.length === 0}
            className={`adm-seg__opt ${value.mode === 'existing' ? 'is-on' : ''}`}
            onClick={() => value.mode !== 'existing' && onChange({ mode: 'existing', orgId: open[0]?.id ?? '', orgRole: 'coach' })}
          >Existing organization</button>
        </div>
      </div>
      {value.mode === 'new' ? (
        <>
          <NewOrgFields value={value} onChange={onChange} now={now} idPrefix={idPrefix} />
          <span className="adm-hint">They manage the new organization.</span>
        </>
      ) : (
        <>
          <div className="adm-field">
            <label className="adm-label" htmlFor={`${idPrefix}-org`}>Join</label>
            <select
              id={`${idPrefix}-org`}
              className="adm-input"
              value={value.orgId}
              onChange={e => onChange({ ...value, orgId: e.target.value })}
            >
              {open.map(o => <option key={o.id} value={o.id}>{o.name}{o.status === 'disabled' ? ' (disabled)' : ''}</option>)}
            </select>
          </div>
          <OrgRoleField id={`${idPrefix}-role`} value={value.orgRole} onChange={orgRole => onChange({ ...value, orgRole })} />
        </>
      )}
    </>
  );
}
