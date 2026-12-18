/**
 * État partagé du tableau de bord : santé des services (pastille « API & MoneyFusion »), alertes ouvertes
 * (cloche), tiroir de détail à droite, et un compteur de version pour recharger les pages après une action.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { adminApi, type AdminAlert, type AdminUser, type AlertsPage, type ControlsReport, type UserSummary } from '../../api/admin';

export type DrawerTarget =
  | { kind: 'tx'; id: string }
  | { kind: 'user'; user: UserSummary & Partial<AdminUser> }
  | { kind: 'alert'; alert: AdminAlert };

export type Health = 'ok' | 'warn' | 'down' | 'unknown';

interface Live {
  controls: ControlsReport | null;
  alerts: AlertsPage['open'] | null;
  /** Joignable, et l'agrégateur répond ? */
  health: Health;
  healthLabel: string;
  refresh: () => void;
  /** Change après chaque action : à mettre dans les dépendances des chargements. */
  version: number;
  bump: () => void;
  drawer: DrawerTarget | null;
  openDrawer: (t: DrawerTarget) => void;
  closeDrawer: () => void;
}

const Ctx = createContext<Live | null>(null);
const POLL_MS = 30_000;

export function AdminLiveProvider({ children }: { children: ReactNode }) {
  const [controls, setControls] = useState<ControlsReport | null>(null);
  const [alerts, setAlerts] = useState<AlertsPage['open'] | null>(null);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [version, setVersion] = useState(0);
  const [drawer, setDrawer] = useState<DrawerTarget | null>(null);

  const refresh = useCallback(() => {
    void Promise.all([adminApi.controls(), adminApi.alerts({ status: 'open', limit: 1 })])
      .then(([c, a]) => {
        setControls(c);
        setAlerts(a.open);
        setReachable(true);
      })
      .catch(() => setReachable(false));
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [refresh, version]);

  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const { health, healthLabel } = useMemo(() => computeHealth(reachable, controls), [reachable, controls]);

  const value = useMemo<Live>(
    () => ({ controls, alerts, health, healthLabel, refresh, version, bump, drawer, openDrawer: setDrawer, closeDrawer: () => setDrawer(null) }),
    [controls, alerts, health, healthLabel, refresh, version, bump, drawer],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function computeHealth(reachable: boolean | null, c: ControlsReport | null): { health: Health; healthLabel: string } {
  if (reachable === null) return { health: 'unknown', healthLabel: 'Vérification…' };
  if (!reachable || !c) return { health: 'down', healthLabel: 'API injoignable' };
  if (c.controls.maintenance.enabled) return { health: 'warn', healthLabel: 'Maintenance en cours' };
  const open = c.providers.filter((p) => p.state === 'open');
  if (open.length && open.length === c.providers.length) return { health: 'down', healthLabel: 'MoneyFusion indisponible' };
  if (open.length || c.providers.some((p) => p.failureStreak > 0)) return { health: 'warn', healthLabel: 'MoneyFusion instable' };
  const off = (['tmoney', 'flooz', 'bridge', 'recharge', 'internal', 'withdrawal'] as const).filter((k) => !c.controls[k].enabled);
  if (off.length) return { health: 'warn', healthLabel: `${off.length} service${off.length > 1 ? 's' : ''} coupé${off.length > 1 ? 's' : ''}` };
  return { health: 'ok', healthLabel: 'API & MoneyFusion' };
}

export function useAdminLive(): Live {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAdminLive hors du tableau de bord');
  return v;
}
