import type { WalletOp, WalletTx } from '../api/types';

/** Barème du portefeuille ViraChap (miroir de apps/api/src/config/fees.ts ; le serveur fait foi). */
export const WALLET_FEES: Record<WalletOp, { bps: number; fixed: number; minFee: number; minAmount: number; label: string }> = {
  recharge: { bps: 350, fixed: 0, minFee: 25, minAmount: 200, label: '3,5 %' },
  internal: { bps: 100, fixed: 0, minFee: 25, minAmount: 100, label: '1 %' },
  withdrawal: { bps: 350, fixed: 50, minFee: 0, minAmount: 200, label: '3,5 % + 50 FCFA' },
};
export const WALLET_MAX = 500_000;

/** Frais arrondis à l'entier supérieur. */
export function walletFee(op: WalletOp, amount: number): number {
  const f = WALLET_FEES[op];
  return Math.max(f.minFee, Math.ceil((amount * f.bps) / 10_000) + f.fixed);
}

/** Libellé d'une opération du solde. */
export function walletTxTitle(t: WalletTx): string {
  if (t.type === 'SUPPORT_REFUND') return 'Remboursement ViraChap';
  if (t.type === 'RECHARGE') return 'Recharge';
  if (t.type === 'WITHDRAWAL') return 'Retrait';
  const who = t.counterparty ? t.counterparty.displayName || `@${t.counterparty.username}` : 'Compte ViraChap';
  return who;
}

export function walletTxKind(t: WalletTx): string {
  if (t.type === 'SUPPORT_REFUND') return 'Remboursement ViraChap';
  if (t.type === 'RECHARGE') return 'Recharge du solde';
  if (t.type === 'WITHDRAWAL') return 'Retrait vers mobile money';
  return t.direction === 'IN' ? 'Reçu sur ViraChap' : 'Envoyé depuis ViraChap';
}

export const WALLET_STATUS: Record<WalletTx['status'], { label: string; tone: 'success' | 'warning' | 'danger' }> = {
  PENDING: { label: 'En cours', tone: 'warning' },
  COMPLETED: { label: 'Terminé', tone: 'success' },
  FAILED: { label: 'Échoué', tone: 'danger' },
};
