import { describe, expect, it } from 'vitest';
import { feeLabel, feeOf, feeShort } from './pricing';

describe('tarifs dynamiques (/v1/pricing)', () => {
  const qr = { bps: 700, fixedFee: 50, minFee: 0 };
  const internal = { bps: 100, fixedFee: 0, minFee: 25 };

  it('calcule les frais comme le serveur (arrondi au franc supérieur, minimum)', () => {
    expect(feeOf(qr, 5_000)).toBe(400);
    expect(feeOf(qr, 10_000)).toBe(750);
    expect(feeOf(qr, 1_001)).toBe(121);
    expect(feeOf(internal, 100)).toBe(25);
    expect(feeOf(internal, 10_050)).toBe(101);
  });

  it('libellés lisibles : badge, détail, gratuit', () => {
    expect(feeLabel(qr)).toBe('7 % + 50 FCFA');
    expect(feeShort(internal)).toBe('1 %');
    expect(feeLabel(internal, { withMin: true })).toBe('1 % (min. 25 FCFA)');
    expect(feeLabel({ bps: 350, fixedFee: 0, minFee: 0 })).toBe('3,5 %');
    expect(feeLabel({ bps: 0, fixedFee: 0, minFee: 0 })).toBe('Gratuit');
  });
});
