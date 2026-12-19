import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signQr } from '../src/modules/merchant/qr.js';
import { auth, deliver, getTransfer, json, key, login, makeApp, PIN, type TestApp } from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await makeApp();
});
afterEach(async () => {
  await t.close();
});

let seq = 0;
async function setup() {
  seq++;
  const owner = await login(t.app, `+2289800${String(seq).padStart(4, '0')}`);
  const m = await t.app.inject({
    method: 'POST',
    url: '/v1/merchant',
    headers: auth(owner.token),
    payload: { name: 'Boutique Test', network: 'FLOOZ', msisdn: `+2289700${String(seq).padStart(4, '0')}` },
  });
  expect(m.statusCode).toBe(201);
  const payer = await login(t.app, `+2289100${String(seq).padStart(4, '0')}`);
  return { owner, merchant: json(m), payer };
}

const pay = (token: string, body: Record<string, unknown>, k = key()) =>
  t.app.inject({ method: 'POST', url: '/v1/merchant/pay', headers: { ...auth(token), 'idempotency-key': k }, payload: body });

describe('merchant QR', () => {
  it('pays a merchant via signed QR, end to end', async () => {
    const { owner, merchant, payer } = await setup();
    const qrRes = json(await t.app.inject({ method: 'GET', url: '/v1/merchant/qr?amount=5000', headers: auth(owner.token) }));
    expect(qrRes.qr).toMatch(/^VC1\./);
    expect(qrRes.amount).toBe(5000);

    const r = await pay(payer.token, { qr: qrRes.qr, sourceMsisdn: payer.user.phone, pin: PIN });
    expect(r.statusCode).toBe(201);
    const tr = json(r);
    // 7 % + 50 FCFA payés par le client (tarif par défaut du paiement QR) ; le marchand reçoit 5 000.
    expect(tr).toMatchObject({ type: 'MERCHANT', amount: 5000, fee: 400, total: 5400, recipientMsisdn: merchant.msisdn, merchant: { id: merchant.id } });

    const mock = t.mock();
    await deliver(t.app, 'mock', mock.settle(mock.findByTransfer(tr.id, 'collect')[0]!.providerRef, 'SUCCEEDED'));
    const payout = mock.findByTransfer(tr.id, 'payout')[0]!;
    expect(payout.request).toMatchObject({ msisdn: merchant.msisdn, network: 'FLOOZ', amount: 5000 });
    await deliver(t.app, 'mock', mock.settle(payout.providerRef, 'SUCCEEDED'));
    expect((await getTransfer(t.app, payer.token, tr.id)).status).toBe('COMPLETED');
  });

  it('rejects tampered, expired and replayed QR codes; idempotent replay still works', async () => {
    const { owner, payer } = await setup();
    const { qr } = json(await t.app.inject({ method: 'GET', url: '/v1/merchant/qr?amount=5000', headers: auth(owner.token) }));

    // Tamper: change the amount in the payload, keep the signature.
    const [prefix, body, sig] = qr.split('.');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    payload.a = 5;
    const forged = `${prefix}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${sig}`;
    const r1 = await pay(payer.token, { qr: forged, sourceMsisdn: payer.user.phone, pin: PIN });
    expect(r1.statusCode).toBe(400);
    expect(json(r1).error.code).toBe('QR_INVALID');

    // Wrong secret.
    const other = signQr('another-secret-another-secret-123', { m: payload.m, a: 5000, e: Math.floor(Date.now() / 1000) + 60 });
    expect(json(await pay(payer.token, { qr: other.qr, sourceMsisdn: payer.user.phone, pin: PIN })).error.code).toBe('QR_INVALID');

    // Expired (correctly signed).
    const expired = signQr(t.ctx.env.MERCHANT_QR_SECRET, { m: payload.m, a: 5000, e: Math.floor(Date.now() / 1000) - 1 });
    expect(json(await pay(payer.token, { qr: expired.qr, sourceMsisdn: payer.user.phone, pin: PIN })).error.code).toBe('QR_EXPIRED');

    // Amount mismatch with the QR.
    expect(json(await pay(payer.token, { qr, amount: 100, sourceMsisdn: payer.user.phone, pin: PIN })).error.code).toBe('AMOUNT_MISMATCH');

    // First use OK; same Idempotency-Key replays; a new key = replay attack -> refused.
    const k = key();
    const ok = await pay(payer.token, { qr, sourceMsisdn: payer.user.phone, pin: PIN }, k);
    expect(ok.statusCode).toBe(201);
    const again = await pay(payer.token, { qr, sourceMsisdn: payer.user.phone, pin: PIN }, k);
    expect(again.statusCode).toBe(200);
    expect(json(again).id).toBe(json(ok).id);
    const replay = await pay(payer.token, { qr, sourceMsisdn: payer.user.phone, pin: PIN });
    expect(replay.statusCode).toBe(409);
    expect(json(replay).error.code).toBe('QR_ALREADY_USED');
    // Another user replaying the same QR is refused too.
    const thief = await login(t.app, '+22891999999');
    expect(json(await pay(thief.token, { qr, sourceMsisdn: thief.user.phone, pin: PIN })).error.code).toBe('QR_ALREADY_USED');
  });

  it('requires the PIN and an amount when the QR has none', async () => {
    const { owner, payer } = await setup();
    const { qr } = json(await t.app.inject({ method: 'GET', url: '/v1/merchant/qr', headers: auth(owner.token) }));
    expect(json(await pay(payer.token, { qr, sourceMsisdn: payer.user.phone, pin: PIN })).error.code).toBe('AMOUNT_REQUIRED');
    expect(json(await pay(payer.token, { qr, amount: 1500, sourceMsisdn: payer.user.phone, pin: '9371' })).error.code).toBe('INVALID_PIN');
    expect((await pay(payer.token, { qr, amount: 1500, sourceMsisdn: payer.user.phone, pin: PIN })).statusCode).toBe(201);
  });
});
