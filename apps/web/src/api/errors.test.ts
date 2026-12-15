import { describe, expect, it } from 'vitest';
import { messageForCode } from './errors';

describe('messageForCode', () => {
  it('utilise les détails', () => {
    expect(messageForCode('OTP_INVALID', { remainingAttempts: 3 })).toBe('Code incorrect. Il vous reste 3 essais.');
    expect(messageForCode('INVALID_PIN', { remainingAttempts: 1 })).toBe('PIN incorrect. Il vous reste 1 essai.');
    expect(messageForCode('OTP_COOLDOWN', { retryAfter: 42 })).toBe('Patientez 42 s avant de redemander un code.');
  });
  it('a un message pour les codes métier', () => {
    for (const c of ['WEAK_PIN', 'PIN_LOCKED', 'QUOTE_EXPIRED', 'SOURCE_NOT_LINKED', 'DAILY_LIMIT_EXCEEDED', 'QR_ALREADY_USED']) {
      expect(messageForCode(c, undefined, 'fallback')).not.toBe('fallback');
    }
  });
  it('se replie sur le message serveur', () => {
    expect(messageForCode('UNKNOWN_CODE', undefined, 'Message serveur')).toBe('Message serveur');
  });
});
