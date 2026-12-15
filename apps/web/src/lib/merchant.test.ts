import { describe, expect, it } from 'vitest';
import { buildUnsignedQr, parseMerchantQr } from './merchant';
import { buildTimeline } from './status';

describe('QR marchand VC1', () => {
  it('fait l’aller-retour', () => {
    const qr = buildUnsignedQr({ m: 'b6f0c1d2-merchant', a: 2500, e: 1_900_000_000, n: 'abc' }, 'sig');
    expect(qr.startsWith('VC1.')).toBe(true);
    expect(parseMerchantQr(` ${qr} `)).toEqual({ qr, merchantId: 'b6f0c1d2-merchant', amount: 2500, expiresAt: new Date(1_900_000_000_000) });
  });
  it('accepte un QR sans montant et des caractères accentués', () => {
    const qr = buildUnsignedQr({ m: 'café-é', e: 10, n: 'x' });
    expect(parseMerchantQr(qr)?.amount).toBeUndefined();
    expect(parseMerchantQr(qr)?.merchantId).toBe('café-é');
  });
  it('refuse les contenus inconnus', () => {
    expect(parseMerchantQr('https://example.com')).toBeNull();
    expect(parseMerchantQr('VC1.pasdujson.sig')).toBeNull();
    expect(parseMerchantQr('VC2.e30.sig')).toBeNull();
    expect(parseMerchantQr('VC1.e30.sig')).toBeNull(); // {} : champs manquants
  });
});

describe('buildTimeline', () => {
  const base = { from: 'TMONEY' as const, to: 'FLOOZ' as const };
  it('suit les étapes nominales', () => {
    const steps = buildTimeline({ ...base, status: 'PAYOUT_PENDING', events: [] });
    expect(steps.map((x) => x.state)).toEqual(['done', 'done', 'active', 'pending']);
    const done = buildTimeline({ ...base, status: 'COMPLETED', events: [] });
    expect(done.every((x) => x.state === 'done')).toBe(true);
  });
  it('affiche le remboursement', () => {
    const steps = buildTimeline({ ...base, status: 'REFUNDED', events: [] });
    expect(steps.map((x) => x.key)).toEqual(['debit', 'collected', 'payout', 'refund']);
    expect(steps[2].state).toBe('error');
  });
  it('affiche l’échec du débit', () => {
    const steps = buildTimeline({ ...base, status: 'FAILED' });
    expect(steps[steps.length - 1].state).toBe('error');
  });
});
