import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from '../state/auth';
import s from './guards.module.css';

export const ONBOARDING_KEY = 'vc.onboarded';

export function Splash() {
  return (
    <div className={s.splash} role="status" aria-label="Chargement">
      <div className={s.logo} aria-hidden>
        <span />
        <span />
      </div>
      <p className={s.word}>
        Vira<b>Chap</b>
      </p>
    </div>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const loc = useLocation();
  if (status === 'loading') return <Splash />;
  if (status === 'anonymous') {
    const seen = localStorage.getItem(ONBOARDING_KEY) === '1';
    return <Navigate to={seen ? '/connexion' : '/bienvenue'} replace state={{ from: loc.pathname }} />;
  }
  if (status === 'needsPin') return <Navigate to="/connexion/pin" replace />;
  return <>{children}</>;
}

export function RedirectIfAuthed({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === 'loading') return <Splash />;
  if (status === 'authenticated') return <Navigate to="/" replace />;
  return <>{children}</>;
}
