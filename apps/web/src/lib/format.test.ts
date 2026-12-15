import { describe, expect, it } from 'vitest';
import { formatAmount, formatNumber, formatPhone, formatRelativeDate, initials, maskPhone, parseAmount } from './format';

const S = ' ';

describe('formatNumber / formatAmount', () => {
  it('groupe les milliers avec des espaces insécables', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(1000)).toBe(`1${S}000`);
    expect(formatNumber(25000)).toBe(`25${S}000`);
    expect(formatNumber(1234567)).toBe(`1${S}234${S}567`);
  });

  it('ajoute la devise FCFA', () => {
    expect(formatAmount(25000)).toBe(`25${S}000${S}FCFA`);
    expect(formatAmount(500, { currency: false })).toBe('500');
  });

  it('gère les signes', () => {
    expect(formatAmount(-1500)).toBe(`−1${S}500${S}FCFA`);
    expect(formatAmount(1500, { signed: true })).toBe(`+1${S}500${S}FCFA`);
    expect(formatAmount(0, { signed: true })).toBe(`0${S}FCFA`);
  });

  it('tronque les décimales (montants entiers XOF)', () => {
    expect(formatNumber(1999.99)).toBe(`1${S}999`);
  });

  it('parse un montant formaté', () => {
    expect(parseAmount(`25${S}000${S}FCFA`)).toBe(25000);
    expect(parseAmount('')).toBe(0);
  });
});

describe('téléphone', () => {
  it('formate et masque un numéro togolais', () => {
    expect(formatPhone('+22890123456')).toBe('+228 90 12 34 56');
    expect(formatPhone('90123456', { withCountry: false })).toBe('90 12 34 56');
    expect(maskPhone('+22890123456')).toBe('•• •• 34 56');
  });
});

describe('dates et initiales', () => {
  const now = new Date(2026, 11, 15, 12, 0);
  it('formate les dates relatives', () => {
    expect(formatRelativeDate(new Date(2026, 11, 15, 9, 5), now)).toBe("Aujourd'hui, 09:05");
    expect(formatRelativeDate(new Date(2026, 11, 14, 18, 40), now)).toBe('Hier, 18:40');
    expect(formatRelativeDate(new Date(2026, 11, 3, 8, 0), now)).toBe('3 déc., 08:00');
    expect(formatRelativeDate(new Date(2025, 6, 3, 8, 0), now)).toBe('3 juil. 2025, 08:00');
  });
  it('calcule les initiales', () => {
    expect(initials('Afi Mensah')).toBe('AM');
    expect(initials('kossi')).toBe('K');
    expect(initials('+228 90 12 34 56')).toBe('56');
  });
});
