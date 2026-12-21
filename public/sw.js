const CACHE = 'rtb-v2';

const SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
];

// ── Install ───────────────────────────────────────────────────────────────────
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
  // Do NOT skipWaiting — wait for user to approve the reload via the banner.
});

// ── Message: app triggers skip when user taps "Refresh" ───────────────────────
self.addEventListener('message', e => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// ── Activate: prune old caches, claim all clients ─────────────────────────────
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// ── Fetch ─────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;

  const url = new URL(e.request.url);

  // Pass through all cross-origin requests (Google APIs, YouTube, CDNs)
  if (url.origin !== self.location.origin) return;

  // Vite hashed assets (/assets/*.js, /assets/*.css) — cache-first.
  // These filenames are content-addressed so old ones never collide with new ones.
  if (url.pathname.includes('/assets/')) {
    e.respondWith(
      caches.match(e.request).then(cached =>
        cached || fetch(e.request).then(r => {
          if (r.ok) caches.open(CACHE).then(c => c.put(e.request, r.clone()));
          return r;
        })
      )
    );
    return;
  }

  // Everything else (index.html, manifest, icons, library.csv, …) — network-first.
  e.respondWith(
    fetch(e.request)
      .then(r => {
        if (r.ok) caches.open(CACHE).then(c => c.put(e.request, r.clone()));
        return r;
      })
      .catch(() =>
        caches.match(e.request).then(cached =>
          cached ||
          (e.request.mode === 'navigate'
            ? caches.match('/index.html')
            : new Response('Offline', { status: 503, statusText: 'Service Unavailable' }))
        )
      )
  );
});

// ── Push (docs/spec/notifications.md §1, §3) ──────────────────────────────────
// FCM sends data-only messages ({ data: { title, body, tag, open } }); we draw
// them here, so no Firebase code runs in the service worker.
self.addEventListener('push', e => {
  let payload = {};
  try {
    const json = e.data ? e.data.json() : {};
    payload = json.data ?? json;
  } catch {
    payload = {};
  }
  const title = payload.title || 'Raise That Bar';
  e.waitUntil(self.registration.showNotification(title, {
    body: payload.body || '',
    tag: payload.tag || undefined,
    renotify: !!payload.tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192-maskable.png',
    data: { open: payload.open || 'today' },
  }));
});

// A tap focuses an open window and tells the app where to go, or opens one at /#open=….
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const open = e.notification.data?.open || 'today';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
      const win = windows.find(w => new URL(w.url).origin === self.location.origin);
      if (win) {
        win.postMessage({ type: 'open', open });
        return win.focus();
      }
      return self.clients.openWindow(`/#open=${encodeURIComponent(open)}`);
    })
  );
});
