/**
 * Interrupteurs : bloquent les NOUVELLES opérations (503 avec le message choisi par l'admin). Les opérations
 * déjà lancées vont au bout (webhooks, réconciliation, remboursements) : sinon de l'argent resterait bloqué.
 * Connexion, consultation et /admin restent accessibles pendant une maintenance.
 */
import type { Network } from '../../config/networks.js';
import { AppError } from '../../lib/errors.js';
import type { Controls, PlatformSettings } from './settings.js';

export type Service = 'bridge' | 'recharge' | 'internal' | 'withdrawal' | 'merchantQr' | 'wallet';

const SERVICE_LABEL: Record<Service, string> = {
  bridge: 'Le transfert entre opérateurs',
  recharge: 'La recharge du solde',
  internal: 'L’envoi entre comptes ViraChap',
  withdrawal: 'Le retrait vers Mobile Money',
  merchantQr: 'Le paiement par QR code',
  wallet: 'Le portefeuille ViraChap',
};
const NETWORK_LABEL: Record<Network, string> = { TMONEY: 'T-Money', FLOOZ: 'Flooz' };
const networkKey = (n: Network): 'tmoney' | 'flooz' => (n === 'TMONEY' ? 'tmoney' : 'flooz');

export const MAINTENANCE_DEFAULT = 'ViraChap est en maintenance. Réessayez dans quelques instants.';

/** Première raison de refus, ou null si l'opération est permise. */
export function closedReason(c: Controls, service: Service, networks: Network[] = []): AppError | null {
  if (c.maintenance.enabled) return new AppError(503, 'MAINTENANCE', c.maintenance.message || MAINTENANCE_DEFAULT);
  const s = c[service];
  if (!s.enabled) return new AppError(503, 'SERVICE_DISABLED', s.message || `${SERVICE_LABEL[service]} est momentanément indisponible.`, { service });
  for (const n of new Set(networks)) {
    const sw = c[networkKey(n)];
    if (!sw.enabled) return new AppError(503, 'NETWORK_DISABLED', sw.message || `${NETWORK_LABEL[n]} est momentanément indisponible.`, { network: n });
  }
  return null;
}

export function assertOpen(s: PlatformSettings, service: Service, networks: Network[] = []) {
  const err = closedReason(s.controls, service, networks);
  if (err) throw err;
}

/** État public des services (bandeau de l'appli). */
export function publicStatus(s: PlatformSettings) {
  const c = s.controls;
  const sw = (x: { enabled: boolean; message: string }) => ({ enabled: x.enabled, message: x.enabled ? null : x.message || null });
  return {
    maintenance: { enabled: c.maintenance.enabled, message: c.maintenance.enabled ? c.maintenance.message || MAINTENANCE_DEFAULT : null },
    networks: { TMONEY: sw(c.tmoney), FLOOZ: sw(c.flooz) },
    services: { bridge: sw(c.bridge), recharge: sw(c.recharge), internal: sw(c.internal), withdrawal: sw(c.withdrawal), merchantQr: sw(c.merchantQr), wallet: sw(c.wallet) },
    /** Portefeuille interne (solde ViraChap) : l'appli cache tout ce qui s'y rapporte quand il est coupé. */
    internalBalanceEnabled: c.wallet.enabled,
  };
}
