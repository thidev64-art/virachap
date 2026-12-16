import type { Network, PublicProfile } from '../../api';
import { otherNetwork, toLocalDigits } from '../../lib/network';
import type { SendDraft } from '../../state/sendFlow';

/** Choisir un numéro comme destinataire : le réseau de départ devient l'autre réseau. */
export function draftForPhone(msisdn: string, network?: Network | null, name?: string | null): Partial<SendDraft> {
  return {
    recipient: toLocalDigits(msisdn),
    recipientName: name ?? null,
    recipientUsername: null,
    recipientAvatar: null,
    ...(network ? { from: otherNetwork(network) } : {}),
  };
}

/**
 * Choisir un utilisateur (pseudo) : on garde le sens actuel s'il reçoit sur le réseau d'arrivée,
 * sinon on bascule vers un réseau où il reçoit.
 */
export function draftForUser(u: PublicProfile & { networks: Network[] }, currentFrom: Network): Partial<SendDraft> {
  const to = otherNetwork(currentFrom);
  const target = u.networks.includes(to) ? to : u.networks[0];
  return {
    recipient: '',
    recipientUsername: u.username,
    recipientName: u.displayName || `@${u.username}`,
    recipientAvatar: u.avatarUrl,
    ...(target ? { from: otherNetwork(target) } : {}),
  };
}
