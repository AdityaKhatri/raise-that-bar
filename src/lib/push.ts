// Push notifications, the parts with no Firebase (docs/spec/notifications.md
// §1, §3): can this device get them, and where a tapped notification goes.
// The Firebase side is src/access/push.ts, loaded in account mode only.

/** Set when the project has a Web Push key; without one the Profile card stays hidden. */
export const pushConfigured = (): boolean => !!(import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined);

export type PushSupport = 'supported' | 'needs-install' | 'unsupported';

interface Env {
  userAgent: string;
  maxTouchPoints: number;
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
}

function isIos(userAgent: string, maxTouchPoints: number): boolean {
  // iPadOS reports itself as a Mac; touch gives it away.
  return /iPad|iPhone|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/** iPhone and iPad get pushes only from a Home Screen app (iOS 16.4+). */
export function pushSupportFor(env: Env): PushSupport {
  if (isIos(env.userAgent, env.maxTouchPoints) && !env.standalone) return 'needs-install';
  return env.hasServiceWorker && env.hasPushManager && env.hasNotification ? 'supported' : 'unsupported';
}

export function pushSupport(): PushSupport {
  return pushSupportFor({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    standalone: window.matchMedia?.('(display-mode: standalone)').matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    hasNotification: 'Notification' in window,
  });
}

export function platformLabel(userAgent: string, maxTouchPoints = 0): 'ios' | 'android' | 'desktop' {
  if (isIos(userAgent, maxTouchPoints)) return 'ios';
  return /Android/.test(userAgent) ? 'android' : 'desktop';
}

// ─── Where a tap goes ─────────────────────────────────────────────────────────

export type OpenTarget =
  | { view: 'today' }
  | { view: 'nutrition'; date: string }
  | { view: 'session'; id: string };

/** "today", "nutrition/<date>" or "session/<id>"; null for anything else. */
export function parseOpenTarget(s: string): OpenTarget | null {
  if (s === 'today') return { view: 'today' };
  const nutrition = /^nutrition\/(\d{4}-\d{2}-\d{2})$/.exec(s);
  if (nutrition) return { view: 'nutrition', date: nutrition[1] };
  const session = /^session\/([A-Za-z0-9_-]{1,100})$/.exec(s);
  if (session) return { view: 'session', id: session[1] };
  return null;
}

const PREFIX = '#open=';
let pending: OpenTarget | null = null;

/** A notification opened the app at `/#open=…`: keep the target for App and clean the URL. */
export function captureOpenFromUrl(): void {
  if (!window.location.hash.startsWith(PREFIX)) return;
  pending = parseOpenTarget(decodeURIComponent(window.location.hash.slice(PREFIX.length)));
  history.replaceState(null, '', window.location.pathname + window.location.search);
}

/** The target the app was opened with, if any. */
export function launchOpenTarget(): OpenTarget | null {
  return pending;
}

/** Calls `fn` when a notification is tapped while the app is open (sw.js posts `{ type: 'open' }`). */
export function onOpenMessage(fn: (target: OpenTarget) => void): () => void {
  if (!('serviceWorker' in navigator)) return () => {};
  const handler = (e: MessageEvent) => {
    if (e.data?.type !== 'open' || typeof e.data.open !== 'string') return;
    const target = parseOpenTarget(e.data.open);
    if (target) fn(target);
  };
  navigator.serviceWorker.addEventListener('message', handler);
  return () => navigator.serviceWorker.removeEventListener('message', handler);
}
