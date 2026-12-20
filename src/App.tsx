import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useActiveSession } from './context/ActiveSessionContext';
import { BottomNav } from './components/BottomNav/BottomNav';
import { MORE_ITEMS } from './components/BottomNav/navItems';
import { SideNav } from './components/SideNav/SideNav';
import { TodayView } from './views/Today/TodayView';
import { PlanView } from './views/Plan/PlanView';
import { WorkoutsView } from './views/Workouts/WorkoutsView';
import { NutritionView } from './views/Nutrition/NutritionView';
import { ExercisesView } from './views/Exercises/ExercisesView';
import { ProfileView } from './views/Profile/ProfileView';
import { ProgressView } from './views/Progress/ProgressView';
import { AnalyzeView } from './views/Analyze/AnalyzeView';
import { ExerciseEditorView } from './views/ExerciseEditor/ExerciseEditorView';
import { OnboardingView } from './views/Onboarding/OnboardingView';
import { ActiveSessionProvider } from './context/ActiveSessionContext';
import { SyncProvider } from './context/SyncContext';
import { getOnboardingDone, setOnboardingDone } from './db/meta';
import { syncLibraryFromGitHub, getLibraryLastSynced } from './lib/library';
import {
  decodeWorkoutPayload, previewImport,
  extractImportFragment, clearImportFragment,
} from './lib/share';
import type { SharePayload, ImportPreview } from './lib/share';
import { ImportSheet } from './components/ImportSheet/ImportSheet';
import type { ViewId } from './types';
import { isViewVisible, useAccount, useModules } from './access/accountContext';

// Trainers only, and it loads Firebase: kept out of the main bundle.
const ClientsView = lazy(() => import('./trainer/ClientsView').catch(() => ({ default: ClientsUnavailable })));

function ClientsUnavailable() {
  return (
    <div style={{ padding: 32, color: 'var(--fg-dim)', textAlign: 'center', fontSize: 14, lineHeight: 1.5 }}>
      Clients could not be loaded. Check your connection and open the tab again.
    </div>
  );
}

// ─── More Sheet ───────────────────────────────────────────────────────────────

function MoreSheet({ onClose, onNavigate }: { onClose: () => void; onNavigate: (v: ViewId) => void }) {
  const modules = useModules();
  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 400,
        display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
      }}
      onClick={onClose}
    >
      {/* backdrop */}
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.45)' }} />
      {/* sheet */}
      <div
        style={{
          position: 'relative',
          background: 'var(--surface)',
          borderRadius: '12px 12px 0 0',
          paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 8px)',
          overflow: 'hidden',
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* handle */}
        <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0 4px' }}>
          <div style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--line-2)' }} />
        </div>

        {MORE_ITEMS.filter(item => isViewVisible(item.id, modules)).map(item => (
          <button
            key={item.id}
            onClick={() => onNavigate(item.id)}
            style={{
              width: '100%', display: 'flex', alignItems: 'center', gap: 16,
              padding: '14px 20px', background: 'none', border: 'none',
              borderBottom: '1px solid var(--line-1)', color: 'var(--fg)',
              fontFamily: 'var(--body)', fontSize: 14,
              cursor: 'pointer', textAlign: 'left',
            }}
          >
            <span style={{ color: 'var(--fg-mute)' }}>{item.icon}</span>
            {item.label}
          </button>
        ))}
        <div style={{ height: 8 }} />
      </div>
    </div>
  );
}

// ─── Conditional Nav ─────────────────────────────────────────────────────────

// A running session takes the whole screen: no navigation until it is paused or finished.
function ConditionalNav({ current, onChange, onMore }: { current: ViewId; onChange: (v: ViewId) => void; onMore: () => void }) {
  const { session, paused } = useActiveSession();
  if (session && !paused) return null;
  return <BottomNav current={current} onChange={onChange} onMore={onMore} />;
}

function ConditionalSideNav({ current, onChange }: { current: ViewId; onChange: (v: ViewId) => void }) {
  const { session, paused } = useActiveSession();
  if (session && !paused) return null;
  return <SideNav current={current} onChange={onChange} />;
}

// ─── Splash screen ────────────────────────────────────────────────────────────

// ─── SW update detection ──────────────────────────────────────────────────────

function useUpdatePrompt() {
  const [waitingSW, setWaitingSW] = useState<ServiceWorker | null>(null);
  const refreshing = useRef(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    // Reload once the new SW takes the controller slot (after SKIP_WAITING)
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!refreshing.current) { refreshing.current = true; window.location.reload(); }
    });

    navigator.serviceWorker.getRegistration().then(reg => {
      if (!reg) return;
      // New SW already waiting (e.g. user had tab open during deploy)
      if (reg.waiting) { setWaitingSW(reg.waiting); return; }
      // New SW installs while app is open
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing;
        if (!sw) return;
        sw.addEventListener('statechange', () => {
          if (sw.state === 'installed' && navigator.serviceWorker.controller) {
            setWaitingSW(sw);
          }
        });
      });
      // Trigger an update check each time the app opens
      reg.update().catch(() => {/* offline, ignore */});
    });
  }, []);

  const applyUpdate = useCallback(() => {
    waitingSW?.postMessage({ type: 'SKIP_WAITING' });
  }, [waitingSW]);

  return { updateAvailable: !!waitingSW, applyUpdate };
}

// ─── App ──────────────────────────────────────────────────────────────────────

export function App() {
  const { updateAvailable, applyUpdate } = useUpdatePrompt();
  const [onboardingDone, setOnboardingDoneState] = useState<boolean | null>(null);
  const [requestedView, setView] = useState<ViewId>('today');
  const modules = useModules();
  const account = useAccount();
  const trainer = account?.profile?.role === 'trainer' ? account : null;
  // A module turned off (or a trainer role ended) while its view is open falls back to Today.
  const view: ViewId = isViewVisible(requestedView, modules) && (requestedView !== 'clients' || trainer)
    ? requestedView : 'today';
  const [moreOpen, setMoreOpen] = useState(false);
  /** The day the Nutrition tab opens on (Today's card opens the day it shows). */
  const [nutritionDate, setNutritionDate] = useState<string | undefined>(undefined);
  /** Trainers: a workout picked in the Workouts tab to plan for clients. */
  const [planWorkoutId, setPlanWorkoutId] = useState<string | null>(null);
  const clearPlanWorkout = useCallback(() => setPlanWorkoutId(null), []);
  const [importState, setImportState] = useState<{
    payload: SharePayload;
    preview: ImportPreview;
  } | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);

  useEffect(() => {
    getOnboardingDone().then(done => {
      setOnboardingDoneState(done);
      const splash = document.getElementById('splash');
      if (splash) {
        splash.style.opacity = '0';
        setTimeout(() => splash.remove(), 350);
      }
    });
  }, []);

  // Detect #import= fragment and prepare the confirmation sheet.
  // On iOS, shared links always open in Safari rather than the installed PWA.
  // To bridge this: when the link opens in browser mode, persist the payload in
  // localStorage so the PWA picks it up on next launch from the home screen.
  useEffect(() => {
    const PENDING_KEY = 'rtb_pending_import';
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      !!(window.navigator as { standalone?: boolean }).standalone;

    const encoded = extractImportFragment();

    if (encoded) {
      clearImportFragment();
      // Save to localStorage so the PWA can pick it up even if this is the browser
      localStorage.setItem(PENDING_KEY, encoded);
      decodeWorkoutPayload(encoded)
        .then(payload => previewImport(payload).then(preview => setImportState({ payload, preview })))
        .catch(() => {/* invalid link — silently ignore */});
      return;
    }

    // Running as installed PWA — check for a payload saved from a browser session
    if (isStandalone) {
      const pending = localStorage.getItem(PENDING_KEY);
      if (pending) {
        localStorage.removeItem(PENDING_KEY);
        decodeWorkoutPayload(pending)
          .then(payload => previewImport(payload).then(preview => setImportState({ payload, preview })))
          .catch(() => {});
      }
    }
  }, []);

  // Auto-sync library from GitHub on every app launch.
  // On first launch (never synced): runs immediately so exercises/videos are available.
  // On subsequent launches: runs silently in the background so video URLs stay fresh.
  useEffect(() => {
    if (!onboardingDone) return;
    getLibraryLastSynced().then(lastSynced => {
      // Always sync: first-time or to pick up video/exercise updates from GitHub
      syncLibraryFromGitHub().catch(() => {
        // Network unavailable — not an error, user is offline
      });
      void lastSynced; // used only to decide priority; sync always runs
    });
  }, [onboardingDone]);

  async function handleOnboardingDone() {
    await setOnboardingDone();
    setOnboardingDoneState(true);
  }

  if (onboardingDone === null) {
    return null;
  }

  if (!onboardingDone) {
    return (
      <SyncProvider>
        <OnboardingView onDone={handleOnboardingDone} />
      </SyncProvider>
    );
  }

  // Editor is an overlay — keep the previous view so the nav tab stays correct.
  // More-group views highlight the More tab.
  const navView: ViewId = view === 'editor' ? 'library' : view;
  // The nav opens Nutrition on today; Today's card opens it on the day it shows.
  const navigate = (v: ViewId) => { if (v === 'nutrition') setNutritionDate(undefined); setView(v); };

  return (
    <SyncProvider>
      <ActiveSessionProvider>
        {/* Phones: main above the bottom nav. Wide screens (styles/desktop.css): side nav | main. */}
        <div className="shell">
          <ConditionalSideNav current={navView} onChange={navigate} />
          <div className="shell__main">
            <main style={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
              {view === 'today'    && (
                <TodayView onOpenNutrition={modules.nutrition ? date => { setNutritionDate(date); setView('nutrition'); } : undefined} />
              )}
              {view === 'plan'     && <PlanView />}
              {view === 'nutrition' && <NutritionView key={nutritionDate ?? ''} initialDate={nutritionDate} />}
              {view === 'workouts' && (
                <WorkoutsView
                  onPlanForClients={trainer?.org && trainer.canWrite && trainer.org.planModules.workout
                    ? id => { setPlanWorkoutId(id); setView('clients'); }
                    : undefined}
                  team={trainer?.org && trainer.profile ? {
                    orgId: trainer.org.id,
                    teamName: trainer.org.name,
                    coach: { uid: trainer.uid, name: trainer.profile.displayName || trainer.profile.email || 'A coach' },
                    canWrite: trainer.canWrite,
                  } : undefined}
                />
              )}
              {view === 'library'  && <ExercisesView onOpenEditor={() => setView('editor')} />}
              {view === 'profile'  && <ProfileView />}
              {view === 'progress' && <ProgressView onBack={() => setView('today')} />}
              {view === 'analyze'  && <AnalyzeView onBack={() => setView('today')} />}
              {view === 'editor'   && <ExerciseEditorView onBack={() => setView('library')} />}
              {view === 'clients'  && trainer?.profile && (
                <Suspense fallback={null}>
                  <ClientsView uid={trainer.uid} profile={trainer.profile} canWrite={trainer.canWrite}
                    planWorkoutId={planWorkoutId} onPlanWorkoutHandled={clearPlanWorkout} />
                </Suspense>
              )}
            </main>
            <ConditionalNav current={navView} onChange={navigate} onMore={() => setMoreOpen(true)} />
          </div>
        </div>

        {/* More sheet */}
        {moreOpen && (
          <MoreSheet
            onClose={() => setMoreOpen(false)}
            onNavigate={v => { setMoreOpen(false); setView(v); }}
          />
        )}

        {/* Update available banner */}
        {updateAvailable && (
          <div style={{
            position: 'fixed',
            top: 'env(safe-area-inset-top, 0px)',
            left: 0, right: 0,
            background: 'var(--surface-2)',
            borderBottom: '1px solid var(--line-2)',
            color: 'var(--fg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 16px',
            fontFamily: 'var(--body)',
            fontSize: 12,
            zIndex: 500,
          }}>
            <span>Update available</span>
            <button
              onClick={applyUpdate}
              style={{
                background: 'var(--accent)',
                color: '#0a0a0c',
                border: 'none',
                borderRadius: 4,
                padding: '5px 12px',
                fontFamily: 'var(--body)',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              RELOAD
            </button>
          </div>
        )}

        {/* Import confirmation sheet */}
        {importState && (
          <ImportSheet
            payload={importState.payload}
            preview={importState.preview}
            onDone={name => {
              setImportState(null);
              setImportSuccess(name);
              setView('workouts');
              setTimeout(() => setImportSuccess(null), 4000);
            }}
            onCancel={() => setImportState(null)}
          />
        )}

        {/* Import success toast */}
        {importSuccess && (
          <div className="app-toast" style={{
            position: 'fixed',
            bottom: 'calc(80px + env(safe-area-inset-bottom, 0px))',
            left: 16, right: 16,
            background: 'var(--grp-cardio)',
            color: '#fff',
            borderRadius: 4,
            padding: '10px 14px',
            fontFamily: 'var(--body)',
            fontSize: 12,
            fontWeight: 600,
            zIndex: 200,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            "{importSuccess}" added to Workouts
          </div>
        )}
      </ActiveSessionProvider>
    </SyncProvider>
  );
}

export default App;
