import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyTheme, getThemePreference } from './lib/theme';
import './styles/global.css';

applyTheme(getThemePreference());
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(getThemePreference()));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
