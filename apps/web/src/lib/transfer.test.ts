import { describe, expect, it } from 'vitest';
import { counterpartyLabel, directionOf, shortRef } from './transfer';
import type { Transfer } from '../api/types';

const t = (p: Partial<Transfer>): Transfer => ({
  id: '3f2a9c1e-0b7d-4c1a-9d1e-123456789abc',
  type: 'P2P',
  status: 'COMPLETED',
  amount: 1000,
  fee: 50,
  total: 1050,
  receive: 1000,
  currency: 'XOF',
  from: 'TMONEY',
  to: 'FLOOZ',
  sourceMsisdn: '+22890112233',
  recipientMsisdn: '+22898123456',
  merchant: null,
  paymentUrl: null,
  failureReason: null,
  needsReview: false,
  createdAt: '',
  updatedAt: '',
  ...p,
});

describe('transfert', () => {
  const mine = new Set(['+22890112233', '+22897445566']);
  it('détermine le sens', () => {
    expect(directionOf(t({}), mine)).toBe('OUT');
    expect(directionOf(t({ sourceMsisdn: '+22891234567', recipientMsisdn: '+22897445566' }), mine)).toBe('IN');
    // entre mes propres numéros : envoi
    expect(directionOf(t({ recipientMsisdn: '+22897445566' }), mine)).toBe('OUT');
  });
  it('nomme la contrepartie', () => {
    expect(counterpartyLabel(t({}), mine)).toBe('+228 98 12 34 56');
    expect(counterpartyLabel(t({ recipientMsisdn: '+22897445566' }), mine)).toBe('Mon Flooz');
    expect(counterpartyLabel(t({ type: 'MERCHANT', merchant: { id: 'm', name: 'Café' } }), mine)).toBe('Café');
  });
  it('produit une référence courte', () => {
    expect(shortRef(t({}))).toBe('3F2A9C1E0B');
  });
});
