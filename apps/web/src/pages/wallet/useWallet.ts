import { api } from '../../api';
import { useAsync } from '../../lib/hooks';
import { useInternalBalance } from '../../state/features';

/** Solde + dernières opérations (null si le portefeuille n'est pas activé). */
export function useWallet() {
  const enabled = useInternalBalance();
  const res = useAsync(() => (enabled ? api.wallet() : Promise.resolve(null)), [enabled]);
  return { enabled, ...res, loading: enabled === undefined || res.loading };
}
