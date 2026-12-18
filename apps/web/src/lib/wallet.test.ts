import { describe, expect, it } from 'vitest';
import { walletFee } from './wallet';

describe('frais du portefeuille', () => {
  it('recharge : 3,5 %, minimum 25 FCFA, arrondi au-dessus', () => {
    expect(walletFee('recharge', 200)).toBe(25);
    expect(walletFee('recharge', 500)).toBe(25);
    expect(walletFee('recharge', 1000)).toBe(35);
    expect(walletFee('recharge', 1001)).toBe(36);
  });
  it('envoi interne : 1 %, minimum 25 FCFA', () => {
    expect(walletFee('internal', 100)).toBe(25);
    expect(walletFee('internal', 10_000)).toBe(100);
    expect(walletFee('internal', 10_050)).toBe(101);
  });
  it('retrait : 3,5 % + 50 FCFA, sans plafond', () => {
    expect(walletFee('withdrawal', 200)).toBe(57);
    expect(walletFee('withdrawal', 500)).toBe(68);
    expect(walletFee('withdrawal', 500_000)).toBe(17_550);
  });
});
