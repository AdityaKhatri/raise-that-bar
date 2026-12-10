import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyTheme, listenForSystemThemeChange, THEME_PAIRS } from '../lib/theme';
import { keepFirestoreInMemory } from '../lib/firebase';
import '../styles/global.css';
import AdminApp from './AdminApp';

// No service worker registration and no persistent Firestore cache: the admin
// page leaves no profiles on the device (spec §6a).
keepFirestoreInMemory();

/** The app's theme, plus a matching color-scheme so native inputs (checkboxes, dates, selects) fit it. */
function applyAdminTheme() {
  applyTheme();
  const html = document.documentElement;
  const key = Array.from(html.classList).find(c => c.startsWith('theme-'))?.slice('theme-'.length);
  const light = THEME_PAIRS.some(p => p.light.key === key);
  html.style.colorScheme = light ? 'light' : 'dark';
}
applyAdminTheme();
listenForSystemThemeChange(applyAdminTheme);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AdminApp />
  </StrictMode>,
);
