import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './lib/push';
import { applyTheme, getThemePreference } from './lib/theme';
import '@fontsource-variable/plus-jakarta-sans';
import './styles/global.css';

applyTheme(getThemePreference());
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(getThemePreference()));

registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
