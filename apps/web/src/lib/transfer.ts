import type { Transfer } from '../api/types';
import { formatPhone } from './format';
import { NETWORK_META } from './network';

/** Plafonds (miroir de apps/api/src/config/fees.ts — à valider). */
export const LIMITS = { min: 200, perTransaction: 500_000, daily: 2_000_000 } as const;

export type Direction = 'IN' | 'OUT';

/** Référence courte affichable (l'API n'expose que l'id). */
export function shortRef(t: Pick<Transfer, 'id'>): string {
  return t.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10).toUpperCase();
}

/** Reçu = crédité sur un de mes numéros depuis un numéro qui n'est pas à moi. */
export function directionOf(t: Pick<Transfer, 'sourceMsisdn' | 'recipientMsisdn' | 'incoming'>, mine: ReadonlySet<string>): Direction {
  if (t.incoming) return 'IN';
  return mine.has(t.recipientMsisdn) && !mine.has(t.sourceMsisdn) ? 'IN' : 'OUT';
}

/** Nom affiché de la contrepartie. */
export function counterpartyLabel(t: Transfer, mine: ReadonlySet<string> = new Set()): string {
  if (t.merchant) return t.merchant.name;
  if (t.type === 'RECHARGE') return 'Recharge ViraChap';
  if (t.type === 'WITHDRAWAL') return 'Retrait ViraChap';
  // Paiement reçu sur une demande « Payez-moi » : celui qui a payé.
  if (t.incoming) return t.payer?.name || formatPhone(t.sourceMsisdn);
  if (t.recipientUser) return t.recipientUser.displayName || `@${t.recipientUser.username}`;
  if (directionOf(t, mine) === 'IN') return formatPhone(t.sourceMsisdn);
  if (mine.has(t.recipientMsisdn)) return `Mon ${NETWORK_META[t.to].label}`;
  return formatPhone(t.recipientMsisdn);
}
