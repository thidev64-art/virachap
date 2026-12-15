import { describe, expect, it } from 'vitest';
import { detectNetwork, isValidMsisdn, normalizeMsisdn, otherNetwork, toLocalDigits } from './network';

describe('normalizeMsisdn', () => {
  it('accepte les formats courants', () => {
    expect(normalizeMsisdn('90 12 34 56')).toBe('+22890123456');
    expect(normalizeMsisdn('+228 90 12 34 56')).toBe('+22890123456');
    expect(normalizeMsisdn('0022890123456')).toBe('+22890123456');
    expect(normalizeMsisdn('22890123456')).toBe('+22890123456');
  });
  it('refuse les numéros incomplets', () => {
    expect(normalizeMsisdn('9012345')).toBeNull();
    expect(isValidMsisdn('')).toBe(false);
  });
  it('tronque à 8 chiffres locaux', () => {
    expect(toLocalDigits('901234567')).toBe('90123456');
  });
});

describe('detectNetwork', () => {
  it.each(['90', '91', '92', '93', '70', '71', '72', '73'])('préfixe %s → T-Money', (p) => {
    expect(detectNetwork(`${p}123456`)).toBe('TMONEY');
  });
  it.each(['96', '97', '98', '99', '78', '79'])('préfixe %s → Flooz', (p) => {
    expect(detectNetwork(`+228${p}123456`)).toBe('FLOOZ');
  });
  it('fonctionne sur une saisie partielle', () => {
    expect(detectNetwork('9')).toBeNull();
    expect(detectNetwork('97')).toBe('FLOOZ');
  });
  it('retourne null pour un préfixe inconnu', () => {
    expect(detectNetwork('22123456')).toBeNull();
    expect(detectNetwork('94123456')).toBeNull();
  });
  it('inverse le réseau', () => {
    expect(otherNetwork('TMONEY')).toBe('FLOOZ');
    expect(otherNetwork('FLOOZ')).toBe('TMONEY');
  });
});
