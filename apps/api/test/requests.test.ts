import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { paymentRequests, transfers } from '../src/db/schema.js';
import { FakePushSender } from '../src/modules/notifications/sender.js';
import { auth, deliver, json, login, makeApp, type TestApp } from './helpers.js';

let t: TestApp;
let push: FakePushSender;
let kofi: { token: string; user: { id: string; phone: string } };
let kofiWallet: string;

const GUEST = '+22896444001'; // Flooz, sans compte ViraChap

async function newRequest(amount = 5_000, note: string | null = 'Pagne') {
  const r = await t.app.inject({ method: 'POST', url: '/v1/requests', headers: auth(kofi.token), payload: { amount, note, walletId: kofiWallet } });
  expect(r.statusCode).toBe(201);
  return json(r);
}

const pay = (code: string, msisdn: string, extra: Record<string, unknown> = {}) =>
  t.app.inject({ method: 'POST', url: `/v1/pay/${code}`, payload: { msisdn, ...extra }, headers: (extra.headers as Record<string, string>) ?? {} });

async function settle(transferId: string, op: 'collect' | 'payout', status: 'SUCCEEDED' | 'FAILED') {
  const target = t.mock('mock').findByTransfer(transferId, op).at(-1);
  if (!target) throw new Error(`no ${op} op`);
  expect((await deliver(t.app, 'mock', t.mock('mock').settle(target.providerRef, status))).statusCode).toBe(200);
}

beforeAll(async () => {
  t = await makeApp();
  push = t.ctx.push as FakePushSender;
  kofi = await login(t.app, '+22890444000');
  await t.app.inject({ method: 'PATCH', url: '/v1/me', headers: auth(kofi.token), payload: { username: 'kofi_req', displayName: 'Kofi Mensah' } });
  await t.app.inject({ method: 'POST', url: '/v1/push/subscriptions', headers: auth(kofi.token), payload: { endpoint: 'https://fcm.googleapis.com/fcm/send/kofi-req', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } } });
  kofiWallet = json(await t.app.inject({ method: 'GET', url: '/v1/me', headers: auth(kofi.token) })).wallets[0].id;
});
afterAll(() => t.close());

describe('demandes « Payez-moi »', () => {
  it('crée un lien, et la page publique ne montre jamais le numéro complet', async () => {
    const r = await newRequest();
    expect(r).toMatchObject({ amount: 5_000, note: 'Pagne', status: 'OPEN', network: 'TMONEY' });
    expect(r.code).toMatch(/^[A-Za-z0-9]{10}$/);
    expect(r.url).toBe(`http://localhost:5173/p/${r.code}`);

    const p = json(await t.app.inject({ method: 'GET', url: `/v1/pay/${r.code}` }));
    expect(p).toMatchObject({ amount: 5_000, fee: 400, total: 5_400, status: 'OPEN', requester: { displayName: 'Kofi Mensah', username: 'kofi_req', phone: '+228 •• •• 40 00' } });
    expect(JSON.stringify(p)).not.toContain('90444000');

    expect((await t.app.inject({ method: 'GET', url: '/v1/pay/AAAAAAAAAA' })).statusCode).toBe(404);
  });

  it('refuse une note qui contient un lien ou un numéro (anti-hameçonnage)', async () => {
    for (const note of ['Payez sur www.arnaque.com', 'appelez le 90 12 34 56', 'contact@x.tg', 'http://x']) {
      const r = await t.app.inject({ method: 'POST', url: '/v1/requests', headers: auth(kofi.token), payload: { amount: 1000, note, walletId: kofiWallet } });
      expect(json(r).error.code).toBe('NOTE_INVALID');
    }
  });

  it('un invité paie depuis Flooz : suivi par jeton, demande payée, Kofi notifié et le voit dans son historique', async () => {
    const r = await newRequest(5_000, 'Pagne');
    push.sent.length = 0;
    const res = await pay(r.code, GUEST, { payerName: 'Afi' });
    expect(res.statusCode).toBe(201);
    const { attempt, token } = json(res);
    expect(attempt).toMatchObject({ status: 'PENDING_COLLECTION', total: 5_400, from: 'FLOOZ', to: 'TMONEY' });

    // Rejouer (double clic) avec le même numéro : même tentative.
    const again = await pay(r.code, GUEST, { payerName: 'Afi' });
    expect(again.statusCode).toBe(200);
    expect(json(again).attempt.id).toBe(attempt.id);
    // Un autre payeur pendant ce temps : refusé, jamais payé deux fois.
    expect(json(await pay(r.code, '+22897444002')).error.code).toBe('REQUEST_PAYMENT_IN_PROGRESS');
    expect(json(await t.app.inject({ method: 'GET', url: `/v1/pay/${r.code}` })).status).toBe('PENDING');

    // Jeton faux : rien.
    expect((await t.app.inject({ method: 'GET', url: `/v1/pay/${r.code}/attempts/${attempt.id}?token=${'x'.repeat(32)}` })).statusCode).toBe(404);

    await settle(attempt.id, 'collect', 'SUCCEEDED');
    await settle(attempt.id, 'payout', 'SUCCEEDED');
    const status = json(await t.app.inject({ method: 'GET', url: `/v1/pay/${r.code}/attempts/${attempt.id}?token=${token}` }));
    expect(status.status).toBe('COMPLETED');
    expect(json(await t.app.inject({ method: 'GET', url: `/v1/pay/${r.code}` })).status).toBe('PAID');
    expect(json(await pay(r.code, '+22897444002')).error.code).toBe('REQUEST_ALREADY_PAID');

    const mine = json(await t.app.inject({ method: 'GET', url: `/v1/requests/${r.id}`, headers: auth(kofi.token) }));
    expect(mine).toMatchObject({ status: 'PAID', payment: { payerName: 'Afi', payerMsisdn: GUEST, payerNetwork: 'FLOOZ' } });

    await t.ctx.notifier.flush();
    const n = push.sent.find((s) => s.target.endpoint.endsWith('kofi-req'))!.payload.notification as Record<string, string>;
    expect(n.title).toBe('Demande payée');
    expect(n.body).toBe('Afi vous a payé 5 000 FCFA · Pagne.');
    expect(n.navigate).toBe(`http://localhost:5173/demander/${r.id}`);

    const hist = json(await t.app.inject({ method: 'GET', url: '/v1/transfers', headers: auth(kofi.token) }));
    const item = hist.items.find((x: { id: string }) => x.id === attempt.id);
    expect(item).toMatchObject({ type: 'REQUEST', incoming: true, payer: { name: 'Afi' }, recipientMsisdn: kofi.user.phone });
  });

  it('un débit refusé libère la demande pour un autre payeur', async () => {
    const r = await newRequest(2_000, null);
    const first = json(await pay(r.code, '+22897444003')).attempt;
    await settle(first.id, 'collect', 'FAILED');
    expect(json(await t.app.inject({ method: 'GET', url: `/v1/pay/${r.code}` })).status).toBe('OPEN');
    expect((await pay(r.code, '+22897444004')).statusCode).toBe(201);
  });

  it('expirée, annulée, ou payée par soi-même : refus clair', async () => {
    const own = await newRequest(1_000, null);
    expect(json(await pay(own.code, kofi.user.phone)).error.code).toBe('SELF_PAYMENT');

    const cancelled = await newRequest(1_000, null);
    expect(json(await t.app.inject({ method: 'POST', url: `/v1/requests/${cancelled.id}/cancel`, headers: auth(kofi.token) })).status).toBe('CANCELLED');
    expect(json(await pay(cancelled.code, '+22897444005')).error.code).toBe('REQUEST_CANCELLED');

    const old = await newRequest(1_000, null);
    await t.ctx.db.update(paymentRequests).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(paymentRequests.id, old.id));
    expect(json(await pay(old.code, '+22897444005')).error.code).toBe('REQUEST_EXPIRED');
  });

  it('connecté : le paiement va dans son historique seulement s’il paie avec son propre numéro', async () => {
    const ama = await login(t.app, '+22897444010');
    const own = json(await pay((await newRequest(1_500, null)).code, ama.user.phone, { headers: auth(ama.token) })).attempt;
    const friend = json(await pay((await newRequest(1_600, null)).code, '+22897444011', { headers: auth(ama.token) })).attempt;
    expect((await t.ctx.db.select().from(transfers).where(eq(transfers.id, own.id)))[0]!.userId).toBe(ama.user.id);
    expect((await t.ctx.db.select().from(transfers).where(eq(transfers.id, friend.id)))[0]!.userId).toBeNull();
    const hist = json(await t.app.inject({ method: 'GET', url: '/v1/transfers', headers: auth(ama.token) }));
    expect(hist.items.map((x: { id: string }) => x.id)).toEqual([own.id]);
    expect(hist.items[0]).toMatchObject({ incoming: false, recipientMsisdn: '+228 •• •• 40 00' });
  });

  it('limite les tentatives par numéro payeur (pas de harcèlement par demandes de débit)', async () => {
    const spam = '+22897444099';
    for (let i = 0; i < 5; i++) expect((await pay((await newRequest(200 + i, null)).code, spam)).statusCode).toBe(201);
    expect(json(await pay((await newRequest(300, null)).code, spam)).error.code).toBe('TOO_MANY_ATTEMPTS');
    const rows = await t.ctx.db.select().from(transfers).where(eq(transfers.sourceMsisdn, spam));
    expect(rows.every((x) => x.userId === null)).toBe(true);
  });
});
