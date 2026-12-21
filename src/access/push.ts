import { deleteToken, getMessaging, getToken, isSupported } from 'firebase/messaging';
import { httpsCallable } from 'firebase/functions';
import { doc, getDoc } from 'firebase/firestore';
import { firebase } from '../lib/firebase';
import { platformLabel } from '../lib/push';

// Push notifications, the Firebase side (docs/spec/notifications.md §1–§3).
// Loaded on demand from account-mode code, so legacy installs never download it.

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;

/** This device's registered token, so the app can tell "on here" and refresh it. */
const STORAGE_KEY = 'rtb.pushToken';
const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

interface StoredToken { token: string; timeZone: string; at: number }

export const BLOCKED_MESSAGE = "Notifications are blocked for this site. Allow them in your browser's settings.";

/** The switches from pushTargets/{uid}. `enabled` is "All notifications". */
export interface PushSettings {
  enabled: boolean;
  water: boolean;
  food: boolean;
  comments: boolean;
}

function stored(): StoredToken | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as StoredToken | null;
    return v && typeof v.token === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** On for this device: permission given and a token registered from here. */
export function pushOnHere(): boolean {
  return 'Notification' in window && Notification.permission === 'granted' && stored() !== null;
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

async function call<T>(name: string, data: unknown): Promise<T> {
  try {
    return (await httpsCallable<unknown, T>(firebase().functions, name)(data)).data;
  } catch (e) {
    const message = e instanceof Error ? e.message : '';
    throw new Error(message && !message.startsWith('internal') ? message : 'Could not reach the server. Try again.', { cause: e });
  }
}

async function currentToken(): Promise<string> {
  if (!VAPID_KEY) throw new Error('Notifications are not set up for this app.');
  if (!(await isSupported())) throw new Error("This browser can't show notifications.");
  const serviceWorkerRegistration = await navigator.serviceWorker.ready;
  return getToken(getMessaging(firebase().app), { vapidKey: VAPID_KEY, serviceWorkerRegistration });
}

async function register(token: string): Promise<void> {
  const tz = timeZone();
  await call('registerPushToken', { token, timeZone: tz, platform: platformLabel(navigator.userAgent, navigator.maxTouchPoints) });
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ token, timeZone: tz, at: Date.now() } satisfies StoredToken));
}

/** "Turn on notifications": asks for permission (call it from a tap), then registers this device. */
export async function enablePush(): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission === 'denied') throw new Error(BLOCKED_MESSAGE);
  if (permission !== 'granted') throw new Error('Notifications were not turned on.');
  await register(await currentToken());
}

/** On app start: re-registers when the token or time zone changed, or weekly, so the server's copy stays fresh. */
export async function refreshPushToken(): Promise<void> {
  const prev = stored();
  if (!prev || !('Notification' in window) || Notification.permission !== 'granted') return;
  const token = await currentToken();
  if (token !== prev.token || timeZone() !== prev.timeZone || Date.now() - prev.at > REFRESH_MS) await register(token);
}

/** "Turn off on this device", and sign-out: forgets this device on the server and in FCM. */
export async function disablePush(): Promise<void> {
  const prev = stored();
  localStorage.removeItem(STORAGE_KEY);
  if (!prev) return;
  await call('unregisterPushToken', { token: prev.token });
  if (await isSupported()) await deleteToken(getMessaging(firebase().app)).catch(() => { /* gone already */ });
}

export const setPushSettings = (change: Partial<PushSettings>) => call<{ ok: true }>('setPushSettings', change);
export const sendTestPush = () => call<{ sent: number }>('sendTestPush', {});

/** The user's switches; null before any device turned notifications on. */
export async function readPushSettings(uid: string): Promise<PushSettings | null> {
  const snap = await getDoc(doc(firebase().db, 'pushTargets', uid));
  if (!snap.exists()) return null;
  const d = snap.data();
  return { enabled: d.enabled !== false, water: d.water !== false, food: d.food !== false, comments: d.comments !== false };
}
