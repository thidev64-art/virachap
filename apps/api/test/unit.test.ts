import { describe, expect, it } from 'vitest';
import { computeFee, FEE_SCHEDULE } from '../src/config/fees.js';
import { detectNetwork, normalizeMsisdn } from '../src/config/networks.js';
import { hmacSha256 } from '../src/lib/crypto.js';
import { MonerooProvider } from '../src/providers/moneroo.js';
import { MoneyFusionProvider } from '../src/providers/moneyfusion.js';
import { CircuitBreaker } from '../src/providers/router.js';

describe('networks', () => {
  it('normalizes numbers and detects networks from prefixes', () => {
    expect(normalizeMsisdn('90 12 34 56')).toBe('+22890123456');
    expect(normalizeMsisdn('0022899123456')).toBe('+22899123456');
    expect(normalizeMsisdn('+228 7012-3456')).toBe('+22870123456');
    expect(normalizeMsisdn('+2299012345')).toBeNull();
    expect(detectNetwork('+22890123456')).toBe('TMONEY');
    expect(detectNetwork('+22872123456')).toBe('TMONEY');
    expect(detectNetwork('+22896123456')).toBe('FLOOZ');
    expect(detectNetwork('+22879123456')).toBe('FLOOZ');
    expect(detectNetwork('+22822123456')).toBeNull();
  });
});

describe('fees', () => {
  it('7 % du montant (arrondi au franc supérieur) + 50 FCFA fixes, sans plafond', () => {
    expect(computeFee(200)).toBe(64); // 14 + 50
    expect(computeFee(1_000)).toBe(120);
    expect(computeFee(10_001)).toBe(751); // arrondi au franc supérieur
    expect(computeFee(500_000)).toBe(35_050); // pas de plafond
    expect(FEE_SCHEDULE.fixedFee).toBe(50);
    expect(Number.isInteger(computeFee(3333))).toBe(true);
    expect(() => computeFee(10.5)).toThrow();
  });
});

describe('circuit breaker', () => {
  it('closed -> open -> half-open (single trial) -> closed / reopen', () => {
    let now = 0;
    const b = new CircuitBreaker(2, 1000, () => now);
    b.onFailure();
    expect(b.snapshot().state).toBe('closed');
    b.onFailure();
    expect(b.snapshot().state).toBe('open');
    expect(b.tryAcquire()).toBe(false);
    now = 1500;
    expect(b.tryAcquire()).toBe(true); // half-open trial
    expect(b.tryAcquire()).toBe(false); // only one trial at a time
    b.onFailure();
    expect(b.snapshot().state).toBe('open');
    now = 3000;
    expect(b.tryAcquire()).toBe(true);
    b.onSuccess();
    expect(b.snapshot().state).toBe('closed');
  });
});

describe('real provider webhook verification', () => {
  it('moneroo: HMAC-SHA256 hex of the raw body in X-Moneroo-Signature', () => {
    const p = new MonerooProvider({ baseUrl: 'https://api.moneroo.io', secretKey: 'sk', webhookSecret: 'whsec_test', returnUrl: 'https://app' });
    const raw = Buffer.from(JSON.stringify({ event: 'payment.success', data: { id: 'pay_1', status: 'success', metadata: { reference: 'r1' } } }));
    const sig = hmacSha256('whsec_test', raw, 'hex');
    expect(p.verifyWebhook({ rawBody: raw, headers: { 'x-moneroo-signature': sig }, query: {} })).toBe(true);
    expect(p.verifyWebhook({ rawBody: Buffer.from(`${raw} `), headers: { 'x-moneroo-signature': sig }, query: {} })).toBe(false);
    expect(p.verifyWebhook({ rawBody: raw, headers: {}, query: {} })).toBe(false);
    expect(p.parseWebhook({ rawBody: raw, headers: {}, query: {} })).toMatchObject({ providerRef: 'pay_1', reference: 'r1', type: 'payment.success' });
  });

  it('moneyfusion: unsigned webhooks authenticated by an HMAC token in our webhook URL', () => {
    const p = new MoneyFusionProvider({
      payinUrl: 'https://x',
      baseUrl: 'https://pay.moneyfusion.net',
      privateKey: 'k',
      webhookSecret: 'mf-secret',
      publicApiUrl: 'https://api.example',
      returnUrl: 'https://app',
      withdrawModes: { TMONEY: 'tmoney-tg', FLOOZ: 'flooz-tg' },
    });
    const url = new URL(p.webhookUrl('ref-1'));
    const query = Object.fromEntries(url.searchParams) as Record<string, string>;
    const raw = Buffer.from(JSON.stringify({ event: 'payin.session.completed', tokenPay: 'tok1' }));
    expect(p.verifyWebhook({ rawBody: raw, headers: {}, query })).toBe(true);
    expect(p.verifyWebhook({ rawBody: raw, headers: {}, query: { ...query, ref: 'ref-2' } })).toBe(false);
    expect(p.parseWebhook({ rawBody: raw, headers: {}, query })).toMatchObject({ providerRef: 'tok1', reference: 'ref-1' });
  });

  it('moneyfusion: le montant payé = Montant (net reversé) + frais MoneyFusion', async () => {
    const p = new MoneyFusionProvider({
      payinUrl: 'https://x',
      baseUrl: 'https://pay.moneyfusion.net',
      privateKey: 'k',
      webhookSecret: 'mf-secret',
      publicApiUrl: 'https://api.example',
      returnUrl: 'https://app',
      withdrawModes: { TMONEY: 't-money-togo', FLOOZ: 'moov-togo' },
    });
    const realFetch = globalThis.fetch;
    // Réponse réelle observée le 2026-12-17 pour un paiement de 225 FCFA.
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ statut: true, data: { statut: 'paid', Montant: 218.25, frais: 6.75 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    try {
      const st = await p.getStatus({ kind: 'COLLECT', providerRef: 'tok', reference: 'r' } as never, new AbortController().signal);
      expect(st).toMatchObject({ status: 'SUCCEEDED', amount: 225 });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
