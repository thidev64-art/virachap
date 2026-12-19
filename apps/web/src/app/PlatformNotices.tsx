import type { ReactNode } from 'react';
import type { Network, PlatformService } from '../api';
import { Button } from '../design-system';
import { Info, Megaphone, RefreshCw, TriangleAlert, X } from '../design-system/icons';
import { cx } from '../lib/cx';
import { useIsAdmin } from '../state/admin';
import { refreshPlatform, usePlatform } from '../state/platform';
import { usePersistentState } from '../state/prefs';
import s from './notices.module.css';

const NETWORK_LABEL: Record<Network, string> = { TMONEY: 'T-Money', FLOOZ: 'Flooz' };
const SERVICE_LABEL: Record<PlatformService, string> = {
  bridge: 'Le transfert entre opérateurs',
  recharge: 'La recharge du solde',
  internal: 'L’envoi entre comptes ViraChap',
  withdrawal: 'Le retrait vers Mobile Money',
  merchantQr: 'Le paiement par QR code',
  wallet: 'Le portefeuille ViraChap',
};
const DEFAULT_MAINTENANCE = 'ViraChap est en maintenance. Réessayez dans quelques instants.';

/**
 * Maintenance activée dans /admin : écran plein à la place de l'appli. Les administrateurs passent
 * (et /admin, la connexion restent accessibles : ces routes ne sont pas sous ce garde).
 */
export function MaintenanceGate({ children }: { children: ReactNode }) {
  const { status } = usePlatform();
  const isAdmin = useIsAdmin();
  if (!status?.maintenance.enabled || isAdmin) return <>{children}</>;
  return (
    <main className={s.maint} role="alert">
      <span className={s.maintIcon} aria-hidden>
        <TriangleAlert />
      </span>
      <h1 className={s.maintTitle}>Maintenance en cours</h1>
      <p className={s.maintText}>{status.maintenance.message || DEFAULT_MAINTENANCE}</p>
      <div className={s.maintActions}>
        <Button variant="secondary" block icon={<RefreshCw />} onClick={() => void refreshPlatform()}>
          Réessayer
        </Button>
      </div>
    </main>
  );
}

/** Annonces actives (réglées dans /admin → Annonces & Promos) : bandeau discret, fermable, sur l'accueil. */
export function AnnouncementBanner() {
  const { announcements } = usePlatform();
  const [closed, setClosed] = usePersistentState<string[]>('vc.closedAnnouncements', []);
  const visible = announcements.filter((a) => !closed.includes(a.id)).slice(0, 2);
  if (visible.length === 0) return null;
  return (
    <>
      {visible.map((a) => (
        <section key={a.id} className={cx(s.announce, a.type === 'WARNING' && s.warning, a.type === 'PROMO' && s.promo)} aria-label="Annonce">
          <span className={s.announceIcon} aria-hidden>
            {a.type === 'WARNING' ? <TriangleAlert /> : a.type === 'PROMO' ? <Megaphone /> : <Info />}
          </span>
          <div className={s.announceText}>
            <b>{a.title}</b>
            <span>{a.message}</span>
          </div>
          <button
            type="button"
            className={s.announceClose}
            aria-label="Fermer l’annonce"
            // On ne garde que les annonces encore actives : la liste ne grossit pas indéfiniment.
            onClick={() => setClosed([...closed.filter((id) => announcements.some((x) => x.id === id)), a.id])}
          >
            <X />
          </button>
        </section>
      ))}
    </>
  );
}

/** Raison pour laquelle l'opération est fermée (même ordre que le serveur), ou null. */
export function useClosedReason(service: PlatformService, networks: Array<Network | null | undefined> = []): string | null {
  const { status } = usePlatform();
  if (!status) return null;
  if (status.maintenance.enabled) return status.maintenance.message || DEFAULT_MAINTENANCE;
  const sw = status.services[service];
  if (sw && !sw.enabled) return sw.message || `${SERVICE_LABEL[service]} est momentanément indisponible.`;
  for (const n of new Set(networks)) {
    if (!n) continue;
    const ns = status.networks[n];
    if (ns && !ns.enabled) return ns.message || `${NETWORK_LABEL[n]} est momentanément indisponible.`;
  }
  return null;
}

/** Avertissement avant de lancer une opération : opérateur ou service coupé depuis /admin. */
export function ServiceNotice({ service, networks = [] }: { service: PlatformService; networks?: Array<Network | null | undefined> }) {
  const reason = useClosedReason(service, networks);
  if (!reason) return null;
  return (
    <div className={s.notice} role="alert">
      <TriangleAlert aria-hidden />
      <span>{reason}</span>
    </div>
  );
}
