import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router';
import { History, House, ScanLine, Send, UserRound } from '../design-system/icons';
import { LiquidTabBar, type TabItem } from '../design-system';
import s from './AppShell.module.css';

export const TABS: TabItem[] = [
  { key: 'home', to: '/', label: 'Accueil', icon: <House /> },
  { key: 'history', to: '/historique', label: 'Historique', icon: <History /> },
  { key: 'send', to: '/envoyer', label: 'Envoyer', icon: <Send />, primary: true },
  { key: 'pay', to: '/payer', label: 'Payer', icon: <ScanLine /> },
  { key: 'profile', to: '/profil', label: 'Profil', icon: <UserRound /> },
];

function activeTab(path: string): string | null {
  if (path === '/' || path.startsWith('/recevoir') || path.startsWith('/demander')) return 'home';
  if (path.startsWith('/historique')) return 'history';
  if (path.startsWith('/envoyer')) return 'send';
  if (path.startsWith('/payer')) return 'pay';
  if (path.startsWith('/profil')) return 'profile';
  return null;
}

const HIDE_TABBAR = [/^\/envoyer\/.+/, /^\/portefeuille\/.+/, /^\/demander\/.+/, /^\/profil\/pin/, /^\/design/];

export function AppShell() {
  const { pathname } = useLocation();
  const showBar = !HIDE_TABBAR.some((r) => r.test(pathname));

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);

  return (
    <div className={s.app} data-tabbar={showBar || undefined}>
      <main key={pathname} className={s.route}>
        <Outlet />
      </main>
      {showBar && <LiquidTabBar items={TABS} activeKey={activeTab(pathname)} />}
    </div>
  );
}

/** Cadre de l'app sans barre d'onglets (onboarding, connexion). */
export function BareShell() {
  const { pathname } = useLocation();
  return (
    <div className={s.app}>
      <main key={pathname} className={s.route}>
        <Outlet />
      </main>
    </div>
  );
}
