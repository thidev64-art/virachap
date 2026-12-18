import type { Transfer, WalletTx } from '../api/types';

/** Une ligne du fil d'activité : transfert direct (pont) ou opération du solde ViraChap. */
export type Activity = { kind: 'transfer'; id: string; at: string; t: Transfer } | { kind: 'wallet'; id: string; at: string; w: WalletTx };

/**
 * Fil unique, du plus récent au plus ancien. Les recharges et retraits existent aussi comme transferts
 * (suivi MoneyFusion) : quand le solde est affiché, on ne les montre qu'une fois, côté portefeuille.
 */
export function mergeActivity(transfers: Transfer[], wallet: WalletTx[] | null | undefined): Activity[] {
  const showWallet = !!wallet;
  const list: Activity[] = [
    ...transfers
      .filter((t) => !showWallet || (t.type !== 'RECHARGE' && t.type !== 'WITHDRAWAL'))
      .map((t) => ({ kind: 'transfer' as const, id: t.id, at: t.createdAt, t })),
    ...(wallet ?? []).map((w) => ({ kind: 'wallet' as const, id: w.id, at: w.createdAt, w })),
  ];
  return list.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** Transfert du pont direct (ni recharge ni retrait du solde). */
export const isBridge = (t: Transfer) => t.type !== 'RECHARGE' && t.type !== 'WITHDRAWAL';
