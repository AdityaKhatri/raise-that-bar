import { describe, expect, it } from 'vitest';
import { parseOpenTarget, platformLabel, pushSupportFor } from './push';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Mobile Safari/537.36';

const all = { hasServiceWorker: true, hasPushManager: true, hasNotification: true };

describe('pushSupportFor', () => {
  it('asks iPhone and iPad users to add the app to the Home Screen first', () => {
    expect(pushSupportFor({ userAgent: IPHONE, maxTouchPoints: 5, standalone: false, ...all })).toBe('needs-install');
    expect(pushSupportFor({ userAgent: IPAD, maxTouchPoints: 5, standalone: false, ...all, hasPushManager: false })).toBe('needs-install');
    expect(pushSupportFor({ userAgent: IPHONE, maxTouchPoints: 5, standalone: true, ...all })).toBe('supported');
  });

  it('needs a service worker, PushManager and Notification', () => {
    expect(pushSupportFor({ userAgent: ANDROID, maxTouchPoints: 5, standalone: false, ...all })).toBe('supported');
    expect(pushSupportFor({ userAgent: ANDROID, maxTouchPoints: 5, standalone: false, ...all, hasPushManager: false })).toBe('unsupported');
    // A Mac without touch is a Mac, not an iPad.
    expect(pushSupportFor({ userAgent: IPAD, maxTouchPoints: 0, standalone: false, ...all })).toBe('supported');
  });
});

describe('platformLabel', () => {
  it('tells iOS, Android and the rest apart', () => {
    expect(platformLabel(IPHONE)).toBe('ios');
    expect(platformLabel(IPAD, 5)).toBe('ios');
    expect(platformLabel(ANDROID)).toBe('android');
    expect(platformLabel(IPAD, 0)).toBe('desktop');
  });
});

describe('parseOpenTarget', () => {
  it('reads the three targets', () => {
    expect(parseOpenTarget('today')).toEqual({ view: 'today' });
    expect(parseOpenTarget('nutrition/2026-12-21')).toEqual({ view: 'nutrition', date: '2026-12-21' });
    expect(parseOpenTarget('session/ses_ab12')).toEqual({ view: 'session', id: 'ses_ab12' });
  });

  it('refuses anything else', () => {
    expect(parseOpenTarget('admin')).toBeNull();
    expect(parseOpenTarget('nutrition/today')).toBeNull();
    expect(parseOpenTarget('session/../x')).toBeNull();
    expect(parseOpenTarget('')).toBeNull();
  });
});
