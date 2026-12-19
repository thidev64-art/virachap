import { useSyncExternalStore } from 'react';
import { setLiveLimits } from '../lib/liveLimits';
import { api, type Announcement, type PlatformStatus, type PricedOp, type Pricing } from '../api';

/**
 * État de la plateforme réglé depuis /admin (sans redéployer) : maintenance, opérateurs et services coupés,
 * portefeuille interne, tarifs et plafonds, annonces. Lu au démarrage, puis toutes les 60 s et au retour
 * sur l'appli. Une erreur réseau garde la dernière valeur connue.
 */
export interface PlatformState {
  status: PlatformStatus | null;
  pricing: Pricing | null;
  announcements: Announcement[];
  loaded: boolean;
}

const REFRESH_MS = 60_000;
let state: PlatformState = { status: null, pricing: null, announcements: [], loaded: false };
const listeners = new Set<() => void>();
let timer: number | undefined;
let inflight: Promise<void> | null = null;

function set(patch: Partial<PlatformState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

/** Relit l'état (sans attendre le prochain cycle) : après une erreur 503 du serveur, par exemple. */
export function refreshPlatform(): Promise<void> {
  if (inflight) return inflight;
  inflight = Promise.allSettled([api.platformStatus(), api.pricing(), api.activeAnnouncements()])
    .then(([st, pr, an]) => {
      if (pr.status === 'fulfilled') setLiveLimits(pr.value.limits);
      set({
        status: st.status === 'fulfilled' ? st.value : state.status,
        pricing: pr.status === 'fulfilled' ? pr.value : state.pricing,
        announcements: an.status === 'fulfilled' ? an.value.items : state.announcements,
        loaded: true,
      });
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

const onVisible = () => {
  if (document.visibilityState === 'visible') void refreshPlatform();
};

function subscribe(l: () => void) {
  listeners.add(l);
  if (listeners.size === 1) {
    void refreshPlatform();
    timer = window.setInterval(() => void refreshPlatform(), REFRESH_MS);
    document.addEventListener('visibilitychange', onVisible);
  }
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    }
  };
}

export function usePlatform(): PlatformState {
  return useSyncExternalStore(subscribe, () => state);
}

// ---------- Tarifs ----------

/** Valeurs par défaut (avant la réponse du serveur) : miroir de apps/api/src/config/fees.ts. */
export const DEFAULT_PRICING: Pricing = {
  currency: 'XOF',
  fees: {
    bridge: { bps: 700, fixedFee: 50, minFee: 0 },
    merchantQr: { bps: 700, fixedFee: 50, minFee: 0 },
    recharge: { bps: 350, fixedFee: 0, minFee: 25 },
    internal: { bps: 100, fixedFee: 0, minFee: 25 },
    withdrawal: { bps: 350, fixedFee: 50, minFee: 0 },
  },
  limits: { minAmount: 200, maxPerTransaction: 500_000, maxPerDay: 2_000_000, rechargeMin: 200, internalMin: 100, withdrawalMin: 200 },
};

/** Tarifs et plafonds en vigueur (valeurs par défaut tant que le serveur n'a pas répondu). */
export function usePricing(): Pricing {
  return usePlatform().pricing ?? DEFAULT_PRICING;
}

/** Dernière valeur connue, hors React (messages d'erreur). */
export const pricingSnapshot = (): Pricing => state.pricing ?? DEFAULT_PRICING;

export { feeLabel, feeOf, feeShort } from '../lib/pricing';

export type { PricedOp };
