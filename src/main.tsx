import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' });
  });
}

// Keep an invite link (#invite=…) before anything else reads the URL.
import { captureInviteFromUrl } from './lib/invite';
captureInviteFromUrl();
// And a tapped notification's target (#open=…, docs/spec/notifications.md §3).
import { captureOpenFromUrl } from './lib/push';
captureOpenFromUrl();

// Apply saved theme before first render (avoids flash)
import { applyTheme, listenForSystemThemeChange } from './lib/theme';
applyTheme();
listenForSystemThemeChange(() => applyTheme());

import { ActiveSessionProvider } from './context/ActiveSessionContext';
import { PreferencesProvider } from './context/PreferencesContext';
import { ModeGate } from './access/ModeGate';
import './styles/global.css';
import App from './App';
import './styles/desktop.css'; // wide-screen layer: after every other stylesheet

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PreferencesProvider>
      <ModeGate>
        <ActiveSessionProvider>
          <App />
        </ActiveSessionProvider>
      </ModeGate>
    </PreferencesProvider>
  </StrictMode>
);

