import type { FeeRate } from '../api/types';

/** Frais arrondis au franc supérieur, comme le serveur. */
export function feeOf(rate: FeeRate, amount: number): number {
  return Math.max(rate.minFee, Math.ceil((amount * rate.bps) / 10_000) + rate.fixedFee);
}

const pct = (bps: number) => `${(bps / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`;

/** « 7 % + 50 FCFA », « 1 % (min. 25 FCFA) », « Gratuit ». */
export function feeLabel(rate: FeeRate, opts: { withMin?: boolean } = {}): string {
  const parts: string[] = [];
  if (rate.bps) parts.push(pct(rate.bps));
  if (rate.fixedFee) parts.push(`${rate.fixedFee.toLocaleString('fr-FR')} FCFA`);
  let label = parts.join(' + ') || 'Gratuit';
  if (opts.withMin && rate.minFee) label += ` (min. ${rate.minFee.toLocaleString('fr-FR')} FCFA)`;
  return label;
}

/** Libellé court (badge) : seulement le pourcentage s'il existe. */
export const feeShort = (rate: FeeRate) => (rate.bps ? pct(rate.bps) : feeLabel(rate));
