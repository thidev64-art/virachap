import { usePlatform } from './platform';

/**
 * Portefeuille ViraChap disponible ? Piloté en direct par l'interrupteur maître de /admin (GET /v1/status) :
 * coupé, la carte ViraChap, la tuile Portefeuille et l'envoi vers un compte ViraChap disparaissent sans redéployer.
 * undefined tant que la première réponse n'est pas arrivée ; false si le serveur est injoignable.
 */
export function useInternalBalance(): boolean | undefined {
  const { status, loaded } = usePlatform();
  if (status) return status.internalBalanceEnabled === true;
  return loaded ? false : undefined;
}
