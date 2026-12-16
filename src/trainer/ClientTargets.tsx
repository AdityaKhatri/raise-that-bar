import { useState } from 'react';
import { today } from '../lib/date';
import { ACTIVITY_LEVELS, GOAL_PRESETS, maintenanceFor, suggestMacros, toKg } from '../lib/calories';
import {
  DEFAULT_NUTRIENTS, NUTRIENT_LABEL, gramsOf, gramsText, sameNutrients, shownList, suggestedGrams, targetFields, visibleNutrients,
} from '../lib/nutrients';
import type { Grams, NutrientSet } from '../lib/nutrients';
import { GramTargetFields, NutrientChecks } from '../components/NutrientFields/NutrientFields';
import { MAX_GOAL_ML, MIN_GOAL_ML, formatMl, parseMl, suggestWaterMl } from '../lib/hydration';
import { useOrg } from '../access/accountContext';
import type { Bodyweight, CalorieGoalLog, ProfileRecord } from '../types';
import { formatDay, targetOn } from './model';
import { clientName, setClientTarget, updateClient, useClientDoc, useClientTargets, useLatestBodyweight } from './data';
import type { Client } from './data';
import type { Notice } from './ClientsView';

// The client's nutrition targets in the Manage tab (docs/spec/nutrition.md §4):
// their body details and estimate, the kcal and gram targets, and which
// nutrients they see.

const dayText = (date: string) => formatDay(new Date(`${date}T12:00`).getTime());

/** Body and estimate, then the targets: loads the client's details and targets, then the form. */
export function TargetCards({ client, canWrite, onNotice }: {
  client: Client;
  canWrite: boolean;
  onNotice: (n: Notice) => void;
}) {
  // The target in force today and any set to start later: not the whole history.
  const { docs: targets, loaded } = useClientTargets(client.uid, today(), '9999-12-31');
  const body = useClientDoc<ProfileRecord>(client.uid, 'bodyProfile', 'profile');
  const weight = useLatestBodyweight(client.uid);
  const org = useOrg();
  if (!loaded || !body.loaded || weight === null) {
    return <div className="cl-card"><div className="cl-hint">Loading the calorie target…</div></div>;
  }
  return (
    <TargetForm
      client={client}
      shown={visibleNutrients(client, org)}
      targets={targets}
      body={body.doc}
      weight={weight ?? null}
      canWrite={canWrite}
      onNotice={onNotice}
    />
  );
}

function TargetForm({ client, shown, targets, body, weight, canWrite, onNotice }: {
  client: Client;
  /** The nutrients the client sees: their gram fields. */
  shown: NutrientSet;
  targets: CalorieGoalLog[];
  body: ProfileRecord | null;
  weight: Bodyweight | null;
  canWrite: boolean;
  onNotice: (n: Notice) => void;
}) {
  const todayStr = today();
  const current = targetOn(targets, todayStr);
  const upcoming = targets.filter(t => t.date > todayStr).sort((a, b) => a.date.localeCompare(b.date));
  const [from, setFrom] = useState(todayStr);
  const [kcal, setKcal] = useState(current ? String(current.targetCalories) : '');
  // Every nutrient's target carries over, the hidden ones too; only the shown ones are edited.
  const [grams, setGrams] = useState<Grams>(() => gramsOf(current));
  const [water, setWater] = useState(current?.waterMl ? String(current.waterMl) : '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = Number(kcal);
  const valid = Number.isInteger(value) && value >= 800 && value <= 10000 && /^\d{4}-\d{2}-\d{2}$/.test(from);
  const byTrainer = client.targetsSetBy === 'trainer';
  // Water goal (docs/spec/nutrition.md §6): empty = the client's own goal applies.
  const waterMl = parseMl(water, MIN_GOAL_ML, MAX_GOAL_ML);
  const waterValid = water === '' || waterMl !== null;

  const weightKg = weight ? toKg(weight.weight, weight.unit ?? body?.unit ?? 'kg') : null;
  const estimate = maintenanceFor(body, weightKg);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await setClientTarget({
        uid: client.uid, date: from, targetCalories: value,
        ...targetFields(grams),
        ...(waterMl !== null ? { waterMl } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      onNotice({ text: `${clientName(client)}'s target is ${value.toLocaleString()} kcal from ${dayText(from)}.` });
      setNote('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  function suggest() {
    const base = valid ? value : estimate?.maintenance;
    if (!base) return;
    setGrams(g => suggestedGrams(g, shown, suggestMacros(base, weightKg)));
  }

  const currentGrams = current ? gramsText(gramsOf(current), shown) : '';

  return (
    <>
      <BodyCard
        body={body}
        weight={weight}
        estimate={estimate}
        kcal={valid ? value : null}
        canWrite={canWrite}
        onPreset={k => setKcal(String(k))}
      />

      <section className="cl-card">
        <div className="cl-card__title">Targets</div>
        <p className="cl-item__meta">
          {current
            ? `Now ${current.targetCalories.toLocaleString()} kcal a day${currentGrams ? ` (${currentGrams})` : ''}` +
              `${current.waterMl ? `, ${formatMl(current.waterMl)} of water` : ''}, since ${dayText(current.date)}` +
              ` (set by ${current.setByRole === 'trainer' ? (current.setByName || 'a coach') : 'them'}).`
            : 'No target set yet.'}
          {upcoming.map(t => ` From ${dayText(t.date)}: ${t.targetCalories.toLocaleString()} kcal.`).join('')}
        </p>
        <p className="cl-item__meta">
          {byTrainer
            ? 'Your team sets their targets: they see them but cannot change them.'
            : 'Once your team sets a target, only coaches can change it; they keep seeing it in their app.'}
        </p>

        <div className="cl-row-inline">
          <div className="cl-field">
            <label className="cl-label" htmlFor="cl-kcal">kcal a day</label>
            <input
              id="cl-kcal"
              className="input cl-kcal"
              type="number"
              inputMode="numeric"
              min={800}
              max={10000}
              step={10}
              value={kcal}
              disabled={!canWrite}
              onChange={e => setKcal(e.target.value)}
            />
          </div>
          <div className="cl-field">
            <label className="cl-label" htmlFor="cl-from">From</label>
            <input id="cl-from" className="input cl-date" type="date" value={from} disabled={!canWrite} onChange={e => setFrom(e.target.value)} />
          </div>
        </div>

        {shownList(shown).length > 0 && (
          <div className="cl-field">
            <div className="cl-label-row">
              <span className="cl-label">Grams a day</span>
              <button
                type="button"
                className="btn ghost btn-sm"
                disabled={!canWrite || (!valid && !estimate)}
                onClick={suggest}
                title={valid || estimate ? 'Fill from the kcal target and their weight' : 'Enter a kcal target first'}
              >Suggest</button>
            </div>
            <GramTargetFields idPrefix="cl-g" shown={shown} value={grams} onChange={setGrams} disabled={!canWrite} />
            <span className="cl-item__meta">
              Suggested: protein 1.8 g per kg{weightKg ? '' : ' (needs their weight)'}, fat 25% of kcal, fiber 14 g per 1,000 kcal,
              carbs the rest. A starting point to adjust. Leave a field empty for no target.
            </span>
          </div>
        )}

        <div className="cl-field">
          <div className="cl-label-row">
            <label className="cl-label" htmlFor="cl-water">Water a day (ml)</label>
            <button
              type="button"
              className="btn ghost btn-sm"
              disabled={!canWrite}
              onClick={() => setWater(String(suggestWaterMl(weightKg)))}
              title="35 ml per kg of their weight"
            >Suggest</button>
          </div>
          <input
            id="cl-water"
            className="input cl-kcal"
            type="number"
            inputMode="numeric"
            min={MIN_GOAL_ML}
            max={MAX_GOAL_ML}
            step={250}
            placeholder={body?.waterGoalMl ? String(body.waterGoalMl) : 'e.g. 2500'}
            value={water}
            disabled={!canWrite}
            onChange={e => setWater(e.target.value)}
          />
          <span className="cl-item__meta">
            {body?.waterGoalMl ? `Their own goal: ${formatMl(body.waterGoalMl)}. ` : 'They have no water goal of their own. '}
            Suggested: 35 ml per kg{weightKg ? '' : ' (2.5 L without their weight)'}. Leave it empty to keep their own goal.
          </span>
          {!waterValid && <div className="cl-hint cl-hint--error">Between {formatMl(MIN_GOAL_ML)} and {formatMl(MAX_GOAL_ML)}, in ml.</div>}
        </div>

        <div className="cl-field">
          <label className="cl-label" htmlFor="cl-target-note">Note (optional)</label>
          <input
            id="cl-target-note"
            className="input"
            maxLength={300}
            placeholder="Why this target"
            value={note}
            disabled={!canWrite}
            onChange={e => setNote(e.target.value)}
          />
        </div>
        {kcal !== '' && !valid && <div className="cl-hint cl-hint--error">Enter a whole number between 800 and 10,000.</div>}
        {error && <div className="cl-hint cl-hint--error">{error}</div>}
        <button className="btn btn-primary btn-sm" disabled={!canWrite || busy || !valid || !waterValid} onClick={save}>
          {busy ? 'Saving…' : 'Set targets'}
        </button>
      </section>
    </>
  );
}

/** The client's details from their Profile, and the estimate from them (the onboarding wizard's numbers). */
function BodyCard({ body, weight, estimate, kcal, canWrite, onPreset }: {
  body: ProfileRecord | null;
  weight: Bodyweight | null;
  estimate: { bmr: number; maintenance: number; age: number } | null;
  kcal: number | null;
  canWrite: boolean;
  onPreset: (kcal: number) => void;
}) {
  const activity = ACTIVITY_LEVELS.find(l => l.value === body?.activityLevel);
  const missing = [
    !weight && 'weight',
    !body?.heightCm && 'height',
    !body?.dateOfBirth && 'date of birth',
    !body?.sex && 'sex',
    !activity && 'activity level',
  ].filter((x): x is string => !!x);

  return (
    <section className="cl-card">
      <div className="cl-card__title">Body and estimate</div>
      <dl className="cl-body">
        <BodyStat label="Weight" value={weight ? `${weight.weight} ${weight.unit}` : '–'} sub={weight ? dayText(weight.date) : undefined} />
        <BodyStat label="Height" value={body?.heightCm ? `${body.heightCm} cm` : '–'} />
        <BodyStat label="Age" value={estimate ? String(estimate.age) : '–'} />
        <BodyStat label="Sex" value={body?.sex ? (body.sex === 'male' ? 'Male' : 'Female') : '–'} />
        <BodyStat label="Activity" value={activity?.label ?? '–'} sub={activity?.sublabel} />
      </dl>

      {missing.length > 0 && (
        <p className="cl-item__meta">
          No {listText(missing)} yet: ask them to add {missing.length > 1 ? 'these' : 'it'} in Profile.
        </p>
      )}

      {estimate && (
        <>
          <div className="cl-body__estimate">
            <BodyStat label="BMR" value={`${estimate.bmr.toLocaleString()} kcal`} />
            <BodyStat label="Maintenance" value={`${estimate.maintenance.toLocaleString()} kcal`} />
          </div>
          <div className="cl-presets" role="group" aria-label="Fill the kcal target">
            {GOAL_PRESETS.map(p => {
              const k = estimate.maintenance + p.delta;
              return (
                <button
                  key={p.delta}
                  type="button"
                  className={`cl-preset${kcal === k ? ' is-on' : ''}`}
                  disabled={!canWrite}
                  onClick={() => onPreset(k)}
                >
                  <span className="cl-preset__label">{p.label}</span>
                  <span className="cl-preset__sub">{k.toLocaleString()} kcal</span>
                </button>
              );
            })}
          </div>
          <span className="cl-item__meta">Mifflin–St Jeor × activity level. A preset fills the kcal target below.</span>
        </>
      )}
    </section>
  );
}

function BodyStat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="cl-body__stat">
      <dt className="cl-nut__stat-label">{label}</dt>
      <dd className="cl-body__val">{value}</dd>
      {sub && <dd className="cl-body__sub">{sub}</dd>}
    </div>
  );
}

function listText(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`;
}

/** Which nutrients the client sees: their own set, or the team's default. */
export function NutrientsShownCard({ client, canWrite, onNotice }: {
  client: Client;
  canWrite: boolean;
  onNotice: (n: Notice) => void;
}) {
  const org = useOrg();
  const teamDefault = visibleNutrients(null, org);
  const own = client.nutrients ?? null;
  const [useTeam, setUseTeam] = useState(own === null);
  const [value, setValue] = useState<NutrientSet>(own ?? teamDefault);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changed = useTeam ? own !== null : own === null || !sameNutrients(own, value);
  const none = !useTeam && shownList(value).length === 0;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await updateClient({ uid: client.uid, nutrients: useTeam ? null : { ...DEFAULT_NUTRIENTS, ...value } });
      onNotice({ text: `Saved what ${clientName(client)} sees.` });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="cl-card">
      <div className="cl-card__title">Nutrients shown</div>
      <p className="cl-item__meta">
        What they see next to calories. Every nutrient is still estimated and kept, so you see all of them here.
      </p>
      <label className="cl-check">
        <input type="checkbox" checked={useTeam} disabled={!canWrite} onChange={e => { setUseTeam(e.target.checked); if (e.target.checked) setValue(teamDefault); }} />
        Use the team's default ({shownList(teamDefault).map(n => NUTRIENT_LABEL[n].toLowerCase()).join(', ') || 'calories only'})
      </label>
      {!useTeam && (
        <div className="cl-field">
          <NutrientChecks value={value} onChange={setValue} checkClassName="cl-check" disabled={!canWrite} />
        </div>
      )}
      {none && <span className="cl-item__meta">With none ticked, they see calories only.</span>}
      {error && <div className="cl-hint cl-hint--error">{error}</div>}
      <button className="btn btn-primary btn-sm" disabled={!canWrite || busy || !changed} onClick={save}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </section>
  );
}
