import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BALANCE_LIMITS, FEES_CONFIG } from '../src/config/fees.js';
import { balances, ledgerEntries, notificationOutbox, providerOperations } from '../src/db/schema.js';
import { previewBalanceOp } from '../src/modules/balance/service.js';
import { buildContent } from '../src/modules/notifications/messages.js';
import { accountBalance, ACCOUNTS, ledgerSummary } from '../src/modules/transfers/ledger.js';
import { auth, deliver, getTransfer, json, key, login, makeApp, PIN, type TestApp } from './helpers.js';

let t: TestApp;
let seq = 100;
const nextPhone = () => `+228901${String(seq++).padStart(5, '0')}`; // T-Money

beforeAll(async () => {
  t = await makeApp({ ENABLE_INTERNAL_BALANCE: 'true' });
});
afterAll(async () => {
  await t.close();
});

type User = Awaited<ReturnType<typeof login>>;
const post = (u: User, url: string, payload: unknown, idem: string | null = key()) =>
  t.app.inject({ method: 'POST', url, headers: { ...auth(u.token), ...(idem ? { 'idempotency-key': idem } : {}) }, payload: payload as object });
const get = (u: User, url: string) => t.app.inject({ method: 'GET', url, headers: auth(u.token) });
const balanceOf = async (u: User) => json(await get(u, '/v1/wallet')).balance as number;

async function settle(transferId: string, op: 'collect' | 'payout', status: 'SUCCEEDED' | 'FAILED') {
  const target = t.mock().findByTransfer(transferId, op).at(-1);
  if (!target) throw new Error(`no ${op} op`);
  const hook = t.mock().settle(target.providerRef, status);
  expect((await deliver(t.app, 'mock', hook)).statusCode).toBe(200);
  return hook;
}

/** Recharge confirmée : l'utilisateur a `amount` sur son solde. */
async function funded(amount: number) {
  const u = await login(t.app, nextPhone());
  const r = await post(u, '/v1/wallet/recharge', { amount, network: 'TMONEY', sourceMsisdn: u.user.phone });
  expect(r.statusCode).toBe(201);
  await settle(json(r).transfer.id, 'collect', 'SUCCEEDED');
  expect(await balanceOf(u)).toBe(amount);
  return u;
}

/** Le solde en cache doit toujours égaler le compte du grand livre. */
async function expectLedgerMatches(u: User) {
  const [b] = await t.ctx.db.select().from(balances).where(eq(balances.userId, u.user.id));
  expect(await accountBalance(t.ctx.db, ACCOUNTS.balance(u.user.id))).toBe(b!.balance);
}

describe('frais du portefeuille', () => {
  it('recharge 3,5 % (min 25), envoi interne 1 % (min 25), retrait 3,5 % + 50 : arrondis au franc supérieur', () => {
    expect(previewBalanceOp('recharge', 200)).toMatchObject({ fee: 25, total: 225, receive: 200 }); // 7 < 25
    expect(previewBalanceOp('recharge', 1_000).fee).toBe(35);
    expect(previewBalanceOp('recharge', 10_001).fee).toBe(351); // 350,035 -> 351
    expect(previewBalanceOp('internal', 100)).toMatchObject({ fee: 25, total: 125 });
    expect(previewBalanceOp('internal', 5_000).fee).toBe(50);
    expect(previewBalanceOp('internal', 10_050).fee).toBe(101); // 100,5 -> 101
    expect(previewBalanceOp('withdrawal', 200)).toMatchObject({ fee: 57, total: 257, receive: 200 }); // 7 + 50
    expect(previewBalanceOp('withdrawal', 10_000).fee).toBe(400);
    expect(previewBalanceOp('withdrawal', 500_000).fee).toBe(17_550); // pas de plafond
    expect(FEES_CONFIG.bridge.fixedFee).toBe(50); // le pont direct n'a pas bougé
  });

  it('montants minimum : recharge 200, envoi interne 100, retrait 200', () => {
    expect(BALANCE_LIMITS.recharge.min).toBe(200);
    expect(() => previewBalanceOp('recharge', 199)).toThrow(/minimum/);
    expect(() => previewBalanceOp('internal', 99)).toThrow(/minimum/);
    expect(() => previewBalanceOp('withdrawal', 199)).toThrow(/minimum/);
    expect(() => previewBalanceOp('internal', 500_001)).toThrow(/maximum/);
  });
});

describe('interrupteur ENABLE_INTERNAL_BALANCE', () => {
  it('désactivé : routes du portefeuille en 404 FEATURE_DISABLED, le pont direct fonctionne', async () => {
    const off = await makeApp({ ENABLE_INTERNAL_BALANCE: 'false' });
    try {
      const u = await login(off.app, nextPhone());
      expect(json(await off.app.inject({ method: 'GET', url: '/v1/features' })).internalBalance).toBe(false);
      const r = await off.app.inject({ method: 'GET', url: '/v1/wallet', headers: auth(u.token) });
      expect(r.statusCode).toBe(404);
      expect(json(r).error.code).toBe('FEATURE_DISABLED');
      const q = await off.app.inject({ method: 'POST', url: '/v1/quotes', headers: auth(u.token), payload: { amount: 1_000, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: '+22896000001' } });
      expect(q.statusCode).toBe(201);
    } finally {
      await off.close();
    }
  });
});

describe('recharge', () => {
  it('payée via l’agrégateur : le solde reçoit exactement le montant, les frais vont à ViraChap', async () => {
    const u = await login(t.app, nextPhone());
    expect(json(await get(u, '/v1/wallet'))).toMatchObject({ balance: 0, currency: 'XOF', status: 'ACTIVE', transactions: [] });

    const r = await post(u, '/v1/wallet/recharge', { amount: 10_000, network: 'TMONEY', sourceMsisdn: u.user.phone });
    expect(r.statusCode).toBe(201);
    const { transaction, transfer } = json(r);
    expect(transaction).toMatchObject({ type: 'RECHARGE', status: 'PENDING', direction: 'IN', amount: 10_000, fee: 350, total: 10_350 });
    expect(transaction.reference).toMatch(/^VC-\d{6}-[A-Z2-9]{6}$/);
    expect(transfer).toMatchObject({ type: 'RECHARGE', status: 'PENDING_COLLECTION', total: 10_350 });
    expect(t.mock().findByTransfer(transfer.id, 'collect')[0]!.request.amount).toBe(10_350); // le client paie montant + frais
    expect(await balanceOf(u)).toBe(0); // rien avant confirmation

    await settle(transfer.id, 'collect', 'SUCCEEDED');
    expect(await balanceOf(u)).toBe(10_000);
    expect((await getTransfer(t.app, u.token, transfer.id)).status).toBe('COMPLETED');
    expect(t.mock().findByTransfer(transfer.id, 'payout')).toHaveLength(0); // pas de versement
    const tx = json(await get(u, `/v1/wallet/transactions/${transaction.id}`));
    expect(tx).toMatchObject({ status: 'COMPLETED', externalProviderRef: expect.stringContaining('mock_collect_') });

    const s = await ledgerSummary(t.ctx.db, transfer.id);
    expect(s.balanced).toBe(true);
    expect(s.byAccount[ACCOUNTS.customerFunds] ?? 0).toBe(0);
    expect(s.byAccount[ACCOUNTS.feeRevenue]).toBe(-350);
    await expectLedgerMatches(u);
  });

  it('webhook de confirmation reçu deux fois (et réconciliation) : crédité une seule fois', async () => {
    const u = await login(t.app, nextPhone());
    const r = json(await post(u, '/v1/wallet/recharge', { amount: 2_000, network: 'TMONEY', sourceMsisdn: u.user.phone }));
    const hook = await settle(r.transfer.id, 'collect', 'SUCCEEDED');
    expect((await deliver(t.app, 'mock', hook)).statusCode).toBe(200);
    expect((await deliver(t.app, 'mock', hook)).statusCode).toBe(200);
    await t.ctx.processor.reconcileAll(-1000);
    expect(await balanceOf(u)).toBe(2_000);
    const credits = await t.ctx.db.select().from(ledgerEntries).where(eq(ledgerEntries.account, ACCOUNTS.balance(u.user.id)));
    expect(credits).toHaveLength(1);
    await expectLedgerMatches(u);
  });

  it('même clé d’idempotence : la même recharge est renvoyée, pas une seconde', async () => {
    const u = await login(t.app, nextPhone());
    const k = key();
    const body = { amount: 1_000, network: 'TMONEY', sourceMsisdn: u.user.phone };
    const a = await post(u, '/v1/wallet/recharge', body, k);
    const b = await post(u, '/v1/wallet/recharge', body, k);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(200);
    expect(json(b).transaction.id).toBe(json(a).transaction.id);
    expect((await post(u, '/v1/wallet/recharge', { ...body, amount: 2_000 }, k)).statusCode).toBe(409);
  });

  it('paiement refusé : rien n’est crédité, l’opération est en échec', async () => {
    const u = await login(t.app, nextPhone());
    const r = json(await post(u, '/v1/wallet/recharge', { amount: 1_000, network: 'TMONEY', sourceMsisdn: u.user.phone }));
    await settle(r.transfer.id, 'collect', 'FAILED');
    expect(await balanceOf(u)).toBe(0);
    expect(json(await get(u, `/v1/wallet/transactions/${r.transaction.id}`)).status).toBe('FAILED');
  });

  it('refuse un numéro source qui n’est pas lié au compte, et un montant sous 200 FCFA', async () => {
    const u = await login(t.app, nextPhone());
    expect(json(await post(u, '/v1/wallet/recharge', { amount: 1_000, network: 'TMONEY', sourceMsisdn: '+22890999888' })).error.code).toBe('SOURCE_NOT_LINKED');
    expect(json(await post(u, '/v1/wallet/recharge', { amount: 150, network: 'TMONEY', sourceMsisdn: u.user.phone })).error.code).toBe('AMOUNT_TOO_LOW');
  });
});

describe('envoi interne', () => {
  it('instantané : l’expéditeur paie montant + 1 %, le destinataire reçoit le montant, ViraChap les frais', async () => {
    const a = await funded(10_000);
    const b = await login(t.app, nextPhone());
    await t.app.inject({ method: 'PATCH', url: '/v1/me', headers: auth(a.token), payload: { displayName: 'Ama Kodjo' } });

    const preview = json(await post(a, '/v1/wallet/transfer/preview', { amount: 5_000, recipient: b.user.phone }, null));
    expect(preview).toMatchObject({ amount: 5_000, fee: 50, total: 5_050, receive: 5_000, recipient: { found: true, self: false } });

    const r = await post(a, '/v1/wallet/transfer', { amount: 5_000, recipient: b.user.phone, pin: PIN, note: 'Loyer' });
    expect(r.statusCode).toBe(201);
    expect(json(r)).toMatchObject({ balance: 4_950, transaction: { type: 'INTERNAL_TRANSFER', status: 'COMPLETED', direction: 'OUT', amount: 5_000, fee: 50, total: 5_050, note: 'Loyer' } });
    expect(await balanceOf(a)).toBe(4_950);
    expect(await balanceOf(b)).toBe(5_000);

    // Chez le destinataire : reçu, sans frais, avec le nom de l'expéditeur, et une notification.
    const seen = json(await get(b, '/v1/wallet')).transactions[0];
    expect(seen).toMatchObject({ direction: 'IN', amount: 5_000, fee: 0, total: 5_000, counterparty: { displayName: 'Ama Kodjo' } });
    const notif = await t.ctx.db.select().from(notificationOutbox).where(eq(notificationOutbox.userId, b.user.id));
    expect(notif.map((n) => n.event)).toContain('BALANCE_RECEIVED');

    // Grand livre : chaque solde égale son compte ; le journal de l'opération est équilibré.
    await expectLedgerMatches(a);
    await expectLedgerMatches(b);
    const lines = await t.ctx.db.select().from(ledgerEntries).where(eq(ledgerEntries.balanceTxId, json(r).transaction.id));
    const net = lines.reduce((s, l) => s + (l.direction === 'DEBIT' ? l.amount : -l.amount), 0);
    expect(lines).toHaveLength(4);
    expect(net).toBe(0);
  });

  it('par pseudo aussi', async () => {
    const a = await funded(1_000);
    const b = await login(t.app, nextPhone());
    await t.app.inject({ method: 'PATCH', url: '/v1/me', headers: auth(b.token), payload: { username: `kossi${seq}` } });
    const r = await post(a, '/v1/wallet/transfer', { amount: 300, recipient: `@kossi${seq}`, pin: PIN });
    expect(r.statusCode).toBe(201);
    expect(await balanceOf(b)).toBe(300);
  });

  it('refuse : solde insuffisant, envoi à soi-même, destinataire inconnu, mauvais PIN', async () => {
    const a = await funded(1_000);
    const b = await login(t.app, nextPhone());
    const insufficient = await post(a, '/v1/wallet/transfer', { amount: 990, recipient: b.user.phone, pin: PIN });
    expect(insufficient.statusCode).toBe(422);
    expect(json(insufficient).error).toMatchObject({ code: 'INSUFFICIENT_BALANCE', details: { balance: 1_000, required: 1_015 } });
    expect(json(await post(a, '/v1/wallet/transfer', { amount: 100, recipient: a.user.phone, pin: PIN })).error.code).toBe('SELF_TRANSFER');
    const unknown = await post(a, '/v1/wallet/transfer', { amount: 100, recipient: '+22890999777', pin: PIN });
    expect(unknown.statusCode).toBe(404);
    expect(json(unknown).error.code).toBe('RECIPIENT_NOT_FOUND');
    expect((await post(a, '/v1/wallet/transfer', { amount: 100, recipient: b.user.phone, pin: '0000' })).statusCode).toBeGreaterThanOrEqual(400);
    expect(await balanceOf(a)).toBe(1_000);
    expect(await balanceOf(b)).toBe(0);
  });

  it('rejeu avec la même clé : un seul débit ; clé réutilisée pour autre chose : 409', async () => {
    const a = await funded(2_000);
    const b = await login(t.app, nextPhone());
    const k = key();
    const body = { amount: 500, recipient: b.user.phone, pin: PIN };
    expect((await post(a, '/v1/wallet/transfer', body, k)).statusCode).toBe(201);
    const again = await post(a, '/v1/wallet/transfer', body, k);
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(await balanceOf(a)).toBe(2_000 - 525);
    expect((await post(a, '/v1/wallet/transfer', { ...body, amount: 600 }, k)).statusCode).toBe(409);
  });

  it('deux envois simultanés sur le même solde : jamais de double dépense, jamais de solde négatif', async () => {
    const a = await funded(5_000);
    const b = await login(t.app, nextPhone());
    const c = await login(t.app, nextPhone());
    const [r1, r2] = await Promise.all([
      post(a, '/v1/wallet/transfer', { amount: 3_000, recipient: b.user.phone, pin: PIN }),
      post(a, '/v1/wallet/transfer', { amount: 3_000, recipient: c.user.phone, pin: PIN }),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 422]);
    expect(await balanceOf(a)).toBe(5_000 - 3_030);
    expect((await balanceOf(b)) + (await balanceOf(c))).toBe(3_000);
    await expectLedgerMatches(a);
  });

  it('la base refuse elle-même un solde négatif (contrainte CHECK)', async () => {
    const a = await login(t.app, nextPhone());
    await expect(t.ctx.db.update(balances).set({ balance: -1 }).where(eq(balances.userId, a.user.id))).rejects.toThrow();
  });
});

describe('retrait', () => {
  it('le solde est débité avant le versement ; versement confirmé : le destinataire reçoit le montant', async () => {
    const u = await funded(5_000);
    expect(json(await post(u, '/v1/wallet/withdraw/preview', { amount: 1_000 }, null))).toMatchObject({ fee: 85, total: 1_085, receive: 1_000 });
    t.mock().behavior.payout = 'ok';
    const r = await post(u, '/v1/wallet/withdraw', { amount: 1_000, network: 'FLOOZ', msisdn: '+22896001234', pin: PIN });
    expect(r.statusCode).toBe(201);
    const { transaction, transfer, balance } = json(r);
    expect(balance).toBe(3_915); // réservé tout de suite
    expect(transaction).toMatchObject({ type: 'WITHDRAWAL', status: 'PENDING', direction: 'OUT', total: 1_085, msisdn: '+22896001234' });
    expect(transfer).toMatchObject({ type: 'WITHDRAWAL', status: 'PAYOUT_PENDING' });
    expect(t.mock().findByTransfer(transfer.id, 'collect')).toHaveLength(0); // pas d'encaissement
    expect(t.mock().findByTransfer(transfer.id, 'payout')[0]!.request).toMatchObject({ amount: 1_000, msisdn: '+22896001234', network: 'FLOOZ' });

    await settle(transfer.id, 'payout', 'SUCCEEDED');
    expect(json(await get(u, `/v1/wallet/transactions/${transaction.id}`)).status).toBe('COMPLETED');
    expect(await balanceOf(u)).toBe(3_915);
    const s = await ledgerSummary(t.ctx.db, transfer.id);
    expect(s.balanced).toBe(true);
    expect(s.byAccount[ACCOUNTS.customerFunds] ?? 0).toBe(0);
    await expectLedgerMatches(u);
  });

  it('versement refusé partout : tout est remis sur le solde (frais compris), aucun remboursement chez l’agrégateur', async () => {
    const u = await funded(2_000);
    t.mock().behavior.payout = 'reject';
    try {
      const r = json(await post(u, '/v1/wallet/withdraw', { amount: 1_000, network: 'FLOOZ', msisdn: '+22896001235', pin: PIN }));
      expect(await balanceOf(u)).toBe(2_000);
      expect(json(await get(u, `/v1/wallet/transactions/${r.transaction.id}`)).status).toBe('FAILED');
      expect((await getTransfer(t.app, u.token, r.transfer.id)).status).toBe('REFUNDED');
      const legs = await t.ctx.db.select().from(providerOperations).where(eq(providerOperations.transferId, r.transfer.id));
      expect(legs.some((l) => l.kind === 'REFUND')).toBe(false);
      expect((await ledgerSummary(t.ctx.db, r.transfer.id)).byAccount[ACCOUNTS.customerFunds] ?? 0).toBe(0);
      await expectLedgerMatches(u);
    } finally {
      t.mock().behavior.payout = 'ok';
    }
  });

  it('agrégateur en maintenance : l’argent reste réservé et le retrait attend, sans être annulé', async () => {
    const u = await funded(2_000);
    t.mock().behavior.payout = 'maintenance';
    try {
      const r = json(await post(u, '/v1/wallet/withdraw', { amount: 500, network: 'FLOOZ', msisdn: '+22896001236', pin: PIN }));
      expect(r.transaction.status).toBe('PENDING');
      expect(await balanceOf(u)).toBe(2_000 - 568); // 500 + 18 (17,5 arrondi) + 50 réservés
    } finally {
      t.mock().behavior.payout = 'ok';
    }
  });

  it('refuse : solde insuffisant, réseau qui ne correspond pas au numéro', async () => {
    const u = await funded(500);
    expect(json(await post(u, '/v1/wallet/withdraw', { amount: 450, network: 'FLOOZ', msisdn: '+22896001237', pin: PIN })).error.code).toBe('INSUFFICIENT_BALANCE');
    expect(json(await post(u, '/v1/wallet/withdraw', { amount: 200, network: 'TMONEY', msisdn: '+22896001237', pin: PIN })).error.code).toBe('NETWORK_MISMATCH');
    expect(await balanceOf(u)).toBe(500);
  });
});

describe('recherche d’un destinataire', () => {
  it('par numéro de connexion ou pseudo ; inconnu : found false', async () => {
    const a = await login(t.app, nextPhone());
    const b = await login(t.app, nextPhone());
    await t.app.inject({ method: 'PATCH', url: '/v1/me', headers: auth(b.token), payload: { displayName: 'Yao Mensah', username: `yao${seq}` } });
    const byPhone = json(await get(a, `/v1/wallet/recipients/lookup?query=${encodeURIComponent(b.user.phone.slice(4))}`));
    expect(byPhone).toMatchObject({ found: true, self: false, user: { displayName: 'Yao Mensah' } });
    expect(byPhone.phone).toContain('••');
    expect(json(await get(a, `/v1/wallet/recipients/lookup?query=@yao${seq}`)).found).toBe(true);
    expect(json(await get(a, '/v1/wallet/recipients/lookup?query=90999666')).found).toBe(false);
    expect(json(await get(a, `/v1/wallet/recipients/lookup?query=${encodeURIComponent(a.user.phone)}`)).self).toBe(true);
  });
});

describe('notifications du portefeuille', () => {
  it('recharge, envoi reçu et retrait ont leur propre texte', async () => {
    const a = await funded(3_000);
    const b = await login(t.app, nextPhone());
    await t.app.inject({ method: 'PATCH', url: '/v1/me', headers: auth(a.token), payload: { displayName: 'Efua Ayi' } });
    const recharge = json(await get(a, '/v1/wallet')).transactions[0];
    expect(await buildContent(t.ctx.db, 'TRANSFER_COMPLETED', recharge.transferId)).toMatchObject({ title: 'Solde rechargé', path: '/portefeuille' });
    expect((await buildContent(t.ctx.db, 'TRANSFER_COMPLETED', recharge.transferId))!.body).toMatch(/^3\u202f000\u00a0FCFA ajoutés/);

    const sent = json(await post(a, '/v1/wallet/transfer', { amount: 1_000, recipient: b.user.phone, pin: PIN })).transaction;
    expect(await buildContent(t.ctx.db, 'BALANCE_RECEIVED', null, sent.id)).toMatchObject({ title: 'Argent reçu', body: expect.stringContaining('Efua Ayi vous a envoyé 1') });

    const w = json(await post(a, '/v1/wallet/withdraw', { amount: 500, network: 'FLOOZ', msisdn: '+22896001238', pin: PIN }));
    await settle(w.transfer.id, 'payout', 'SUCCEEDED');
    expect(await buildContent(t.ctx.db, 'TRANSFER_COMPLETED', w.transfer.id)).toMatchObject({ title: 'Retrait effectué', body: expect.stringContaining('sur Flooz') });
  });
});

describe('cohérence globale', () => {
  it('la somme des soldes égale la somme des comptes « solde » du grand livre', async () => {
    const all = await t.ctx.db.select().from(balances);
    const sum = all.reduce((s, b) => s + b.balance, 0);
    const lines = await t.ctx.db.select().from(ledgerEntries).where(like(ledgerEntries.account, 'liability:balance:%'));
    expect(lines.reduce((s, l) => s + (l.direction === 'CREDIT' ? l.amount : -l.amount), 0)).toBe(sum);
    expect(sum).toBeGreaterThan(0);
  });
});
