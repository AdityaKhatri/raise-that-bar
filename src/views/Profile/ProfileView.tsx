import { useEffect, useState } from 'react';
import { getProfile, setProfile } from '../../db/profile';
import { getAllBodyweight, putBodyweight } from '../../db/bodyweight';
import { addCalorieGoal, getActiveGoalForDate } from '../../db/calorieGoalLog';
import { Topbar } from '../../components/Topbar/Topbar';
import { THEME_PAIRS, applyTheme, getTheme, getThemeMode, setThemeMode, listenForSystemThemeChange } from '../../lib/theme';
import type { ThemeKey, ThemeMode } from '../../lib/theme';
import { today } from '../../lib/date';
import { ACTIVITY_LEVELS, GOAL_PRESETS, calculateBMR, getAge, toKg } from '../../lib/calories';
import { useSyncContext } from '../../context/SyncContext';
import { exportToBackup, mergeFromBackup } from '../../lib/sync';
import { getDb } from '../../db/connection';
import type { ProfileRecord, Bodyweight, CalorieGoalLog } from '../../types';
import type { BackupData } from '../../lib/sync';
import { useAccount, useModules } from '../../access/accountContext';
import type { AccessProfile, OrgDoc } from '../../access/types';
import { accessNotice, formatDay } from '../../access/accessNotice';
import { ContactLine } from '../../access/ContactLine';
import { OrgLogo } from '../../components/OrgLogo/OrgLogo';
import { useDataChanged } from '../../hooks/useDataChanged';
import { ensureAllHistory } from '../../sync/history';
import { useNutrients } from '../../hooks/useNutrients';
import { gramsOf, gramsText, targetFields } from '../../lib/nutrients';
import type { NutrientSet } from '../../lib/nutrients';
import { GramTargetsCard, NutrientsToTrack } from './NutrientTargets';
import { WaterGoalForm } from '../../components/Water/WaterCard';
import { formatMl, waterGoalFor } from '../../lib/hydration';
import './Profile.css';

const TODAY = today();

export function ProfileView() {
  const modules = useModules();
  const account = useAccount();
  const accountProfile = account?.profile ?? null;
  const nutrients = useNutrients();
  // A trainer who sets targets owns them: shown here, changed only by the trainer.
  const targetsByTrainer = accountProfile?.targetsSetBy === 'trainer';
  const [profile, setProfileState] = useState<ProfileRecord>({
    id: 'profile', name: '', dateOfBirth: null, heightCm: null,
    sex: null, activityLevel: null, unit: 'kg', goalWeight: null, updatedAt: 0,
  });
  const [saved, setSaved] = useState(false);
  const [bodyweights, setBodyweights] = useState<Bodyweight[]>([]);
  const [bwInput, setBwInput] = useState('');
  const [bwSaved, setBwSaved] = useState(false);
  const [activeGoal, setActiveGoal] = useState<CalorieGoalLog | null>(null);
  const [customKcal, setCustomKcal] = useState('');
  const [goalToast, setGoalToast] = useState('');

  useEffect(() => {
    Promise.all([
      getProfile(),
      getAllBodyweight(),
      getActiveGoalForDate(TODAY),
    ]).then(([p, bw, goal]) => {
      setProfileState(p);
      setBodyweights(bw);
      setActiveGoal(goal);
      const todayBw = bw.find(b => b.date === TODAY);
      if (todayBw) setBwInput(String(todayBw.weight));
    });
  }, []);
  useDataChanged(['calorieGoalLog'], () => { getActiveGoalForDate(TODAY).then(setActiveGoal); });

  async function saveProfile(updated: ProfileRecord) {
    setProfileState(updated);
    await setProfile(updated);
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  }

  async function logBodyweight() {
    const val = parseFloat(bwInput);
    if (!val) return;
    const entry: Bodyweight = {
      date: TODAY, weight: val, unit: profile.unit, notes: '', updatedAt: Date.now(),
    };
    await putBodyweight(entry);
    setBodyweights(prev => {
      const without = prev.filter(b => b.date !== TODAY);
      return [...without, entry].sort((a, b) => a.date.localeCompare(b.date));
    });
    setBwSaved(true);
    setTimeout(() => setBwSaved(false), 1800);
  }

  async function applyGoal(kcal: number) {
    const latestBw = bodyweights[bodyweights.length - 1];
    if (!latestBw) return;
    const goal = await addCalorieGoal({
      date: TODAY,
      targetCalories: kcal,
      calculatedMaintenance: tdee ?? kcal,
      weightAtTime: latestBw.weight,
      note: '',
      // The gram targets carry over to the new kcal goal (Suggest refits them).
      ...targetFields(gramsOf(activeGoal)),
    });
    setActiveGoal(goal);
    setGoalToast(`Goal set to ${kcal.toLocaleString()} kcal`);
    setTimeout(() => setGoalToast(''), 2500);
  }

  // Derived calculations
  const age = getAge(profile.dateOfBirth);
  const latestBw = bodyweights[bodyweights.length - 1];
  const recentBw = bodyweights.slice(-10);

  // canShowCalorieSection: enough to show the picker and BMR
  const canShowCalorieSection = !!(latestBw && profile.heightCm && age !== null && profile.sex);
  // canCalculate: also needs an activity level to get TDEE
  const canCalculate = canShowCalorieSection && !!profile.activityLevel;

  let bmr: number | null = null;
  let tdee: number | null = null;
  if (canShowCalorieSection) {
    bmr = Math.round(calculateBMR(toKg(latestBw!.weight, latestBw!.unit ?? profile.unit), profile.heightCm!, age!, profile.sex!));
  }
  if (canCalculate) {
    tdee = Math.round(bmr! * profile.activityLevel!);
  }

  return (
    <div className="profile-view">
      <Topbar title="Profile" right={saved ? <span className="profile-saved-badge">Saved</span> : undefined} />

      <div className="profile-scroll">
        {/* One column on phones, two on wide screens (styles/desktop.css). */}
        <div className="profile-cols">

          {/* ── Personal Info ── */}
          <section className="profile-section">
            <div className="profile-section-label">Biometrics</div>

            <div className="profile-card">
              <ProfileField label="Name">
                <input
                  className="profile-input"
                  type="text"
                  placeholder="Your name"
                  value={profile.name}
                  onChange={e => setProfileState(p => ({ ...p, name: e.target.value }))}
                  onBlur={() => saveProfile(profile)}
                />
              </ProfileField>

              <ProfileField label="Date of birth">
                <input
                  className="profile-input"
                  type="date"
                  value={profile.dateOfBirth ?? ''}
                  onChange={e => saveProfile({ ...profile, dateOfBirth: e.target.value || null })}
                />
                {age !== null && <span className="profile-field-hint">{age} years old</span>}
              </ProfileField>

              <ProfileField label="Height">
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    className="profile-input"
                    type="number"
                    placeholder="cm"
                    min="100" max="250"
                    value={profile.heightCm ?? ''}
                    onChange={e => setProfileState(p => ({ ...p, heightCm: e.target.value ? parseFloat(e.target.value) : null }))}
                    onBlur={() => saveProfile(profile)}
                    style={{ width: 80 }}
                  />
                  <span className="profile-field-unit">cm</span>
                  {profile.heightCm && (
                    <span className="profile-field-hint">
                      {Math.floor(profile.heightCm / 30.48)}′{Math.round((profile.heightCm % 30.48) / 2.54)}″
                    </span>
                  )}
                </div>
              </ProfileField>

              <ProfileField label="Sex">
                <div className="profile-unit-toggle">
                  {(['male', 'female'] as const).map(s => (
                    <button
                      key={s}
                      className={`profile-unit-btn${profile.sex === s ? ' active' : ''}`}
                      onClick={() => saveProfile({ ...profile, sex: s })}
                    >
                      {s.charAt(0).toUpperCase() + s.slice(1)}
                    </button>
                  ))}
                </div>
              </ProfileField>

              <ProfileField label="Weight unit" last>
                <div className="profile-unit-toggle">
                  {(['kg', 'lb'] as const).map(u => (
                    <button
                      key={u}
                      className={`profile-unit-btn${profile.unit === u ? ' active' : ''}`}
                      onClick={() => saveProfile({ ...profile, unit: u })}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </ProfileField>
            </div>
          </section>

          {/* ── Bodyweight ── */}
          <section className="profile-section">
            <div className="profile-section-label">Bodyweight</div>

            <div className="profile-card">
              <ProfileField label="Today's weight" last>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    className="profile-input"
                    type="number" step="0.1" min="20" max="500"
                    placeholder="0.0"
                    value={bwInput}
                    onChange={e => setBwInput(e.target.value)}
                    style={{ width: 80 }}
                  />
                  <span className="profile-field-unit">{profile.unit}</span>
                  <button className="btn primary btn-sm" onClick={logBodyweight}>Log</button>
                  {bwSaved && <span className="profile-saved-badge">Saved</span>}
                </div>
              </ProfileField>
            </div>

            {recentBw.length > 0 && (
              <div className="profile-bw-history">
                {recentBw.slice().reverse().map(b => (
                  <div key={b.date} className={`profile-bw-row${b.date === TODAY ? ' today' : ''}`}>
                    <span className="profile-bw-date">{b.date}</span>
                    <span className="profile-bw-value">{b.weight} <span className="profile-field-unit">{b.unit}</span></span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* ── Calorie Goal ── */}
          {modules.nutrition && <section className="profile-section">
            <div className="profile-section-label">Calorie goal</div>

            {targetsByTrainer ? (
              <TrainerGoal goal={activeGoal} shown={nutrients} />
            ) : !canShowCalorieSection ? (
              <div className="profile-card">
                <div className="profile-field last">
                  <span className="profile-field-hint">
                    Complete your biometrics above (height, date of birth, sex) and log today's weight to calculate TDEE.
                  </span>
                </div>
              </div>
            ) : (
              <>
                {/* Activity level picker — always shown once biometrics are filled */}
                <div className="profile-card cal-card">
                  <div className="cal-card-label">Activity level</div>
                  <div className="cal-activity-list">
                    {ACTIVITY_LEVELS.map(lvl => (
                      <button
                        key={lvl.value}
                        className={`cal-activity-row${profile.activityLevel === lvl.value ? ' active' : ''}`}
                        onClick={() => saveProfile({ ...profile, activityLevel: lvl.value })}
                      >
                        <span className="cal-activity-label">{lvl.label}</span>
                        <span className="cal-activity-sub">{lvl.sublabel}</span>
                        {profile.activityLevel === lvl.value && (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5" style={{ marginLeft: 'auto', flexShrink: 0 }}>
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                {/* TDEE + goal — shown once activity level is also set */}
                {canCalculate && (
                  <div className="profile-card cal-card">
                    {/* BMR → Maintenance row */}
                    <div className="cal-tdee-row">
                      <div className="cal-tdee-stat">
                        <span className="cal-tdee-val">{bmr?.toLocaleString()}</span>
                        <span className="cal-tdee-lbl">BMR</span>
                      </div>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2">
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                      <div className="cal-tdee-stat">
                        <span className="cal-tdee-val cal-tdee-val--main">{tdee?.toLocaleString()}</span>
                        <span className="cal-tdee-lbl">Maintenance</span>
                      </div>
                    </div>

                    {/* Quick-set buttons */}
                    <div className="cal-quickset">
                      {GOAL_PRESETS.map(opt => {
                        const kcal = tdee! + opt.delta;
                        const isActive = activeGoal?.targetCalories === kcal;
                        return (
                          <button
                            key={opt.delta}
                            className={`cal-qs-btn${isActive ? ' active' : ''}`}
                            onClick={() => applyGoal(kcal)}
                          >
                            <span className="cal-qs-delta">{opt.label}</span>
                            <span className="cal-qs-sub">{opt.delta === 0 ? `${tdee?.toLocaleString()} kcal` : opt.sub}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Custom kcal input */}
                    <div className="cal-custom">
                      <input
                        className="profile-input"
                        type="number"
                        inputMode="numeric"
                        placeholder="Custom kcal…"
                        value={customKcal}
                        onChange={e => setCustomKcal(e.target.value)}
                      />
                      <button
                        className="btn primary btn-sm"
                        disabled={!customKcal || isNaN(Number(customKcal))}
                        onClick={() => { applyGoal(Math.round(Number(customKcal))); setCustomKcal(''); }}
                      >
                        Set goal
                      </button>
                    </div>

                    {/* Active goal */}
                    {activeGoal && (
                      <div className="cal-active-goal">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        <span>Goal: <strong>{activeGoal.targetCalories.toLocaleString()} kcal/day</strong></span>
                        <span className="profile-field-hint" style={{ marginLeft: 'auto' }}>set {activeGoal.date}</span>
                      </div>
                    )}
                  </div>
                )}

                {canCalculate && activeGoal && (
                  <GramTargetsCard
                    key={activeGoal.id}
                    goal={activeGoal}
                    shown={nutrients}
                    weightKg={toKg(latestBw!.weight, latestBw!.unit ?? profile.unit)}
                    date={TODAY}
                    onSaved={g => {
                      setActiveGoal(g);
                      setGoalToast('Saved your gram targets');
                      setTimeout(() => setGoalToast(''), 2500);
                    }}
                  />
                )}

                {/* Toast */}
                {goalToast && (
                  <div className="cal-toast">{goalToast}</div>
                )}
              </>
            )}
            {/* Legacy mode has no admin or coach: the user picks what to track. */}
            {!account && <NutrientsToTrack value={nutrients} />}
          </section>}

          {/* ── Water goal (docs/spec/nutrition.md §6) ── */}
          {modules.nutrition && <section className="profile-section">
            <div className="profile-section-label">Water goal</div>
            {(() => {
              const water = waterGoalFor(activeGoal, profile);
              if (water?.by === 'coach') {
                return (
                  <div className="profile-card">
                    <div className="profile-field">
                      <span className="profile-field-label">Water a day</span>
                      <span style={{ fontFamily: 'var(--num)', fontSize: 14, color: 'var(--fg)' }}>{formatMl(water.ml)}</span>
                    </div>
                    <div className="profile-field last">
                      <span className="profile-field-hint">Set by {water.byName || 'your coach'}. Ask them to change it.</span>
                    </div>
                  </div>
                );
              }
              return (
                <div className="profile-card cal-card">
                  <WaterGoalForm
                    key={profile.updatedAt}
                    initial={profile.waterGoalMl ?? null}
                    weightKg={latestBw ? toKg(latestBw.weight, latestBw.unit ?? profile.unit) : null}
                    onSave={ml => saveProfile({ ...profile, waterGoalMl: ml })}
                  />
                </div>
              );
            })()}
          </section>}

          {/* ── Settings ── */}
          <SettingsSection />

        </div>
      </div>
    </div>
  );
}

// ─── Settings Section ─────────────────────────────────────────────────────────

function SettingsSection() {
  const { account, syncing, lastSync, error, connect, disconnect, syncNow, clearError } = useSyncContext();
  const [importError, setImportError] = useState<string | null>(null);
  const [wipePending, setWipePending] = useState(false);
  const [currentTheme, setCurrentTheme] = useState<ThemeKey>(getTheme);
  const [mode, setMode] = useState<ThemeMode>(getThemeMode);
  const driveConfigured = !!(import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined);
  const accountInfo = useAccount();

  const effectiveDark = mode === 'auto'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : mode === 'dark';

  useEffect(() => {
    return listenForSystemThemeChange(() => {
      applyTheme();
      setCurrentTheme(getTheme());
    });
  }, []);

  function handleModeChange(m: ThemeMode) {
    setThemeMode(m);
    setMode(m);
    if (m === 'auto') {
      applyTheme();
    } else {
      const pair = THEME_PAIRS.find(p => p.dark.key === currentTheme || p.light.key === currentTheme);
      if (pair) {
        const key = m === 'dark' ? pair.dark.key : pair.light.key;
        applyTheme(key);
        setCurrentTheme(key);
      }
    }
  }

  function handleThemeSelect(key: ThemeKey) {
    applyTheme(key);
    setCurrentTheme(key);
    const pair = THEME_PAIRS.find(p => p.dark.key === key || p.light.key === key);
    if (pair && mode !== 'auto') {
      const isDark = pair.dark.key === key;
      if ((isDark && mode === 'light') || (!isDark && mode === 'dark')) {
        setThemeMode(isDark ? 'dark' : 'light');
        setMode(isDark ? 'dark' : 'light');
      }
    }
  }

  function formatLastSync(ts: number | null): string {
    if (!ts) return 'Never';
    return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  async function handleExport() {
    try {
      // Account mode may hold only recent history here: fetch the rest first.
      await ensureAllHistory();
      const backup = await exportToBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rtb-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Export failed');
    }
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      const data = JSON.parse(text) as BackupData;
      // Merge against all of the account's records, not just the recent ones held here.
      await ensureAllHistory();
      await mergeFromBackup(data);
      alert('Import complete. Reload the app to see changes.');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed');
    }
    e.target.value = '';
  }

  async function handleWipe() {
    if (!wipePending) { setWipePending(true); return; }
    try {
      const stores = ['exercises', 'workouts', 'plan', 'sessions', 'bodyweight', 'meta',
        'profile', 'nutritionLog', 'calorieGoalLog', 'assignedWorkouts', 'sessionComments', 'nutritionComments', 'stats'];
      const db = await getDb();
      await Promise.all(stores.map(store =>
        new Promise<void>((resolve, reject) => {
          const req = db.transaction(store, 'readwrite').objectStore(store).clear();
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
        })
      ));
      window.location.reload();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Wipe failed');
    }
  }

  return (
    <section className="profile-section">
      <div className="profile-section-label">Settings</div>

      {/* ── Sync & Backup ── */}
      {accountInfo ? (
        <AccountSettings email={accountInfo.profile?.email ?? null} unsynced={accountInfo.unsynced} profile={accountInfo.profile} org={accountInfo.org} />
      ) : driveConfigured ? (
        <>
          <div className="profile-settings-group-label">Sync &amp; Backup</div>
          <div className="profile-card" style={{ marginBottom: 16 }}>
            {account ? (
              <>
                <div className="profile-field">
                  <span className="profile-field-label">Account</span>
                  <div className="profile-field-value" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                    <span style={{ fontFamily: 'var(--body)', fontSize: 12, color: 'var(--fg)' }}>{account.email}</span>
                    <span className="profile-field-hint">Last sync: {formatLastSync(lastSync)}</span>
                  </div>
                </div>
                {error && (
                  <div className="profile-sync-error">
                    <span>{error}</span>
                    <button className="btn ghost btn-sm" onClick={clearError}>✕</button>
                  </div>
                )}
                <div className="profile-field last" style={{ gap: 8, justifyContent: 'flex-end' }}>
                  <button className="btn outline btn-sm" onClick={syncNow} disabled={syncing}>
                    {syncing ? 'Syncing…' : 'Sync now'}
                  </button>
                  <button className="btn ghost btn-sm" onClick={disconnect} style={{ color: 'var(--fg-mute)' }}>
                    Disconnect
                  </button>
                </div>
              </>
            ) : (
              <div className="profile-field last">
                <div style={{ flex: 1 }}>
                  <div style={{ fontFamily: 'var(--body)', fontSize: 12, color: 'var(--fg)', marginBottom: 4 }}>Google Drive</div>
                  <div className="profile-field-hint">Back up your data across devices</div>
                </div>
                <button className="btn primary btn-sm" onClick={connect} disabled={syncing}>
                  {syncing ? 'Connecting…' : 'Connect'}
                </button>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="profile-settings-group-label">Sync &amp; Backup</div>
          <div className="profile-card" style={{ marginBottom: 16 }}>
            <div className="profile-field last">
              <span className="profile-field-hint">Drive sync not configured.</span>
            </div>
          </div>
        </>
      )}

      {/* ── Data ── */}
      <div className="profile-settings-group-label">Data</div>
      <div className="profile-card" style={{ marginBottom: 16 }}>
        <div className="profile-field">
          <span className="profile-field-label">Export</span>
          <div className="profile-field-value">
            <button className="btn outline btn-sm" onClick={handleExport}>Export JSON</button>
          </div>
        </div>
        <div className="profile-field">
          <span className="profile-field-label">Import</span>
          <div className="profile-field-value">
            <label className="btn outline btn-sm" style={{ cursor: 'pointer' }}>
              Import JSON
              <input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={handleImport} />
            </label>
          </div>
        </div>
        <div className="profile-field last">
          <span className="profile-field-label">Wipe all data</span>
          <div className="profile-field-value">
            <button
              className={`btn btn-sm${wipePending ? ' primary' : ' ghost'}`}
              onClick={handleWipe}
              style={wipePending ? { background: 'var(--color-danger)', borderColor: 'var(--color-danger)' } : { color: 'var(--fg-mute)' }}
              onBlur={() => setWipePending(false)}
            >
              {wipePending ? 'Confirm wipe' : 'Wipe'}
            </button>
          </div>
        </div>
      </div>

      {importError && (
        <div className="profile-sync-error" style={{ marginBottom: 12 }}>
          <span>{importError}</span>
          <button className="btn ghost btn-sm" onClick={() => setImportError(null)}>✕</button>
        </div>
      )}

      {/* ── Appearance ── */}
      <div className="profile-settings-group-label">Appearance</div>
      <div className="profile-card" style={{ marginBottom: 10 }}>
        <div className="profile-field last">
          <span className="profile-field-label">Mode</span>
          <div className="profile-unit-toggle">
            <button className={`profile-unit-btn${mode === 'dark' ? ' active' : ''}`} onClick={() => handleModeChange('dark')}>Dark</button>
            <button className={`profile-unit-btn${mode === 'auto' ? ' active' : ''}`} onClick={() => handleModeChange('auto')}>Auto</button>
            <button className={`profile-unit-btn${mode === 'light' ? ' active' : ''}`} onClick={() => handleModeChange('light')}>Light</button>
          </div>
        </div>
      </div>
      <div className="theme-list" style={{ marginBottom: 32 }}>
        {THEME_PAIRS.map(pair => {
          const t = effectiveDark ? pair.dark : pair.light;
          const isActive = currentTheme === pair.dark.key || currentTheme === pair.light.key;
          return (
            <button
              key={t.key}
              className={`theme-list-row${isActive ? ' theme-list-row--active' : ''}`}
              onClick={() => handleThemeSelect(t.key)}
            >
              <span className="theme-list-row__name">{pair.pairName.split(' × ')[effectiveDark ? 0 : 1]}</span>
              <div className="theme-list-row__palette">
                <span className="theme-pal-dot" style={{ background: t.bg }} />
                <span className="theme-pal-dot" style={{ background: t.surface }} />
                <span className="theme-pal-dot" style={{ background: t.fg }} />
                <span className="theme-pal-dot" style={{ background: t.accent }} />
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function ProfileField({ label, children, last }: { label: string; children: React.ReactNode; last?: boolean }) {
  return (
    <div className={`profile-field${last ? ' last' : ''}`}>
      <span className="profile-field-label">{label}</span>
      <div className="profile-field-value">{children}</div>
    </div>
  );
}

/** Account mode: data syncs through the account, so Drive sync is not offered. */
function AccountSettings({ email, unsynced, profile, org }: {
  email: string | null;
  unsynced: number;
  profile: AccessProfile | null;
  org: OrgDoc | null;
}) {
  const [busy, setBusy] = useState(false);
  async function handleSignOut() {
    setBusy(true);
    try {
      // Loaded on demand so legacy installs never download Firebase.
      const { signOut } = await import('../../access/auth');
      await signOut();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="profile-settings-group-label">Account</div>
      <div className="profile-card" style={{ marginBottom: 16 }}>
        <div className="profile-field">
          <span className="profile-field-label">Signed in</span>
          <div className="profile-field-value" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
            <span style={{ fontFamily: 'var(--body)', fontSize: 12, color: 'var(--fg)' }}>{email}</span>
            <span className="profile-field-hint">
              {unsynced > 0 ? `${unsynced} change${unsynced === 1 ? '' : 's'} not synced` : 'Synced with your account'}
            </span>
          </div>
        </div>
        {profile && <AccessField profile={profile} org={org} />}
        {profile?.role === 'trainee' && <CoachedByField org={org} leadCoachName={profile.leadCoachName} />}
        <div className="profile-field last" style={{ justifyContent: 'flex-end' }}>
          <button className="btn ghost btn-sm" onClick={handleSignOut} disabled={busy} style={{ color: 'var(--fg-mute)' }}>
            Sign out
          </button>
        </div>
      </div>
    </>
  );
}

/** Free trial days left, access end date, grace or ended, and who to contact. */
function AccessField({ profile, org }: { profile: AccessProfile; org: OrgDoc | null }) {
  // When the screen opened: days left need no live clock here (the banner has one).
  const [now] = useState(() => Date.now());
  if (profile.role === 'admin') return null;
  const notice = accessNotice(profile, org, now);
  // A coach's access is their team's; a client's ends at the earlier of their own end and the team's.
  const end = profile.role === 'trainer' ? org?.expiresAt ?? null
    : profile.role === 'trainee' && profile.expiresAt !== null && org
      ? Math.min(profile.expiresAt, org.expiresAt)
      : profile.expiresAt;
  const until = end !== null ? formatDay(end - 1) : null;
  const value = notice ? notice.short : until ? `Until ${until}` : '—';
  return (
    <div className="profile-field" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <span className="profile-field-label">Access</span>
        <span style={{ fontSize: 14, color: notice?.tone === 'warn' ? 'var(--accent)' : 'var(--fg)', textAlign: 'right' }}>{value}</span>
      </div>
      {notice?.contact && (
        <span className="profile-field-hint profile-contact"><ContactLine purpose={notice.contact} org={org} /></span>
      )}
    </div>
  );
}

/** A client's team (ADR 0005): its logo and name, the lead coach, and leaving it (leaveTrainer). */
function CoachedByField({ org, leadCoachName }: { org: OrgDoc | null; leadCoachName: string | undefined }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = org?.name || 'your team';

  async function leave() {
    setBusy(true);
    setError(null);
    try {
      // Loaded on demand so legacy installs never download Firebase.
      const { leaveTrainer } = await import('../../access/invites');
      await leaveTrainer();
      // The profile snapshot moves the app to the "awaiting approval" screen.
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not leave. Try again.');
      setBusy(false);
    }
  }

  return (
    <div className="profile-field" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <span className="profile-field-label">Coached by</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: 'var(--fg)' }}>
          {org && <OrgLogo org={org} size={28} />}
          {org?.name || '—'}
        </span>
      </div>
      {leadCoachName && <span className="profile-field-hint">Your lead coach is {leadCoachName}.</span>}
      {confirm ? (
        <>
          <span className="profile-field-hint">
            The coaches of {name} stop seeing your data and planning your workouts. You keep everything you logged.
            Your account then waits for approval, or for an invite from another team.
          </span>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn ghost btn-sm" onClick={() => setConfirm(false)} disabled={busy}>Cancel</button>
            <button className="btn btn-danger btn-sm" onClick={leave} disabled={busy}>{busy ? 'Leaving…' : `Leave ${name}`}</button>
          </div>
        </>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button className="btn ghost btn-sm" onClick={() => setConfirm(true)} style={{ color: 'var(--fg-mute)' }}>Leave {name}…</button>
        </div>
      )}
      {error && <span className="profile-field-hint" style={{ color: 'var(--color-danger)' }}>{error}</span>}
    </div>
  );
}

/** The calorie target the trainer set: read-only here. */
function TrainerGoal({ goal, shown }: { goal: CalorieGoalLog | null; shown: NutrientSet }) {
  const grams = goal ? gramsText(gramsOf(goal), shown) : '';
  return (
    <div className="profile-card">
      <div className="profile-field">
        <span className="profile-field-label">Daily target</span>
        <span style={{ fontFamily: 'var(--body)', fontSize: 14, color: 'var(--fg)' }}>
          {goal ? `${goal.targetCalories.toLocaleString()} kcal` : 'Not set yet'}
        </span>
      </div>
      {grams && (
        <div className="profile-field">
          <span className="profile-field-label">Grams a day</span>
          <span style={{ fontFamily: 'var(--body)', fontSize: 14, color: 'var(--fg)' }}>{grams}</span>
        </div>
      )}
      {goal?.note && (
        <div className="profile-field">
          <span className="profile-field-hint">{goal.note}</span>
        </div>
      )}
      <div className="profile-field last">
        <span className="profile-field-hint">Set by {goal?.setByName || 'your coach'}. Ask them to change it.</span>
      </div>
    </div>
  );
}
