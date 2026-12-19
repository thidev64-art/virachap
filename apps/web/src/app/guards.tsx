import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { BrandMark, Wordmark } from '../design-system';
import { useAuth } from '../state/auth';
import { useInternalBalance } from '../state/features';
import s from './guards.module.css';

export const ONBOARDING_KEY = 'vc.onboarded';

export function Splash() {
  return (
    <div className={s.splash} role="status" aria-label="Chargement">
      <div className={s.logo}>
        <BrandMark size={84} elevated />
      </div>
      <Wordmark size="lg" withMark={false} />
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

/** Portefeuille ViraChap coupé depuis /admin : ses écrans renvoient vers l'accueil (rien n'est perdu côté serveur). */
export function RequireWallet({ children }: { children: ReactNode }) {
  const on = useInternalBalance();
  if (on === undefined) return <Splash />;
  if (!on) return <Navigate to="/" replace />;
  return <>{children}</>;
}
