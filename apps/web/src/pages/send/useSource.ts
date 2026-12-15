import type { Wallet } from '../../api';
import type { Network } from '../../lib/network';
import { useAuth } from '../../state/auth';
import { useSendFlow } from '../../state/sendFlow';

/** Numéro source effectif : celui choisi s'il correspond au réseau, sinon le premier lié. */
export function useSource(from: Network): { source: Wallet | null; options: Wallet[] } {
  const { me } = useAuth();
  const { draft } = useSendFlow();
  const options = (me?.wallets ?? []).filter((w) => w.network === from);
  const source = options.find((w) => w.msisdn === draft.sourceMsisdn) ?? options[0] ?? null;
  return { source, options };
}
