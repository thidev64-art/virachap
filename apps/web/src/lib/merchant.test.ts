import { describe, expect, it } from 'vitest';
import { buildMerchantPayload, parseMerchantPayload } from './merchant';
import { buildTimeline } from './status';

describe('QR marchand', () => {
  it('lit un code brut', () => {
    expect(parseMerchantPayload(' m-4821 ')).toEqual({ code: 'M-4821' });
  });
  it('fait l’aller-retour', () => {
    const raw = buildMerchantPayload({ code: 'M-1007', name: 'Pharmacie du Grand Marché', amount: 2500 });
    expect(parseMerchantPayload(raw)).toEqual({ code: 'M-1007', name: 'Pharmacie du Grand Marché', amount: 2500 });
  });
  it('refuse les contenus inconnus', () => {
    expect(parseMerchantPayload('https://example.com')).toBeNull();
    expect(parseMerchantPayload('virachap://pay?m=XYZ')).toBeNull();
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
    const steps = buildTimeline({ ...base, status: 'FAILED', events: [] });
    expect(steps[steps.length - 1].state).toBe('error');
  });
});
