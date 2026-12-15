import { createHttpApi } from './http';
import { createMockApi } from './mock';
import type { ApiClient } from './types';

export * from './types';
export { messageForCode } from './errors';

const url = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').trim();
const mockFlag = import.meta.env.VITE_USE_MOCK as string | undefined;

/** Mock si VITE_USE_MOCK=true, ou si rien n'est configuré. VITE_USE_MOCK=false + URL vide = même origine (proxy). */
export const USE_MOCK = mockFlag === 'true' || (mockFlag !== 'false' && !url);

type Listener = () => void;
const sessionEndedListeners = new Set<Listener>();

/** S'abonner à la fin de session (refresh impossible). */
export function onSessionEnded(cb: Listener): () => void {
  sessionEndedListeners.add(cb);
  return () => sessionEndedListeners.delete(cb);
}

const http = USE_MOCK ? null : createHttpApi(url, { onSessionEnded: () => sessionEndedListeners.forEach((l) => l()) });

export const api: ApiClient = http ?? createMockApi();

if (import.meta.env.DEV && http) {
  // Outil de test manuel : window.__vc.expireToken() puis naviguer → refresh automatique.
  (window as unknown as { __vc: unknown }).__vc = { expireToken: () => http.debugExpireAccessToken() };
}

export function errorMessage(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e && typeof (e as Error).message === 'string') return (e as Error).message;
  return 'Une erreur est survenue.';
}
