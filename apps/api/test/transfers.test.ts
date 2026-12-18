import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { ledgerEntries, providerOperations, quotes, transferEvents, transfers } from '../src/db/schema.js';
import { ACCOUNTS, ledgerSummary } from '../src/modules/transfers/ledger.js';
import { auth, deliver, getTransfer, json, key, login, makeApp, PIN, postTransfer, quote, type TestApp } from './helpers.js';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

let phoneSeq = 100;
const nextPhone = () => `+228900${String(phoneSeq++).padStart(5, '0')}`;

/** Logs in a fresh user and creates a transfer TMONEY -> FLOOZ. */
async function startTransfer(app: TestApp, amount = 10_000) {
  const user = await login(app.app, nextPhone());
  const q = await quote(app.app, user.token, { amount });
  const res = await postTransfer(app.app, user.token, { quoteId: q.quoteId, sourceMsisdn: user.user.phone, pin: PIN }, key());
  expect(res.statusCode).toBe(201);
  return { user, q, transfer: json(res) };
}

async function settle(app: TestApp, provider: string, transferId: string, op: 'collect' | 'payout', status: 'SUCCEEDED' | 'FAILED', index = -1) {
  const ops = app.mock(provider).findByTransfer(transferId, op);
  const target = ops.at(index);
  if (!target) throw new Error(`no ${op} op on ${provider}`);
  const res = await deliver(app.app, provider, app.mock(provider).settle(target.providerRef, status));
  expect(res.statusCode).toBe(200);
  return res;
}

async function expectBalancedLedger(app: TestApp, transferId: string) {
  const s = await ledgerSummary(app.ctx.db, transferId);
  expect(s.balanced).toBe(true);
  expect(s.byAccount[ACCOUNTS.customerFunds] ?? 0).toBe(0); // nothing owed anymore
  return s;
}

describe('quotes', () => {
  it('computes fees, enforces limits and network/prefix consistency', async () => {
    t = await makeApp();
    const { token } = await login(t.app, nextPhone());
    const q = await quote(t.app, token, { amount: 10_000 });
    expect(q).toMatchObject({ amount: 10_000, fee: 750, total: 10_750, receive: 10_000, currency: 'XOF' });
    expect(new Date(q.expiresAt).getTime() - Date.now()).toBeGreaterThan(4 * 60 * 1000);

    const low = await t.app.inject({ method: 'POST', url: '/v1/quotes', headers: auth(token), payload: { amount: 50, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: '+22896000001' } });
    expect(json(low).error.code).toBe('AMOUNT_TOO_LOW');
    const high = await t.app.inject({ method: 'POST', url: '/v1/quotes', headers: auth(token), payload: { amount: 600_000, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: '+22896000001' } });
    expect(json(high).error.code).toBe('AMOUNT_TOO_HIGH');
    const mismatch = await t.app.inject({ method: 'POST', url: '/v1/quotes', headers: auth(token), payload: { amount: 1000, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: '+22890111111' } });
    expect(json(mismatch).error.code).toBe('NETWORK_MISMATCH');
    const decimal = await t.app.inject({ method: 'POST', url: '/v1/quotes', headers: auth(token), payload: { amount: 100.5, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: '+22896000001' } });
    expect(json(decimal).error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects expired quotes, wrong PIN, unlinked source, missing Idempotency-Key', async () => {
    t = await makeApp();
    const user = await login(t.app, nextPhone());
    const q = await quote(t.app, user.token);
    const body = { quoteId: q.quoteId, sourceMsisdn: user.user.phone, pin: PIN };

    const noKey = await t.app.inject({ method: 'POST', url: '/v1/transfers', headers: auth(user.token), payload: body });
    expect(json(noKey).error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const badPin = await postTransfer(t.app, user.token, { ...body, pin: '9999' }, key());
    expect(badPin.statusCode).toBe(401);
    expect(json(badPin).error.code).toBe('INVALID_PIN');

    const unlinked = await postTransfer(t.app, user.token, { ...body, sourceMsisdn: '+22891234567' }, key());
    expect(json(unlinked).error.code).toBe('SOURCE_NOT_LINKED');

    await t.ctx.db.update(quotes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(quotes.id, q.quoteId));
    const expired = await postTransfer(t.app, user.token, body, key());
    expect(json(expired).error.code).toBe('QUOTE_EXPIRED');
    const rows = await t.ctx.db.select().from(transfers).where(eq(transfers.quoteId, q.quoteId));
    expect(rows).toHaveLength(0);
  });
});

describe('transfer happy path', () => {
  it('collect -> webhook -> payout -> webhook -> COMPLETED with balanced ledger and full timeline', async () => {
    t = await makeApp();
    const { user, transfer } = await startTransfer(t);
    expect(transfer).toMatchObject({ status: 'PENDING_COLLECTION', amount: 10_000, fee: 750, total: 10_750, from: 'TMONEY', to: 'FLOOZ' });
    expect(transfer.paymentUrl).toMatch(/^https:\/\/mock\.invalid\/checkout\//);

    const collectOp = t.mock().findByTransfer(transfer.id, 'collect')[0]!;
    expect(collectOp.request).toMatchObject({ amount: 10_750, msisdn: user.user.phone, network: 'TMONEY' });

    await settle(t, 'mock', transfer.id, 'collect', 'SUCCEEDED');
    let cur = await getTransfer(t.app, user.token, transfer.id);
    expect(cur.status).toBe('PAYOUT_PENDING');
    const payoutOp = t.mock().findByTransfer(transfer.id, 'payout')[0]!;
    expect(payoutOp.request).toMatchObject({ amount: 10_000, msisdn: '+22896000001', network: 'FLOOZ' });

    await settle(t, 'mock', transfer.id, 'payout', 'SUCCEEDED');
    cur = await getTransfer(t.app, user.token, transfer.id);
    expect(cur.status).toBe('COMPLETED');
    expect(cur.paymentUrl).toBeNull();
    expect(cur.events.map((e: { status: string }) => e.status)).toEqual(['PENDING_COLLECTION', 'COLLECTED', 'PAYOUT_PENDING', 'COMPLETED']);

    const s = await expectBalancedLedger(t, transfer.id);
    expect(s.byAccount[ACCOUNTS.feeRevenue]).toBe(-750);
    expect(s.byAccount[ACCOUNTS.providerClearing('mock')]).toBe(10_750 - 10_000);
    expect(s.debits).toBe(10_750 + 10_000 + 750);

    const list = json(await t.app.inject({ method: 'GET', url: '/v1/transfers?limit=5', headers: auth(user.token) }));
    expect(list.items[0].id).toBe(transfer.id);
    const contacts = json(await t.app.inject({ method: 'GET', url: '/v1/contacts/recent', headers: auth(user.token) }));
    expect(contacts.contacts[0]).toMatchObject({ msisdn: '+22896000001', network: 'FLOOZ' });

    // Another user cannot read it.
    const other = await login(t.app, nextPhone());
    expect((await t.app.inject({ method: 'GET', url: `/v1/transfers/${transfer.id}`, headers: auth(other.token) })).statusCode).toBe(404);
  });

  it('ignores the status claimed in the webhook body (re-fetches from provider)', async () => {
    t = await makeApp();
    const { user, transfer } = await startTransfer(t);
    const op = t.mock().findByTransfer(transfer.id, 'collect')[0]!;
    // Signed webhook, but the provider still reports PENDING.
    const res = await deliver(t.app, 'mock', t.mock().buildWebhook(op.providerRef));
    expect(res.statusCode).toBe(200);
    expect((await getTransfer(t.app, user.token, transfer.id)).status).toBe('PENDING_COLLECTION');
  });

  it('marks the transfer FAILED when the payer cancels the collection', async () => {
    t = await makeApp();
    const { user, transfer } = await startTransfer(t);
    await settle(t, 'mock', transfer.id, 'collect', 'FAILED');
    const cur = await getTransfer(t.app, user.token, transfer.id);
    expect(cur.status).toBe('FAILED');
    expect(cur.failureReason).toBe('COLLECTION_FAILED');
    expect(t.mock().findByTransfer(transfer.id, 'payout')).toHaveLength(0);
    const s = await ledgerSummary(t.ctx.db, transfer.id);
    expect(s.entries).toHaveLength(0);
  });
});

describe('idempotency', () => {
  it('same key + same body returns the same transfer; different body -> 409', async () => {
    t = await makeApp();
    const user = await login(t.app, nextPhone());
    const q = await quote(t.app, user.token);
    const k = key();
    const body = { quoteId: q.quoteId, sourceMsisdn: user.user.phone, pin: PIN };
    const r1 = await postTransfer(t.app, user.token, body, k);
    const r2 = await postTransfer(t.app, user.token, body, k);
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(200);
    expect(r2.headers['idempotent-replayed']).toBe('true');
    expect(json(r2).id).toBe(json(r1).id);
    expect(t.mock().calls.collect).toBe(1);

    const q2 = await quote(t.app, user.token, { amount: 2000 });
    const r3 = await postTransfer(t.app, user.token, { ...body, quoteId: q2.quoteId }, k);
    expect(r3.statusCode).toBe(409);
    expect(json(r3).error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    // Same quote with a NEW key is refused (a quote is single-use).
    const r4 = await postTransfer(t.app, user.token, body, key());
    expect(json(r4).error.code).toBe('QUOTE_ALREADY_USED');
  });

  it('concurrent requests with the same key create exactly one transfer and one collection', async () => {
    t = await makeApp();
    const user = await login(t.app, nextPhone());
    const q = await quote(t.app, user.token);
    const k = key();
    const body = { quoteId: q.quoteId, sourceMsisdn: user.user.phone, pin: PIN };
    const results = await Promise.all(Array.from({ length: 5 }, () => postTransfer(t!.app, user.token, body, k)));
    for (const r of results) expect([200, 201]).toContain(r.statusCode);
    expect(new Set(results.map((r) => json(r).id)).size).toBe(1);
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    const rows = await t.ctx.db.select().from(transfers).where(eq(transfers.quoteId, q.quoteId));
    expect(rows).toHaveLength(1);
    expect(t.mock().calls.collect).toBe(1);
  });
});

describe('provider failover', () => {
  it('fails over to the next provider when the primary is down, and records the provider per leg', async () => {
    t = await makeApp({ PROVIDERS: 'mock,mockb' });
    t.mock('mock').behavior.collect = 'down';
    t.mock('mock').behavior.payout = 'down';
    const { user, transfer } = await startTransfer(t);
    expect(transfer.status).toBe('PENDING_COLLECTION');
    expect(t.mock('mockb').findByTransfer(transfer.id, 'collect')).toHaveLength(1);

    await settle(t, 'mockb', transfer.id, 'collect', 'SUCCEEDED');
    await settle(t, 'mockb', transfer.id, 'payout', 'SUCCEEDED');
    expect((await getTransfer(t.app, user.token, transfer.id)).status).toBe('COMPLETED');

    const legs = await t.ctx.db.select().from(providerOperations).where(eq(providerOperations.transferId, transfer.id));
    const summary = legs.map((l) => `${l.kind}:${l.provider}:${l.status}`).sort();
    expect(summary).toEqual(['COLLECT:mock:FAILED', 'COLLECT:mockb:SUCCEEDED', 'PAYOUT:mock:FAILED', 'PAYOUT:mockb:SUCCEEDED']);
    await expectBalancedLedger(t, transfer.id);

    // Breaker: repeated failures open the primary's circuit; health reports it.
    const health = json(await t.app.inject({ method: 'GET', url: '/v1/health' }));
    expect(health.providers.find((p: { name: string }) => p.name === 'mock').state).toBe('open');
    const callsBefore = t.mock('mock').calls.collect;
    await startTransfer(t);
    expect(t.mock('mock').calls.collect).toBe(callsBefore); // skipped while open
  });

  it('ambiguous payout (timeout after send) never fails over until confirmed failed', async () => {
    t = await makeApp({ PROVIDERS: 'mock,mockb' });
    const { user, transfer } = await startTransfer(t);
    t.mock('mock').behavior.payout = 'timeout_after';
    await settle(t, 'mock', transfer.id, 'collect', 'SUCCEEDED');

    let legs = await t.ctx.db
      .select()
      .from(providerOperations)
      .where(and(eq(providerOperations.transferId, transfer.id), eq(providerOperations.kind, 'PAYOUT')));
    expect(legs.map((l) => `${l.provider}:${l.status}`)).toEqual(['mock:UNKNOWN']);
    expect(t.mock('mockb').calls.payout).toBe(0);

    // Reconciler: provider says still pending -> still no failover.
    await t.ctx.processor.reconcileAll(-1000);
    expect(t.mock('mockb').calls.payout).toBe(0);
    expect((await getTransfer(t.app, user.token, transfer.id)).status).toBe('PAYOUT_PENDING');

    // Provider confirms failure -> now (and only now) the next provider is used.
    t.mock('mock').settle(t.mock('mock').findByTransfer(transfer.id, 'payout')[0]!.providerRef, 'FAILED');
    await t.ctx.processor.reconcileAll(-1000);
    expect(t.mock('mockb').calls.payout).toBe(1);
    await settle(t, 'mockb', transfer.id, 'payout', 'SUCCEEDED');
    expect((await getTransfer(t.app, user.token, transfer.id)).status).toBe('COMPLETED');
    legs = await t.ctx.db.select().from(providerOperations).where(eq(providerOperations.transferId, transfer.id));
    expect(legs.filter((l) => l.kind === 'PAYOUT' && l.status === 'SUCCEEDED')).toHaveLength(1);
    await expectBalancedLedger(t, transfer.id);
  });

  it('payout failing on every provider -> automatic refund to the source number', async () => {
    t = await makeApp({ PROVIDERS: 'mock,mockb' });
    const { user, transfer } = await startTransfer(t);
    await settle(t, 'mock', transfer.id, 'collect', 'SUCCEEDED');
    await settle(t, 'mock', transfer.id, 'payout', 'FAILED');
    expect((await getTransfer(t.app, user.token, transfer.id)).status).toBe('PAYOUT_PENDING');
    await settle(t, 'mockb', transfer.id, 'payout', 'FAILED');

    let cur = await getTransfer(t.app, user.token, transfer.id);
    expect(cur.status).toBe('REFUNDING');
    // Refund goes back to the payer, full amount incl. fee, via a provider supporting the source network.
    const refundOp = t.mock('mock').findByTransfer(transfer.id, 'payout').find((o) => o.request.msisdn === user.user.phone)!;
    expect(refundOp.request).toMatchObject({ amount: 10_750, network: 'TMONEY' });
    await deliver(t.app, 'mock', t.mock('mock').settle(refundOp.providerRef, 'SUCCEEDED'));

    cur = await getTransfer(t.app, user.token, transfer.id);
    expect(cur.status).toBe('REFUNDED');
    expect(cur.failureReason).toBe('PAYOUT_FAILED');
    expect(cur.events.map((e: { status: string }) => e.status)).toContain('REFUNDING');
    const s = await expectBalancedLedger(t, transfer.id);
    expect(s.entries.filter((e) => e.kind === 'PAYOUT' || e.kind === 'FEE')).toHaveLength(0);
    expect(s.entries.filter((e) => e.kind === 'REFUND')).toHaveLength(2);
  });
});

describe('webhook safety', () => {
  it('duplicate and concurrent webhooks never double-pay', async () => {
    t = await makeApp();
    const { user, transfer } = await startTransfer(t);
    const mock = t.mock();
    const collect = mock.findByTransfer(transfer.id, 'collect')[0]!;
    mock.settle(collect.providerRef, 'SUCCEEDED');
    const hooks = Array.from({ length: 5 }, () => mock.buildWebhook(collect.providerRef));
    const results = await Promise.all([...hooks, hooks[0]!].map((h) => deliver(t!.app, 'mock', h)));
    for (const r of results) expect(r.statusCode).toBe(200);
    expect(results.some((r) => json(r).duplicate === true)).toBe(true);
    expect(mock.findByTransfer(transfer.id, 'payout')).toHaveLength(1);
    expect(mock.calls.payout).toBe(1);

    const payout = mock.findByTransfer(transfer.id, 'payout')[0]!;
    mock.settle(payout.providerRef, 'SUCCEEDED');
    await Promise.all(Array.from({ length: 4 }, () => deliver(t!.app, 'mock', mock.buildWebhook(payout.providerRef))));
    // Direct concurrent calls to the processor as well (bypassing webhook dedup).
    await Promise.all([t.ctx.processor.reconcileAll(-1000), t.ctx.processor.reconcileAll(-1000)]);

    expect((await getTransfer(t.app, user.token, transfer.id)).status).toBe('COMPLETED');
    expect(mock.calls.payout).toBe(1);
    const payoutLines = await t.ctx.db
      .select()
      .from(ledgerEntries)
      .where(and(eq(ledgerEntries.transferId, transfer.id), eq(ledgerEntries.kind, 'PAYOUT')));
    expect(payoutLines).toHaveLength(2);
    const completedEvents = await t.ctx.db
      .select()
      .from(transferEvents)
      .where(and(eq(transferEvents.transferId, transfer.id), eq(transferEvents.toStatus, 'COMPLETED')));
    expect(completedEvents.filter((e) => e.fromStatus !== 'COMPLETED')).toHaveLength(1);
    await expectBalancedLedger(t, transfer.id);
  });

  it('rejects bad signatures, tampered bodies, stale timestamps and unknown providers', async () => {
    t = await makeApp();
    const { user, transfer } = await startTransfer(t);
    const mock = t.mock();
    const op = mock.findByTransfer(transfer.id, 'collect')[0]!;
    const hook = mock.settle(op.providerRef, 'SUCCEEDED');

    const badSig = await deliver(t.app, 'mock', { ...hook, headers: { ...hook.headers, 'x-mock-signature': 'a'.repeat(64) } });
    expect(badSig.statusCode).toBe(401);
    expect(json(badSig).error.code).toBe('INVALID_SIGNATURE');
    const noSig = await t.app.inject({ method: 'POST', url: '/v1/webhooks/mock', payload: hook.payload, headers: { 'content-type': 'application/json' } });
    expect(noSig.statusCode).toBe(401);
    const tampered = await deliver(t.app, 'mock', { ...hook, payload: hook.payload.replace('"status":"SUCCEEDED"', '"status":"FAILED" ') });
    expect(tampered.statusCode).toBe(401);
    const stale = await deliver(t.app, 'mock', mock.buildWebhook(op.providerRef, { timestamp: Date.now() - 10 * 60 * 1000 }));
    expect(json(stale).error.code).toBe('STALE_WEBHOOK');
    const unknown = await t.app.inject({ method: 'POST', url: '/v1/webhooks/evil', payload: hook.payload, headers: hook.headers });
    expect(unknown.statusCode).toBe(404);

    expect((await getTransfer(t.app, user.token, transfer.id)).status).toBe('PENDING_COLLECTION');
    expect((await deliver(t.app, 'mock', hook)).statusCode).toBe(200);
    expect((await getTransfer(t.app, user.token, transfer.id)).status).toBe('PAYOUT_PENDING');
  });
});

describe('daily limit', () => {
  it('refuses transfers above the daily cap', async () => {
    t = await makeApp();
    const user = await login(t.app, nextPhone());
    for (let i = 0; i < 3; i++) {
      const q = await quote(t.app, user.token, { amount: 500_000 });
      const r = await postTransfer(t.app, user.token, { quoteId: q.quoteId, sourceMsisdn: user.user.phone, pin: PIN }, key());
      expect(r.statusCode).toBe(201);
    }
    const r = await t.app.inject({ method: 'POST', url: '/v1/quotes', headers: auth(user.token), payload: { amount: 500_000, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: '+22896000001' } });
    expect(r.statusCode).toBe(422);
    expect(json(r).error.code).toBe('DAILY_LIMIT_EXCEEDED');
  });
});

describe('agrégateur en maintenance', () => {
  it('un versement « momentanément indisponible » attend et réessaie, sans rembourser', async () => {
    const app = await makeApp();
    try {
      const { user, transfer } = await startTransfer(app);
      app.mock('mock').behavior.payout = 'maintenance';
      await settle(app, 'mock', transfer.id, 'collect', 'SUCCEEDED');

      // Encaissé, versement refusé pour maintenance : on reste en attente, pas de remboursement.
      let got = await getTransfer(app.app, user.token, transfer.id);
      expect(got.status).toBe('PAYOUT_PENDING');
      expect(got.events.some((e: { note: string | null }) => e.note?.includes('momentanément indisponible'))).toBe(true);
      await app.ctx.processor.reconcileAll(-1000);
      expect((await getTransfer(app.app, user.token, transfer.id)).status).toBe('PAYOUT_PENDING'); // trop tôt pour réessayer

      // Le service revient ; après le délai, le réconciliateur relance le versement.
      app.mock('mock').behavior.payout = 'ok';
      await app.ctx.db.update(providerOperations).set({ updatedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(providerOperations.transferId, transfer.id));
      await app.ctx.processor.reconcileAll(-1000);
      await settle(app, 'mock', transfer.id, 'payout', 'SUCCEEDED');
      got = await getTransfer(app.app, user.token, transfer.id);
      expect(got.status).toBe('COMPLETED');
      await expectBalancedLedger(app, transfer.id);
    } finally {
      await app.close();
    }
  });
});
