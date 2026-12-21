import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useActiveSession } from './context/ActiveSessionContext';
import { BottomNav } from './components/BottomNav/BottomNav';
import { moreItems } from './components/BottomNav/navItems';
import { SideNav } from './components/SideNav/SideNav';
import { TodayView } from './views/Today/TodayView';
import { PlanView } from './views/Plan/PlanView';
import { WorkoutsView } from './views/Workouts/WorkoutsView';
import { NutritionView } from './views/Nutrition/NutritionView';
import { ExercisesView } from './views/Exercises/ExercisesView';
import { ProfileView } from './views/Profile/ProfileView';
import { ProgressView } from './views/Progress/ProgressView';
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
import { Modal } from './components/Modal/Modal';
import { ToastContainer, useToast } from './components/Toast/Toast';
import type { ViewId } from './types';
import { launchOpenTarget, onOpenMessage } from './lib/push';
import type { OpenTarget } from './lib/push';
import { isAdmin, isViewVisible, useAccount, useModules } from './access/accountContext';

// Analyze carries three.js (~600 KB): loaded when opened.
const AnalyzeView = lazy(() => import('./views/Analyze/AnalyzeView').then(m => ({ default: m.AnalyzeView })).catch(() => ({ default: AnalyzeUnavailable })));
// Trainers only, and it loads Firebase: kept out of the main bundle.
const ClientsView = lazy(() => import('./trainer/ClientsView').catch(() => ({ default: ClientsUnavailable })));
// Admins only (ADR 0006): its own memory-only Firestore, kept out of the main bundle.
const AdminView = lazy(() => import('./admin/AdminView').catch(() => ({ default: AdminUnavailable })));

/** A lazy view whose code could not be fetched (offline before it was ever opened). */
function Unavailable({ what }: { what: string }) {
  return <div className="app-unavailable">{what} could not be loaded. Check your connection and open it again.</div>;
}
function ClientsUnavailable() { return <Unavailable what="Clients" />; }
function AnalyzeUnavailable() { return <Unavailable what="Analyze" />; }
function AdminUnavailable() { return <Unavailable what="Admin" />; }

// ─── More Sheet ───────────────────────────────────────────────────────────────

function MoreSheet({ onClose, onNavigate }: { onClose: () => void; onNavigate: (v: ViewId) => void }) {
  const modules = useModules();
  const admin = isAdmin(useAccount());
  return (
    <Modal open onClose={onClose} title="More">
      <div className="menu-list">
        {moreItems(modules, admin).map(item => (
          <button key={item.id} className="menu-item" onClick={() => onNavigate(item.id)}>
            <span className="menu-item__icon" aria-hidden="true">{item.icon}</span>
            {item.label}
          </button>
        ))}
      </div>
    </Modal>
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
  // A notification may have opened the app on a screen (#open=…, docs/spec/notifications.md §3).
  const [launch] = useState(launchOpenTarget);
  const [requestedView, setView] = useState<ViewId>(launch?.view === 'nutrition' ? 'nutrition' : 'today');
  const modules = useModules();
  const account = useAccount();
  const trainer = account?.profile?.role === 'trainer' ? account : null;
  // A module turned off (or a trainer role ended) while its view is open falls back to Today.
  const view: ViewId = isViewVisible(requestedView, modules)
    && (requestedView !== 'clients' || trainer)
    && (requestedView !== 'admin' || isAdmin(account))
    ? requestedView : 'today';
  const [moreOpen, setMoreOpen] = useState(false);
  /** The day the Nutrition tab opens on (Today's card opens the day it shows). */
  const [nutritionDate, setNutritionDate] = useState<string | undefined>(launch?.view === 'nutrition' ? launch.date : undefined);
  /** Trainers: a workout picked in the Workouts tab to plan for clients. */
  const [planWorkoutId, setPlanWorkoutId] = useState<string | null>(null);
  const clearPlanWorkout = useCallback(() => setPlanWorkoutId(null), []);
  /** A tapped notification about a session (docs/spec/notifications.md §3); `n` makes a repeat tap count. */
  const [openSession, setOpenSession] = useState<{ id: string; n: number } | null>(
    launch?.view === 'session' ? { id: launch.id, n: 1 } : null);
  const handleOpen = useCallback((t: OpenTarget) => {
    if (t.view === 'nutrition') {
      setNutritionDate(t.date);
      setView('nutrition');
      return;
    }
    if (t.view === 'session') setOpenSession(prev => ({ id: t.id, n: (prev?.n ?? 0) + 1 }));
    setView('today');
  }, []);
  const [importState, setImportState] = useState<{
    payload: SharePayload;
    preview: ImportPreview;
  } | null>(null);
  const { toasts, show: showToast, dismiss: dismissToast } = useToast();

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

  // A notification tapped while the app is open (sw.js posts a message).
  useEffect(() => onOpenMessage(handleOpen), [handleOpen]);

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
            <main className="app-main">
              {view === 'today'    && (
                <TodayView openSession={openSession}
                  onOpenNutrition={modules.nutrition ? date => { setNutritionDate(date); setView('nutrition'); } : undefined} />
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
              {view === 'analyze'  && <Suspense fallback={null}><AnalyzeView onBack={() => setView('today')} /></Suspense>}
              {view === 'editor'   && <ExerciseEditorView onBack={() => setView('library')} />}
              {view === 'clients'  && trainer?.profile && (
                <Suspense fallback={null}>
                  <ClientsView uid={trainer.uid} profile={trainer.profile} canWrite={trainer.canWrite}
                    planWorkoutId={planWorkoutId} onPlanWorkoutHandled={clearPlanWorkout} />
                </Suspense>
              )}
              {view === 'admin'    && <Suspense fallback={null}><AdminView /></Suspense>}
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
          <div className="update-banner" role="status">
            <span>Update available</span>
            <button className="update-banner__btn" onClick={applyUpdate}>Reload</button>
          </div>
        )}

        {/* Import confirmation sheet */}
        {importState && (
          <ImportSheet
            payload={importState.payload}
            preview={importState.preview}
            onDone={name => {
              setImportState(null);
              showToast(`“${name}” added to Workouts`, 'ok');
              setView('workouts');
            }}
            onCancel={() => setImportState(null)}
          />
        )}

        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </ActiveSessionProvider>
    </SyncProvider>
  );
}

export default App;
