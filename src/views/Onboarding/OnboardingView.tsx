import { useEffect, useMemo, useState } from 'react';
import { LogoFull } from '../../components/Logo/Logo';
import { useSyncContext } from '../../context/SyncContext';
import { getProfile, setProfile } from '../../db/profile';
import { putBodyweight } from '../../db/bodyweight';
import { addCalorieGoal } from '../../db/calorieGoalLog';
import { ACTIVITY_LEVELS, GOAL_PRESETS, calculateBMR, getAge, toKg } from '../../lib/calories';
import { today } from '../../lib/date';
import './Onboarding.css';

interface OnboardingViewProps {
  onDone: () => void;
}

type Step = 'sync' | 'profile';

export function OnboardingView({ onDone }: OnboardingViewProps) {
  const [step, setStep] = useState<Step>('sync');

  return (
    <div className="onboarding-root">
      {step === 'sync' && <SyncStep onStartFresh={() => setStep('profile')} onDone={onDone} />}
      {step === 'profile' && <SetupWizard onDone={onDone} />}
    </div>
  );
}

// ─── Platform detection ───────────────────────────────────────────────────────

type Platform = 'ios' | 'android' | 'other';

function getPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    !!(window.navigator as { standalone?: boolean }).standalone
  );
}

// ─── Install banner ───────────────────────────────────────────────────────────

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function InstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(() => isStandalone());
  const platform = useMemo(() => getPlatform(), []);

  useEffect(() => {

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);

    const installedHandler = () => setInstalled(true);
    window.addEventListener('appinstalled', installedHandler);

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', installedHandler);
    };
  }, []);

  // Already running as PWA or just installed
  if (installed) return null;

  async function handleInstall() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') setInstalled(true);
    setDeferredPrompt(null);
  }

  if (platform === 'ios') {
    return (
      <div className="ob-install">
        <div className="ob-install__label">Install Raise That Bar</div>
        <ol className="ob-install__steps">
          <li>
            <span className="ob-install__step-icon">
              {/* iOS share icon */}
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M8 12H3v9h18v-9h-5" />
                <polyline points="12 3 12 15" />
                <polyline points="8 7 12 3 16 7" />
              </svg>
            </span>
            Tap the <strong>Share</strong> button in Safari
          </li>
          <li>
            <span className="ob-install__step-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <line x1="12" y1="8" x2="12" y2="16" />
                <line x1="8" y1="12" x2="16" y2="12" />
              </svg>
            </span>
            Tap <strong>Add to Home Screen</strong>
          </li>
          <li>
            <span className="ob-install__step-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </span>
            Tap <strong>Add</strong> to confirm
          </li>
        </ol>
      </div>
    );
  }

  if (platform === 'android' && deferredPrompt) {
    return (
      <div className="ob-install">
        <div className="ob-install__label">Install Raise That Bar</div>
        <button className="btn outline btn-full" onClick={handleInstall}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 2a4 4 0 0 0-4 4v6H5l7 7 7-7h-3V6a4 4 0 0 0-4-4z" />
          </svg>
          Add to Home Screen
        </button>
      </div>
    );
  }

  if (platform === 'android') {
    return (
      <div className="ob-install">
        <div className="ob-install__label">Install Raise That Bar</div>
        <p className="ob-install__note">
          Tap the browser menu <strong>⋮</strong> and select <strong>Add to Home Screen</strong>
        </p>
      </div>
    );
  }

  return null;
}

// ─── Step 1: Sync choice ──────────────────────────────────────────────────────

function SyncStep({ onStartFresh, onDone }: { onStartFresh: () => void; onDone: () => void }) {
  const { restoreFromDrive, syncing, error, clearError } = useSyncContext();
  const [restoring, setRestoring] = useState(false);
  const driveConfigured = !!(import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined);

  async function handleRestore() {
    clearError();
    setRestoring(true);
    try {
      await restoreFromDrive();
      onDone();
    } catch {
      // error is shown via context state
    } finally {
      setRestoring(false);
    }
  }

  const isLoading = restoring || syncing;

  return (
    <div className="onboarding-step">
      <div className="onboarding-hero">
        <LogoFull markSize={60} />
        <p className="onboarding-tagline">Strength training tracker</p>
      </div>

      <div className="onboarding-cards">
        {driveConfigured && (
          <button
            className="onboarding-card"
            onClick={handleRestore}
            disabled={isLoading}
            aria-label="Restore backup from Google Drive"
          >
            <div className="onboarding-card-icon">
              <DriveIcon />
            </div>
            <div className="onboarding-card-text">
              <span className="onboarding-card-title">Restore Backup</span>
              <span className="onboarding-card-subtitle">
                Continue from where you left off on any device
              </span>
            </div>
            {isLoading && restoring && (
              <span className="onboarding-spinner" aria-label="Loading" />
            )}
          </button>
        )}

        <button
          className="onboarding-card onboarding-card--fresh"
          onClick={onStartFresh}
          disabled={isLoading}
          aria-label="Start a new logbook"
        >
          <div className="onboarding-card-icon">
            <PlusIcon />
          </div>
          <div className="onboarding-card-text">
            <span className="onboarding-card-title">Start Fresh</span>
            <span className="onboarding-card-subtitle">
              Set up a new logbook on this device
            </span>
          </div>
        </button>
      </div>

      {!driveConfigured && (
        <p className="onboarding-note">
          Drive sync is not configured — start fresh to continue.
        </p>
      )}

      {error && (
        <div className="onboarding-error">
          <span>{error}</span>
          <button className="btn ghost btn-sm" onClick={clearError}>Dismiss</button>
        </div>
      )}

      <InstallBanner />
    </div>
  );
}

// ─── Setup wizard (after "Start Fresh") ───────────────────────────────────────

const WIZARD_STEPS = ['Basics', 'About you', 'Calories'] as const;

interface WizardDraft {
  name: string;
  unit: 'kg' | 'lb';
  dateOfBirth: string;
  sex: 'male' | 'female' | null;
  heightCm: string;
  heightFt: string;
  heightIn: string;
  weight: string;
  activityLevel: number | null;
}

const EMPTY_DRAFT: WizardDraft = {
  name: '', unit: 'kg', dateOfBirth: '', sex: null,
  heightCm: '', heightFt: '', heightIn: '', weight: '', activityLevel: null,
};

function draftHeightCm(d: WizardDraft): number | null {
  if (d.unit === 'lb') {
    const ft = parseFloat(d.heightFt) || 0;
    const inch = parseFloat(d.heightIn) || 0;
    const cm = Math.round((ft * 12 + inch) * 2.54);
    return cm > 0 ? cm : null;
  }
  const cm = parseFloat(d.heightCm);
  return cm > 0 ? cm : null;
}

function draftWeight(d: WizardDraft): number | null {
  const w = parseFloat(d.weight);
  return w > 0 ? w : null;
}

function SetupWizard({ onDone }: { onDone: () => void }) {
  const [stepIdx, setStepIdx] = useState(0);
  const [draft, setDraft] = useState<WizardDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);

  const patch = (p: Partial<WizardDraft>) => setDraft(d => ({ ...d, ...p }));

  // Persist everything collected so far (profile + today's bodyweight).
  async function persist(d: WizardDraft) {
    const existing = await getProfile();
    await setProfile({
      ...existing,
      name: d.name.trim(),
      unit: d.unit,
      dateOfBirth: d.dateOfBirth || null,
      sex: d.sex,
      heightCm: draftHeightCm(d),
      activityLevel: d.activityLevel,
    });
    const w = draftWeight(d);
    if (w) {
      await putBodyweight({ date: today(), weight: w, unit: d.unit, notes: '', updatedAt: Date.now() });
    }
  }

  async function next() {
    setSaving(true);
    try { await persist(draft); } finally { setSaving(false); }
    setStepIdx(i => i + 1);
  }

  async function finish(goalKcal: number | null, maintenance: number | null) {
    setSaving(true);
    try {
      await persist(draft);
      if (goalKcal) {
        await addCalorieGoal({
          date: today(),
          targetCalories: goalKcal,
          calculatedMaintenance: maintenance ?? goalKcal,
          weightAtTime: draftWeight(draft) ?? 0,
          note: '',
        });
      }
    } finally {
      setSaving(false);
      onDone();
    }
  }

  return (
    <div className="onboarding-step onboarding-step--wizard">
      <div className="ob-wizard-head">
        <div className="ob-wizard-head__row">
          {stepIdx > 0 ? (
            <button className="ob-wizard-back" onClick={() => setStepIdx(i => i - 1)} aria-label="Back">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
          ) : <span className="ob-wizard-back ob-wizard-back--placeholder" />}
          <span className="ob-wizard-count">Step {stepIdx + 1} of {WIZARD_STEPS.length}</span>
          <span className="ob-wizard-back ob-wizard-back--placeholder" />
        </div>
        <div className="ob-wizard-progress">
          {WIZARD_STEPS.map((label, i) => (
            <div key={label} className={`ob-wizard-seg${i <= stepIdx ? ' ob-wizard-seg--on' : ''}`}>
              <span className="ob-wizard-seg__bar" />
              <span className="ob-wizard-seg__label">{label}</span>
            </div>
          ))}
        </div>
      </div>

      {stepIdx === 0 && <BasicsStep draft={draft} patch={patch} saving={saving} onNext={next} />}
      {stepIdx === 1 && <DetailsStep draft={draft} patch={patch} saving={saving} onNext={next} />}
      {stepIdx === 2 && <GoalsStep draft={draft} patch={patch} saving={saving} onFinish={finish} />}
    </div>
  );
}

interface StepProps {
  draft: WizardDraft;
  patch: (p: Partial<WizardDraft>) => void;
  saving: boolean;
}

function StepTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="ob-step-title">
      <h1>{title}</h1>
      <p>{subtitle}</p>
    </div>
  );
}

function Segmented<T extends string>({ options, value, onChange, labels }: {
  options: readonly T[];
  value: T | null;
  onChange: (v: T) => void;
  labels?: Partial<Record<T, string>>;
}) {
  return (
    <div className="onboarding-unit-toggle">
      {options.map(o => (
        <button
          key={o}
          type="button"
          className={`onboarding-unit-btn${value === o ? ' active' : ''}`}
          onClick={() => onChange(o)}
        >
          {labels?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}

// ── Step 1: name + units ──

function BasicsStep({ draft, patch, saving, onNext }: StepProps & { onNext: () => void }) {
  return (
    <>
      <StepTitle title="Let's set you up" subtitle="What should we call you, and how do you weigh things?" />
      <div className="onboarding-profile-form">
        <div className="onboarding-form-group">
          <label className="onboarding-label" htmlFor="ob-name">Name</label>
          <input
            id="ob-name"
            className="input"
            type="text"
            placeholder="Your name"
            value={draft.name}
            onChange={e => patch({ name: e.target.value })}
            autoFocus
          />
        </div>

        <div className="onboarding-form-group">
          <label className="onboarding-label">Units</label>
          <Segmented
            options={['kg', 'lb'] as const}
            value={draft.unit}
            onChange={unit => patch({ unit })}
            labels={{ kg: 'kg · cm', lb: 'lb · ft' }}
          />
        </div>
      </div>

      <div className="ob-wizard-actions">
        <button className="btn primary btn-full" onClick={onNext} disabled={saving}>Continue</button>
      </div>
    </>
  );
}

// ── Step 2: personal details ──

function DetailsStep({ draft, patch, saving, onNext }: StepProps & { onNext: () => void }) {
  const age = getAge(draft.dateOfBirth || null);
  const heightCm = draftHeightCm(draft);

  return (
    <>
      <StepTitle title="About you" subtitle="Used to estimate your daily energy needs. Stays on your device." />
      <div className="onboarding-profile-form">
        <div className="onboarding-form-group">
          <label className="onboarding-label">Sex</label>
          <Segmented
            options={['male', 'female'] as const}
            value={draft.sex}
            onChange={sex => patch({ sex })}
            labels={{ male: 'Male', female: 'Female' }}
          />
        </div>

        <div className="onboarding-form-group">
          <label className="onboarding-label" htmlFor="ob-dob">
            Date of birth {age !== null && age >= 0 && <span className="ob-hint">· {age} yrs</span>}
          </label>
          <input
            id="ob-dob"
            className="input"
            type="date"
            max={today()}
            value={draft.dateOfBirth}
            onChange={e => patch({ dateOfBirth: e.target.value })}
          />
        </div>

        <div className="ob-form-row">
          <div className="onboarding-form-group">
            <label className="onboarding-label">
              Height {draft.unit === 'kg' && heightCm && (
                <span className="ob-hint">· {Math.floor(heightCm / 30.48)}′{Math.round((heightCm % 30.48) / 2.54)}″</span>
              )}
            </label>
            {draft.unit === 'lb' ? (
              <div className="ob-input-pair">
                <div className="ob-input-unit">
                  <input className="input" type="number" inputMode="numeric" min="3" max="8" placeholder="5"
                    value={draft.heightFt} onChange={e => patch({ heightFt: e.target.value })} />
                  <span>ft</span>
                </div>
                <div className="ob-input-unit">
                  <input className="input" type="number" inputMode="numeric" min="0" max="11" placeholder="10"
                    value={draft.heightIn} onChange={e => patch({ heightIn: e.target.value })} />
                  <span>in</span>
                </div>
              </div>
            ) : (
              <div className="ob-input-unit">
                <input className="input" type="number" inputMode="decimal" min="100" max="250" placeholder="175"
                  value={draft.heightCm} onChange={e => patch({ heightCm: e.target.value })} />
                <span>cm</span>
              </div>
            )}
          </div>

          <div className="onboarding-form-group">
            <label className="onboarding-label">Current weight</label>
            <div className="ob-input-unit">
              <input className="input" type="number" inputMode="decimal" step="0.1" min="20" max="500"
                placeholder={draft.unit === 'kg' ? '75' : '165'}
                value={draft.weight} onChange={e => patch({ weight: e.target.value })} />
              <span>{draft.unit}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="ob-wizard-actions">
        <button className="btn primary btn-full" onClick={onNext} disabled={saving}>Continue</button>
        <button className="btn ghost btn-full" onClick={onNext} disabled={saving}>Skip for now</button>
      </div>
    </>
  );
}

// ── Step 3: calorie goals ──

function GoalsStep({ draft, patch, saving, onFinish }: StepProps & {
  onFinish: (goalKcal: number | null, maintenance: number | null) => void;
}) {
  const [selected, setSelected] = useState<number | null>(null); // preset delta
  const [custom, setCustom] = useState('');

  const age = getAge(draft.dateOfBirth || null);
  const heightCm = draftHeightCm(draft);
  const weight = draftWeight(draft);
  const hasDetails = !!(weight && heightCm && age !== null && age > 0 && draft.sex);

  const bmr = hasDetails ? Math.round(calculateBMR(toKg(weight!, draft.unit), heightCm!, age!, draft.sex!)) : null;
  const tdee = bmr && draft.activityLevel ? Math.round(bmr * draft.activityLevel) : null;

  const customKcal = custom && !isNaN(Number(custom)) && Number(custom) > 0 ? Math.round(Number(custom)) : null;
  const goalKcal = customKcal ?? (tdee !== null && selected !== null ? tdee + selected : null);

  return (
    <>
      <StepTitle title="Calorie goal" subtitle="Pick a daily target. You can change it anytime in Profile." />

      <div className="onboarding-profile-form">
        {hasDetails ? (
          <div className="onboarding-form-group">
            <label className="onboarding-label">How active are you?</label>
            <div className="ob-activity-list">
              {ACTIVITY_LEVELS.map(lvl => (
                <button
                  key={lvl.value}
                  type="button"
                  className={`ob-activity-row${draft.activityLevel === lvl.value ? ' active' : ''}`}
                  onClick={() => patch({ activityLevel: lvl.value })}
                >
                  <span className="ob-activity-row__label">{lvl.label}</span>
                  <span className="ob-activity-row__sub">{lvl.sublabel}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="ob-callout">
            Add your sex, age, height and weight on the previous step to get a suggested target — or just enter one below.
          </p>
        )}

        {tdee !== null && (
          <>
            <div className="ob-tdee">
              <div className="ob-tdee__stat">
                <span className="ob-tdee__val">{bmr!.toLocaleString()}</span>
                <span className="ob-tdee__lbl">BMR</span>
              </div>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2">
                <polyline points="9 18 15 12 9 6" />
              </svg>
              <div className="ob-tdee__stat">
                <span className="ob-tdee__val ob-tdee__val--main">{tdee.toLocaleString()}</span>
                <span className="ob-tdee__lbl">Maintenance kcal</span>
              </div>
            </div>

            <div className="ob-goal-grid">
              {GOAL_PRESETS.map(opt => (
                <button
                  key={opt.delta}
                  type="button"
                  className={`ob-goal-btn${selected === opt.delta && !customKcal ? ' active' : ''}${opt.delta === 0 ? ' ob-goal-btn--wide' : ''}`}
                  onClick={() => { setSelected(opt.delta); setCustom(''); }}
                >
                  <span className="ob-goal-btn__kcal">{(tdee + opt.delta).toLocaleString()}</span>
                  <span className="ob-goal-btn__sub">{opt.label === 'Maintain' ? 'Maintain' : `${opt.label} · ${opt.sub}`}</span>
                </button>
              ))}
            </div>
          </>
        )}

        <div className="onboarding-form-group">
          <label className="onboarding-label" htmlFor="ob-kcal">{tdee !== null ? 'Or set your own' : 'Daily target'}</label>
          <div className="ob-input-unit">
            <input
              id="ob-kcal"
              className="input"
              type="number"
              inputMode="numeric"
              placeholder="2200"
              value={custom}
              onChange={e => setCustom(e.target.value)}
            />
            <span>kcal</span>
          </div>
        </div>
      </div>

      <div className="ob-wizard-actions">
        <button className="btn primary btn-full" onClick={() => onFinish(goalKcal, tdee)} disabled={saving || !goalKcal}>
          {saving ? 'Saving…' : goalKcal ? `Start with ${goalKcal.toLocaleString()} kcal` : 'Pick a target'}
        </button>
        <button className="btn ghost btn-full" onClick={() => onFinish(null, null)} disabled={saving}>Skip for now</button>
      </div>
    </>
  );
}

// ─── Icons ────────────────────────────────────────────────────────────────────

function DriveIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 87.3 78" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3L27.5 53H0c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
      <path d="M43.65 25L29.9 1.2C28.55.4 27 0 25.45 0c-1.55 0-3.1.4-4.5 1.2l-18.6 32.2h27.5z" fill="#00ac47"/>
      <path d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75L86.1 57.5c.8-1.4 1.2-2.95 1.2-4.5H59.75l5.9 10.15z" fill="#ea4335"/>
      <path d="M43.65 25L57.4 1.2C56 .4 54.45 0 52.9 0H34.4c-1.55 0-3.1.4-4.5 1.2z" fill="#00832d"/>
      <path d="M59.8 53H27.5L13.75 76.8c1.4.8 2.95 1.2 4.5 1.2h50.8c1.55 0 3.1-.4 4.5-1.2z" fill="#2684fc"/>
      <path d="M73.4 26.5l-9.3-16.1c-1.35-2.3-3.15-4.15-5.3-5.2L43.65 25l16.1 28H87.3c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="16" />
      <line x1="8" y1="12" x2="16" y2="12" />
    </svg>
  );
}
