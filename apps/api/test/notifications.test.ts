import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notificationOutbox, pushSubscriptions } from '../src/db/schema.js';
import { FakePushSender } from '../src/modules/notifications/sender.js';
import { auth, deliver, json, key, login, makeApp, PIN, postTransfer, type TestApp } from './helpers.js';

let t: TestApp;
let push: FakePushSender;
let alice: { token: string; user: { id: string; phone: string } };
let bob: { token: string; user: { id: string; phone: string } };

const sub = (id: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' },
});

async function settle(provider: string, transferId: string, op: 'collect' | 'payout', status: 'SUCCEEDED' | 'FAILED') {
  const target = t.mock(provider).findByTransfer(transferId, op).at(-1);
  if (!target) throw new Error(`no ${op} op`);
  expect((await deliver(t.app, provider, t.mock(provider).settle(target.providerRef, status))).statusCode).toBe(200);
}

async function send(amount: number, to: { username?: string; msisdn?: string }) {
  const q = json(
    await t.app.inject({
      method: 'POST',
      url: '/v1/quotes',
      headers: auth(alice.token),
      payload: { amount, from: 'TMONEY', to: 'FLOOZ', ...(to.username ? { recipientUsername: to.username } : { recipientMsisdn: to.msisdn }) },
    }),
  );
  const res = await postTransfer(t.app, alice.token, { quoteId: q.quoteId, sourceMsisdn: alice.user.phone, pin: PIN }, key());
  expect(res.statusCode).toBe(201);
  return json(res).id as string;
}

const sentTo = (userEndpointId: string) => push.sent.filter((s) => s.target.endpoint.endsWith(userEndpointId));

beforeAll(async () => {
  t = await makeApp();
  push = t.ctx.push as FakePushSender;
  alice = await login(t.app, '+22890333001');
  bob = await login(t.app, '+22896333002');
  await t.app.inject({ method: 'PATCH', url: '/v1/me', headers: auth(alice.token), payload: { username: 'alice_n', displayName: 'Alice Ndi' } });
  await t.app.inject({ method: 'PATCH', url: '/v1/me', headers: auth(bob.token), payload: { username: 'bob_n' } });
});
afterAll(() => t.close());

describe('abonnements push', () => {
  it('donne la clé publique VAPID', async () => {
    const r = json(await t.app.inject({ method: 'GET', url: '/v1/push/key' }));
    expect(r.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
  });

  it('enregistre un appareil (idempotent) et refuse un endpoint qui n’est pas un service push', async () => {
    for (let i = 0; i < 2; i++) {
      const r = await t.app.inject({ method: 'POST', url: '/v1/push/subscriptions', headers: auth(alice.token), payload: sub('alice-phone') });
      expect(r.statusCode).toBe(201);
    }
    expect(await t.ctx.db.$count(pushSubscriptions, eq(pushSubscriptions.userId, alice.user.id))).toBe(1);
    const evil = await t.app.inject({
      method: 'POST',
      url: '/v1/push/subscriptions',
      headers: auth(alice.token),
      payload: { ...sub('x'), endpoint: 'https://169.254.169.254/latest/meta-data' },
    });
    expect(json(evil).error.code).toBe('PUSH_ENDPOINT_INVALID');
    expect((await t.app.inject({ method: 'POST', url: '/v1/push/subscriptions', headers: auth(bob.token), payload: sub('bob-phone') })).statusCode).toBe(201);
  });

  it('notification de test, au format Declarative Web Push', async () => {
    push.sent.length = 0;
    const r = await t.app.inject({ method: 'POST', url: '/v1/push/test', headers: auth(alice.token) });
    expect(json(r).devices).toBe(1);
    expect(push.sent).toHaveLength(1);
    const p = push.sent[0]!.payload as { web_push: number; notification: Record<string, unknown> };
    expect(p.web_push).toBe(8030);
    expect(p.notification).toMatchObject({ title: 'Notifications activées', lang: 'fr-FR', navigate: 'http://localhost:5173/' });
  });
});

describe('notifications de transfert', () => {
  it('réussite : l’expéditeur est prévenu, le destinataire ViraChap aussi (« Argent reçu »)', async () => {
    push.sent.length = 0;
    const id = await send(5_000, { username: 'bob_n' });
    await settle('mock', id, 'collect', 'SUCCEEDED');
    await t.ctx.notifier.flush();
    expect(push.sent).toHaveLength(0); // rien tant que l'argent n'est pas arrivé
    await settle('mock', id, 'payout', 'SUCCEEDED');
    await t.ctx.notifier.flush();

    const a = sentTo('alice-phone')[0]!.payload.notification as Record<string, string>;
    expect(a.title).toBe('Transfert réussi');
    expect(a.body).toBe('@bob_n a reçu 5 000 FCFA sur Flooz.');
    expect(a.navigate).toBe(`http://localhost:5173/historique?t=${id}`);
    expect(sentTo('alice-phone')[0]!.opts.urgency).toBe('high');

    const b = sentTo('bob-phone')[0]!.payload.notification as Record<string, string>;
    expect(b.title).toBe('Argent reçu');
    expect(b.body).toBe('Alice Ndi vous a envoyé 5 000 FCFA sur Flooz.');

    // Un seul envoi par événement, même si on revide la file.
    await t.ctx.notifier.flush();
    expect(push.sent).toHaveLength(2);
  });

  it('le nom du favori est utilisé, et le destinataire est retrouvé par son numéro', async () => {
    await t.app.inject({ method: 'POST', url: '/v1/favorites', headers: auth(alice.token), payload: { name: 'Bob', msisdn: bob.user.phone } });
    push.sent.length = 0;
    const id = await send(2_000, { msisdn: bob.user.phone });
    await settle('mock', id, 'collect', 'SUCCEEDED');
    await settle('mock', id, 'payout', 'SUCCEEDED');
    await t.ctx.notifier.flush();
    expect((sentTo('alice-phone')[0]!.payload.notification as Record<string, string>).body).toBe('Bob a reçu 2 000 FCFA sur Flooz.');
    expect((sentTo('bob-phone')[0]!.payload.notification as Record<string, string>).title).toBe('Argent reçu');
  });

  it('échec du débit : seul l’expéditeur est prévenu', async () => {
    push.sent.length = 0;
    const id = await send(3_000, { username: 'bob_n' });
    await settle('mock', id, 'collect', 'FAILED');
    await t.ctx.notifier.flush();
    expect(push.sent).toHaveLength(1);
    expect((sentTo('alice-phone')[0]!.payload.notification as Record<string, string>).title).toBe('Transfert non abouti');
  });

  it('un abonnement expiré (410) est supprimé', async () => {
    push.responses.set(sub('bob-phone').endpoint, 410);
    const id = await send(1_000, { username: 'bob_n' });
    await settle('mock', id, 'collect', 'SUCCEEDED');
    await settle('mock', id, 'payout', 'SUCCEEDED');
    await t.ctx.notifier.flush();
    expect(await t.ctx.db.$count(pushSubscriptions, eq(pushSubscriptions.userId, bob.user.id))).toBe(0);
    const pending = await t.ctx.db.select().from(notificationOutbox).where(eq(notificationOutbox.userId, bob.user.id));
    expect(pending.every((r) => r.sentAt !== null)).toBe(true);
  });

  it('sans appareil, la notification est simplement abandonnée', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/v1/push/test', headers: auth(bob.token) });
    expect(json(r).error.code).toBe('PUSH_NOT_SUBSCRIBED');
  });
});

describe('argent reçu par numéro', () => {
  it('le destinataire voit l’envoi dans son historique (reçu), une fois arrivé ; son numéro reste visible pour l’expéditeur', async () => {
    const id = await send(2_500, { msisdn: bob.user.phone });
    const list = async (u: { token: string }) => json(await t.app.inject({ method: 'GET', url: '/v1/transfers', headers: auth(u.token) })).items as Array<Record<string, unknown>>;

    // Pas encore arrivé : rien chez Bob.
    expect((await list(bob)).some((x) => x.id === id)).toBe(false);
    await settle('mock', id, 'collect', 'SUCCEEDED');
    await settle('mock', id, 'payout', 'SUCCEEDED');

    const got = (await list(bob)).find((x) => x.id === id)!;
    expect(got).toMatchObject({ incoming: true, status: 'COMPLETED', amount: 2_500, recipientMsisdn: bob.user.phone });
    expect((got.payer as { name: string }).name).toBe('Alice Ndi');

    // Alice a tapé le numéro : elle le voit en clair (pas masqué comme pour un envoi par pseudo).
    const mine = (await list(alice)).find((x) => x.id === id)!;
    expect(mine).toMatchObject({ incoming: false, recipientMsisdn: bob.user.phone });
  });
});
