import { useCallback, useEffect, useState } from 'react';
import type { ApiClient } from '../api/types';

/**
 * Notifications push (Web Push) :
 * - Android / ordinateur : fonctionne dans le navigateur comme dans l'appli installée ;
 * - iPhone / iPad (iOS 16.4+) : uniquement depuis l'appli ajoutée à l'écran d'accueil ;
 * - la permission ne peut être demandée qu'au toucher d'un bouton (exigence iOS).
 */
export type PushState = 'loading' | 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on';

const DEMO_KEY = 'vc.push.demo';

export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  });
  // Retour dans l'appli : on efface la pastille de l'icône.
  const clearBadge = () => {
    if (document.visibilityState === 'visible') (navigator as Navigator & { clearAppBadge?: () => Promise<void> }).clearAppBadge?.().catch(() => undefined);
  };
  document.addEventListener('visibilitychange', clearBadge);
  clearBadge();
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (existing) return existing;
  await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  return navigator.serviceWorker.ready;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(sub: PushSubscription, key: Uint8Array): boolean {
  const k = sub.options.applicationServerKey;
  if (!k) return true;
  const a = new Uint8Array(k);
  return a.length === key.length && a.every((b, i) => b === key[i]);
}

export async function currentPushState(): Promise<PushState> {
  if (isIos() && !isStandalone()) return 'needs-install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  if (localStorage.getItem(DEMO_KEY) === '1') return 'on';
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}

/**
 * Active les notifications. À appeler DIRECTEMENT depuis un gestionnaire de clic :
 * la demande de permission doit être la première chose faite (sinon iOS la refuse).
 */
export async function enablePush(api: ApiClient): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'off';
  const reg = await registration();
  const key = await api.pushKey();
  if (!key) {
    // API de démonstration : pas de serveur push, les notifications de test restent locales.
    localStorage.setItem(DEMO_KEY, '1');
    return 'on';
  }
  const bytes = keyBytes(key);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, bytes)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  await api.subscribePush(sub.toJSON());
  return 'on';
}

/** Coupe les notifications sur cet appareil (et côté serveur). */
export async function disablePush(api: ApiClient): Promise<void> {
  localStorage.removeItem(DEMO_KEY);
  if (!supported()) return;
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api.unsubscribePush(sub.endpoint).catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

/**
 * Au démarrage (session ouverte) : renvoie l'abonnement existant au serveur, pour qu'il suive le compte
 * connecté et survive à un changement de clé. Silencieux en cas d'échec.
 */
export async function syncPush(api: ApiClient): Promise<void> {
  try {
    if (!supported() || Notification.permission !== 'granted' || localStorage.getItem(DEMO_KEY) === '1') return;
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    const key = await api.pushKey();
    if (key && !sameKey(sub, keyBytes(key))) {
      await sub.unsubscribe();
      const fresh = await reg!.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
      await api.subscribePush(fresh.toJSON());
      return;
    }
    await api.subscribePush(sub.toJSON());
  } catch {
    /* rien : l'utilisateur pourra réactiver depuis le profil */
  }
}

/** État courant, réévalué quand l'appli revient au premier plan (ex. retour des Réglages). */
export function usePushState() {
  const [state, setState] = useState<PushState>('loading');
  const refresh = useCallback(() => {
    currentPushState().then(setState, () => setState('unsupported'));
  }, []);
  useEffect(() => {
    refresh();
    const onVis = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [refresh]);
  return [state, setState, refresh] as const;
}

const PROMPT_KEY = 'vc.pushPromptAt';
const PROMPT_COOLDOWN = 14 * 24 * 3600 * 1000;

/** Proposer l'activation au bon moment, sans insister : au plus une fois toutes les deux semaines. */
export function shouldOfferPush(state: PushState): boolean {
  if (state !== 'off') return false;
  const last = Number(localStorage.getItem(PROMPT_KEY) ?? 0);
  return Date.now() - last > PROMPT_COOLDOWN;
}

export function markPushOffered() {
  localStorage.setItem(PROMPT_KEY, String(Date.now()));
}
