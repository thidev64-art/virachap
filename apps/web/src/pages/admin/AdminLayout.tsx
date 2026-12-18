import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { NavPills } from './Pills';
import { Splash } from '../../app/guards';
import { BrandMark } from '../../design-system';
import {
  Bell,
  ChartBars,
  ChevronLeft,
  ChevronRight,
  ClipboardText,
  Database,
  ListBullets,
  LogOut,
  Megaphone,
  MenuIcon,
  Power,
  Receipt,
  Search,
  Siren,
  Sliders,
  UsersThree,
  Vault,
} from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { useIsAdmin } from '../../state/admin';
import { useAuth } from '../../state/auth';
import { usePersistentState } from '../../state/prefs';
import s from './admin.module.css';
import { AdminDrawer } from './Drawer';
import { AdminLiveProvider, useAdminLive } from './live';

/** Onglets « pilules » de la barre du haut. */
const TOP = [
  { to: '/admin', label: 'Vue d’ensemble', end: true },
  { to: '/admin/tresorerie', label: 'Trésorerie' },
  { to: '/admin/transactions', label: 'Transactions' },
  { to: '/admin/controles', label: 'Contrôles' },
  { to: '/admin/couts', label: 'Coûts & P&L' },
  { to: '/admin/croissance', label: 'Croissance' },
];

interface SideItem {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
  alerts?: boolean;
}
const SIDE: Array<{ title: string; items: SideItem[] }> = [
  {
    title: 'PILOTAGE',
    items: [
      { to: '/admin', label: 'Tableau de bord', icon: <ChartBars />, end: true },
      { to: '/admin/alertes', label: 'Alertes & Fraude', icon: <Siren />, alerts: true },
    ],
  },
  {
    title: 'FINANCES',
    items: [
      { to: '/admin/tresorerie', label: 'Trésorerie MoneyFusion', icon: <Vault /> },
      { to: '/admin/transactions', label: 'Transactions', icon: <ListBullets /> },
      { to: '/admin/couts', label: 'Coûts & Abonnements', icon: <Receipt /> },
    ],
  },
  {
    title: 'CONTRÔLE',
    items: [
      { to: '/admin/controles', label: 'Interrupteurs & Services', icon: <Power /> },
      { to: '/admin/tarifs', label: 'Tarifs & Plafonds', icon: <Sliders /> },
      { to: '/admin/utilisateurs', label: 'Utilisateurs', icon: <UsersThree /> },
    ],
  },
  {
    title: 'CROISSANCE & SYSTÈME',
    items: [
      { to: '/admin/croissance', label: 'Annonces & Promos', icon: <Megaphone /> },
      { to: '/admin/systeme', label: 'Système & BDD', icon: <Database /> },
      { to: '/admin/journal', label: 'Journal d’audit', icon: <ClipboardText /> },
    ],
  },
];

/**
 * Cadre du tableau de bord : réservé aux administrateurs (le serveur refuse de toute façon les autres : 403).
 * Un non-admin qui tape /admin est renvoyé à l'accueil.
 */
export function AdminLayout() {
  const isAdmin = useIsAdmin();
  if (isAdmin === undefined) return <Splash />;
  if (!isAdmin) return <Navigate to="/" replace />;
  return (
    <AdminLiveProvider>
      <Frame />
    </AdminLiveProvider>
  );
}

function Frame() {
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = usePersistentState('vc.admin.sidebarCollapsed', false);
  const [sheet, setSheet] = useState(false);
  const { closeDrawer } = useAdminLive();
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    // Le grand conteneur défile seul : on le remet en haut, la page (barres) ne bouge pas.
    main.current?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
    setSheet(false);
    closeDrawer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return (
    <div className={cx(s.shell, collapsed && s.collapsed)}>
      <TopBar onMenu={() => setSheet(true)} />
      <aside className={s.side} aria-label="Menu du tableau de bord">
        <Sidebar collapsed={collapsed} onCollapse={() => setCollapsed(!collapsed)} />
      </aside>
      {sheet && (
        <div className={s.sideSheet}>
          <aside aria-label="Menu du tableau de bord" className={s.sideSheetPanel}>
            <Sidebar onCollapse={() => setSheet(false)} />
          </aside>
          <button type="button" className={s.scrim} aria-label="Fermer le menu" onClick={() => setSheet(false)} />
        </div>
      )}
      <main className={s.main} ref={main}>
        <div className={s.inner}>
          <NavPills items={TOP} label="Sections" className={s.mobilePills} />
          <div key={pathname} className={s.page}>
            <Outlet />
          </div>
        </div>
      </main>
      <AdminDrawer />
    </div>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { me } = useAuth();
  const { health, healthLabel, alerts } = useAdminLive();
  const name = me?.displayName ?? (me?.username ? `@${me.username}` : 'Admin');
  const open = alerts?.total ?? 0;
  return (
    <header className={s.topbar}>
      <button type="button" className={cx(s.roundBtn, s.menuBtn)} aria-label="Ouvrir le menu" onClick={onMenu}>
        <MenuIcon />
      </button>
      <Link to="/admin" className={s.logo}>
        <BrandMark size={30} />
        <span>
          ViraChap <small>Admin</small>
        </span>
      </Link>
      <NavPills items={TOP} label="Sections" className={s.pillNav} />
      <div className={s.topRight}>
        <Link to="/admin/controles" className={s.statusChip} title={healthLabel} aria-label={`État des services : ${healthLabel}`}>
          <span className={cx(s.liveDot, health === 'warn' && s.warn, health === 'down' && s.down, health === 'ok' && s.pulse)} aria-hidden />
          <span className={s.statusText}>{healthLabel}</span>
        </Link>
        <Link to="/admin/alertes" className={s.roundBtn} aria-label={open ? `${open} alerte${open > 1 ? 's' : ''} ouverte${open > 1 ? 's' : ''}` : 'Alertes'}>
          <Bell />
          {open > 0 && <span className={s.badge}>{open > 99 ? '99+' : open}</span>}
        </Link>
        <span className={s.profile}>
          <span className={s.initials} aria-hidden>
            {initials(name)}
          </span>
          <span className={s.profileName}>{name}</span>
        </span>
      </div>
    </header>
  );
}

function Sidebar({ collapsed = false, onCollapse }: { collapsed?: boolean; onCollapse: () => void }) {
  const [q, setQ] = useState('');
  const { alerts } = useAdminLive();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return SIDE;
    return SIDE.map((g) => ({ ...g, items: g.items.filter((i) => i.label.toLowerCase().includes(needle)) })).filter((g) => g.items.length);
  }, [q]);
  const open = alerts?.total ?? 0;

  return (
    <>
      <div className={s.sideCard}>
        <div className={s.sideHead}>
          <span className={s.sideHeadTitle}>NAVIGATION</span>
          <button type="button" className={s.sideChevron} aria-label={collapsed ? 'Déplier le menu' : 'Replier le menu'} aria-expanded={!collapsed} onClick={onCollapse}>
            {collapsed ? <ChevronRight /> : <ChevronLeft />}
          </button>
        </div>
        <label className={s.sideSearch}>
          <Search aria-hidden />
          <input type="search" placeholder="Filtrer le menu..." aria-label="Filtrer le menu" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className={s.sideScroll}>
          {groups.map((g) => (
            <div key={g.title} className={s.sideGroup}>
              <div className={s.sideGroupTitle}>{g.title}</div>
              {g.items.map((i) => (
                <NavLink key={i.to} to={i.to} end={i.end} title={i.label} className={({ isActive }) => cx(s.sideLink, isActive && s.sideActive)}>
                  {i.icon}
                  <span className={s.sideLabel}>{i.label}</span>
                  {i.alerts && open > 0 && <span className={s.sideCount}>{open}</span>}
                  <span className={s.sideDot} aria-hidden />
                </NavLink>
              ))}
            </div>
          ))}
          {groups.length === 0 && <p className={s.note}>Aucune rubrique.</p>}
        </div>
      </div>
      <div className={s.sideFoot}>
        <NavLink to="/profil" className={s.sideLink} title="Retour à l’appli">
          <ChevronLeft />
          <span className={s.sideLabel}>Retour à l’appli</span>
        </NavLink>
        <button type="button" className={cx(s.sideLink, s.sideDanger)} title="Déconnexion" onClick={() => void logout().then(() => navigate('/connexion', { replace: true }))}>
          <LogOut />
          <span className={s.sideLabel}>Déconnexion</span>
        </button>
      </div>
    </>
  );
}

function initials(name: string) {
  const parts = name.replace(/^@/, '').split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? 'A') + (parts[1]?.[0] ?? '')).toUpperCase();
}
