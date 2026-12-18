import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { estimateProviderFee } from '../src/config/fees.js';
import { adminAuditLogs, balances, operatingExpenses, providerOperations, users } from '../src/db/schema.js';
import { computeBurnRate } from '../src/modules/admin/finance.js';
import { auth, deliver, json, key, login, makeApp, PIN, postTransfer, quote, type TestApp } from './helpers.js';

const ADMIN_PHONE = '+22890999001';
let t: TestApp;
let seq = 100;
const nextPhone = () => `+228902${String(seq++).padStart(5, '0')}`; // T-Money

type User = Awaited<ReturnType<typeof login>>;
let admin: User;

const req = (u: User | null, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  t.app.inject({ method, url, headers: { ...(u ? auth(u.token) : {}), ...headers }, ...(payload !== undefined ? { payload: payload as object } : {}) });

async function settle(transferId: string, op: 'collect' | 'payout', status: 'SUCCEEDED' | 'FAILED', pick?: (o: { request: { msisdn: string } }) => boolean) {
  const ops = t.mock().findByTransfer(transferId, op);
  const target = pick ? ops.find(pick) : ops.at(-1);
  if (!target) throw new Error(`no ${op} op`);
  expect((await deliver(t.app, 'mock', t.mock().settle(target.providerRef, status))).statusCode).toBe(200);
}

beforeAll(async () => {
  // Base neuve : les totaux de ce fichier sont exacts au franc près.
  t = await makeApp({ ENABLE_INTERNAL_BALANCE: 'true', ADMIN_PHONES: ADMIN_PHONE }, { fresh: true });
  admin = await login(t.app, ADMIN_PHONE);
});
afterAll(async () => {
  await t.close();
});

const ADMIN_ROUTES: Array<['GET' | 'POST' | 'PATCH' | 'DELETE', string, unknown?]> = [
  ['GET', '/v1/admin/me'],
  ['GET', '/v1/admin/overview?period=30d'],
  ['GET', '/v1/admin/treasury'],
  ['POST', '/v1/admin/treasury/withdrawals', { amount: 1, method: 'Flooz' }],
  ['DELETE', '/v1/admin/treasury/withdrawals/00000000-0000-4000-8000-000000000000'],
  ['GET', '/v1/admin/expenses'],
  ['POST', '/v1/admin/expenses', { name: 'x', category: 'OTHER', billingCycle: 'MONTHLY', amountFcfa: 1 }],
  ['PATCH', '/v1/admin/expenses/00000000-0000-4000-8000-000000000000', { amountFcfa: 2 }],
  ['DELETE', '/v1/admin/expenses/00000000-0000-4000-8000-000000000000'],
  ['GET', '/v1/admin/system'],
  ['GET', '/v1/admin/users'],
  ['PATCH', '/v1/admin/users/00000000-0000-4000-8000-000000000000/status', { status: 'frozen' }],
  ['GET', '/v1/admin/transactions'],
  ['GET', '/v1/admin/transactions/export.csv'],
  ['GET', '/v1/admin/audit'],
];

describe('accès admin', () => {
  it('non-admin : 403 sur TOUTES les routes /admin, sans rien modifier ; non connecté : 401', async () => {
    const u = await login(t.app, nextPhone());
    for (const [method, url, body] of ADMIN_ROUTES) {
      const r = await req(u, method, url, body);
      expect(r.statusCode, `${method} ${url}`).toBe(403);
      expect(json(r).error?.code ?? json(r).code).toBe('ADMIN_ONLY');
      expect((await req(null, method, url, body)).statusCode, `${method} ${url} anonyme`).toBe(401);
    }
    expect(await t.ctx.db.select().from(operatingExpenses)).toHaveLength(0);
    expect(await t.ctx.db.select().from(adminAuditLogs)).toHaveLength(0);
  });

  it('admin par ADMIN_PHONES, ou par le rôle ADMIN en base', async () => {
    expect(json(await req(admin, 'GET', '/v1/admin/me'))).toMatchObject({ admin: true, userId: admin.user.id });
    const u = await login(t.app, nextPhone());
    expect((await req(u, 'GET', '/v1/admin/me')).statusCode).toBe(403);
    await t.ctx.db.update(users).set({ role: 'ADMIN' }).where(eq(users.id, u.user.id));
    expect((await req(u, 'GET', '/v1/admin/me')).statusCode).toBe(200);
    await t.ctx.db.update(users).set({ role: 'USER' }).where(eq(users.id, u.user.id));
  });
});

/**
 * Scénario chiffré (frais agrégateur estimés : 3,1 % de l'encaissement, 2,5 % du versement, au franc supérieur) :
 *  - pont 10 000 réussi : frais 750, coûts 334 + 250 → net 166
 *  - pont 5 000 remboursé : frais 0, pertes 168 (encaissement de 5 400) + 135 (remboursement de 5 400) → net −303
 *  - recharge 10 000 : frais 350, coût 321 (3,1 % de 10 350) → net 29
 *  - envoi interne 1 000 : frais 25, aucun coût → net 25
 *  - retrait 2 000 : frais 120, coût 50 → net 70
 *  Total net : 166 − 303 + 29 + 25 + 70 = −13 ; brut 1 245.
 */
describe('revenus, trésorerie et compte de résultat', () => {
  let alice: User;
  let bob: User;

  beforeAll(async () => {
    // Pont direct réussi.
    const sender = await login(t.app, nextPhone());
    let q = await quote(t.app, sender.token, { amount: 10_000 });
    let r = await postTransfer(t.app, sender.token, { quoteId: q.quoteId, sourceMsisdn: sender.user.phone, pin: PIN }, key());
    expect(r.statusCode).toBe(201);
    const ok = json(r);
    await settle(ok.id, 'collect', 'SUCCEEDED');
    await settle(ok.id, 'payout', 'SUCCEEDED');

    // Pont direct remboursé (versement échoué).
    q = await quote(t.app, sender.token, { amount: 5_000 });
    r = await postTransfer(t.app, sender.token, { quoteId: q.quoteId, sourceMsisdn: sender.user.phone, pin: PIN }, key());
    const ko = json(r);
    await settle(ko.id, 'collect', 'SUCCEEDED');
    await settle(ko.id, 'payout', 'FAILED');
    await settle(ko.id, 'payout', 'SUCCEEDED', (o) => o.request.msisdn === sender.user.phone);

    // Portefeuille : recharge, envoi interne, retrait.
    alice = await login(t.app, nextPhone());
    bob = await login(t.app, nextPhone());
    r = await req(alice, 'POST', '/v1/wallet/recharge', { amount: 10_000, network: 'TMONEY', sourceMsisdn: alice.user.phone }, { 'idempotency-key': key() });
    expect(r.statusCode).toBe(201);
    await settle(json(r).transfer.id, 'collect', 'SUCCEEDED');
    r = await req(alice, 'POST', '/v1/wallet/transfer', { amount: 1_000, recipient: bob.user.phone, pin: PIN }, { 'idempotency-key': key() });
    expect(r.statusCode).toBe(201);
    r = await req(alice, 'POST', '/v1/wallet/withdraw', { amount: 2_000, network: 'FLOOZ', msisdn: '+22896001234', pin: PIN }, { 'idempotency-key': key() });
    expect(r.statusCode).toBe(201);
    await settle(json(r).transfer.id, 'payout', 'SUCCEEDED');
  });

  it('les frais de l’agrégateur sont enregistrés sur chaque opération réussie (estimés avec le mock)', async () => {
    const legs = await t.ctx.db.select().from(providerOperations).where(eq(providerOperations.status, 'SUCCEEDED'));
    expect(legs.length).toBeGreaterThanOrEqual(6);
    for (const l of legs) {
      expect(l.providerFee).toBe(estimateProviderFee(l.kind, l.amount));
      expect(l.providerFeeEstimated).toBe(true);
    }
  });

  it('revenus nets par source', async () => {
    const o = json(await req(admin, 'GET', '/v1/admin/overview?period=today'));
    expect(o.revenue.bySource.bridge).toEqual({ gross: 750, providerCosts: 584, refundLosses: 303, net: -137 });
    expect(o.revenue.bySource.recharge).toEqual({ gross: 350, providerCosts: 321, refundLosses: 0, net: 29 });
    expect(o.revenue.bySource.internal).toEqual({ gross: 25, providerCosts: 0, refundLosses: 0, net: 25 });
    expect(o.revenue.bySource.withdrawal).toEqual({ gross: 120, providerCosts: 50, refundLosses: 0, net: 70 });
    expect(o.revenue.total).toEqual({ gross: 1_245, providerCosts: 955, refundLosses: 303, net: -13 });
    expect(o.revenue.providerFeesEstimated).toBe(true);
    expect(o.fees).toEqual({ paidByCustomers: 1_245, takenByProvider: 1_258 });
    // Volume des opérations réussies : 10 000 + 10 000 + 1 000 + 2 000.
    expect(o.activity.volume).toBe(23_000);
    expect(o.activity.counts).toMatchObject({ COMPLETED: 4, FAILED: 1, PENDING: 0, total: 5 });
    expect(o.activity.successRate).toBe(80);
    expect(o.activity.byType.INTERNAL_TRANSFER).toMatchObject({ COMPLETED: 1, volume: 1_000 });
    expect(o.series).toHaveLength(7);
    expect(o.series.at(-1)).toEqual({ date: new Date().toISOString().slice(0, 10), revenueNet: -13, volume: 23_000 });
    expect(o.users.total).toBeGreaterThanOrEqual(4);
  });

  it('trésorerie : soldes clients, disponible, part ViraChap, grand livre équilibré', async () => {
    const tr = json(await req(admin, 'GET', '/v1/admin/treasury'));
    // alice : 10 000 − 1 025 − 2 120 = 6 855 ; bob : 1 000.
    expect(tr.clientFunds).toBe(7_855);
    expect(tr.netRevenue).toBe(-13);
    expect(tr.founderWithdrawn).toBe(0);
    expect(tr.available).toBe(-13);
    expect(tr.viraChapShare).toBe(7_842);
    expect(tr.inTransit).toBe(0);
    expect(tr.ledger).toMatchObject({ balanced: true, gap: 0, balanceMismatches: 0 });
  });

  it('contrôle du grand livre : un solde modifié hors grand livre est détecté', async () => {
    await t.ctx.db.update(balances).set({ balance: 1_100 }).where(eq(balances.userId, bob.user.id));
    const tr = json(await req(admin, 'GET', '/v1/admin/treasury'));
    expect(tr.ledger).toMatchObject({ balanced: false, gap: 100, balanceMismatches: 1 });
    await t.ctx.db.update(balances).set({ balance: 1_000 }).where(eq(balances.userId, bob.user.id));
  });

  it('retrait fondateur : bloqué au-delà du disponible, forçage avec note, disponible recalculé, suppression tracée', async () => {
    // Disponible négatif (−13) : tout retrait dépasse.
    let r = await req(admin, 'POST', '/v1/admin/treasury/withdrawals', { amount: 500, method: 'Flooz' });
    expect(r.statusCode).toBe(409);
    expect(json(r).error?.code ?? json(r).code).toBe('EXCEEDS_AVAILABLE');
    r = await req(admin, 'POST', '/v1/admin/treasury/withdrawals', { amount: 500, method: 'Flooz', force: true });
    expect(r.statusCode).toBe(400);
    expect(json(r).error?.code ?? json(r).code).toBe('NOTE_REQUIRED');
    r = await req(admin, 'POST', '/v1/admin/treasury/withdrawals', { amount: 500, method: 'Flooz', force: true, note: 'Avance validée', reference: 'FL-1', withdrawalDate: '2026-12-01' });
    expect(r.statusCode).toBe(201);
    const w = json(r).withdrawal;
    expect(w).toMatchObject({ amount: 500, method: 'Flooz', forced: true, reference: 'FL-1', withdrawalDate: '2026-12-01T00:00:00.000Z' });

    let tr = json(await req(admin, 'GET', '/v1/admin/treasury'));
    expect(tr.founderWithdrawn).toBe(500);
    expect(tr.available).toBe(-513);
    expect(tr.viraChapShare).toBe(7_855 - 513);
    expect(tr.withdrawals).toHaveLength(1);

    const logs = await t.ctx.db.select().from(adminAuditLogs).where(eq(adminAuditLogs.action, 'FOUNDER_WITHDRAWAL_CREATE'));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ adminUserId: admin.user.id, details: { amount: 500, forced: true, availableBefore: -13, note: 'Avance validée' } });

    expect((await req(admin, 'DELETE', `/v1/admin/treasury/withdrawals/${w.id}`)).statusCode).toBe(200);
    expect((await req(admin, 'DELETE', `/v1/admin/treasury/withdrawals/${w.id}`)).statusCode).toBe(404);
    tr = json(await req(admin, 'GET', '/v1/admin/treasury'));
    expect(tr.founderWithdrawn).toBe(0);
    const del = await t.ctx.db.select().from(adminAuditLogs).where(eq(adminAuditLogs.action, 'FOUNDER_WITHDRAWAL_DELETE'));
    expect(del[0]!.details).toMatchObject({ withdrawal: { id: w.id, amount: 500 } });
  });

  it('retrait fondateur dans la limite du disponible : accepté sans forçage', async () => {
    // Revenu positif : un envoi interne de 10 000 rapporte 100 (1 %, sans coût agrégateur) → net 87.
    const r0 = await req(alice, 'POST', '/v1/wallet/transfer', { amount: 5_000, recipient: bob.user.phone, pin: PIN }, { 'idempotency-key': key() });
    expect(r0.statusCode).toBe(201);
    let tr = json(await req(admin, 'GET', '/v1/admin/treasury'));
    expect(tr.netRevenue).toBe(-13 + 50);
    expect(tr.available).toBe(37);
    let r = await req(admin, 'POST', '/v1/admin/treasury/withdrawals', { amount: 38, method: 'T-Money' });
    expect(r.statusCode).toBe(409);
    expect(json(r).error?.details ?? json(r).details).toMatchObject({ available: 37, amount: 38 });
    r = await req(admin, 'POST', '/v1/admin/treasury/withdrawals', { amount: 37, method: 'T-Money' });
    expect(r.statusCode).toBe(201);
    expect(json(r).withdrawal.forced).toBe(false);
    tr = json(await req(admin, 'GET', '/v1/admin/treasury'));
    expect(tr.available).toBe(0);
    expect(tr.viraChapShare).toBe(tr.clientFunds);
  });
});

describe('coûts d’exploitation', () => {
  it('coût mensuel lissé = MENSUEL actifs + ANNUEL / 12 + PONCTUEL du mois ; inactifs et autres mois exclus', async () => {
    const now = new Date();
    const thisMonth = now.toISOString().slice(0, 10);
    const lastYear = `${now.getUTCFullYear() - 1}-01-15`;
    const soon = new Date(now.getTime() + 3 * 86_400_000).toISOString();
    const add = async (body: object) => {
      const r = await req(admin, 'POST', '/v1/admin/expenses', body);
      expect(r.statusCode).toBe(201);
      return json(r).expense;
    };
    await add({ name: 'Base de données', category: 'DATABASE', billingCycle: 'MONTHLY', amountFcfa: 15_000, nextBillingDate: soon });
    await add({ name: 'Hébergement API', category: 'INFRASTRUCTURE', billingCycle: 'MONTHLY', amountFcfa: 5_000 });
    await add({ name: 'virachap.com', category: 'DOMAIN', billingCycle: 'YEARLY', amountFcfa: 12_000 });
    await add({ name: 'Campagne TikTok', category: 'MARKETING', billingCycle: 'ONE_TIME', amountFcfa: 20_000, nextBillingDate: thisMonth });
    await add({ name: 'Ancienne pub', category: 'MARKETING', billingCycle: 'ONE_TIME', amountFcfa: 99_000, nextBillingDate: lastYear });
    const off = await add({ name: 'API SMS', category: 'THIRD_PARTY_API', billingCycle: 'MONTHLY', amountFcfa: 7_000 });

    // 15 000 + 5 000 + 7 000 + 12 000 / 12 + 20 000 = 48 000
    expect((await computeBurnRate(t.ctx.db, now)).total).toBe(48_000);
    const p = await req(admin, 'PATCH', `/v1/admin/expenses/${off.id}`, { isActive: false });
    expect(p.statusCode).toBe(200);
    expect(json(p).expense.isActive).toBe(false);

    const e = json(await req(admin, 'GET', '/v1/admin/expenses'));
    expect(e.burnRate).toMatchObject({ monthly: 20_000, yearly: 12_000, yearlyMonthly: 1_000, oneTime: 20_000, total: 41_000 });
    expect(e.burnRate.byCategory).toEqual({ DATABASE: 15_000, INFRASTRUCTURE: 5_000, DOMAIN: 1_000, MARKETING: 20_000 });
    expect(e.expenses).toHaveLength(6);
    expect(e.renewals).toHaveLength(1);
    expect(e.renewals[0]).toMatchObject({ name: 'Base de données', daysLeft: 3, overdue: false });
    // Revenus du mois : 37 (voir plus haut) ; bénéfice réel = 37 − 41 000.
    expect(e.pnl).toMatchObject({ revenueNet: 37, monthlyCost: 41_000, netProfit: 37 - 41_000, missing: 41_000 - 37, coveragePct: 0.1 });

    const audit = await t.ctx.db.select().from(adminAuditLogs).where(eq(adminAuditLogs.action, 'EXPENSE_UPDATE'));
    expect(audit[0]!.details).toMatchObject({ expenseId: off.id, before: { isActive: true }, after: { isActive: false } });

    expect((await req(admin, 'DELETE', `/v1/admin/expenses/${off.id}`)).statusCode).toBe(200);
    expect(await t.ctx.db.select().from(adminAuditLogs).where(eq(adminAuditLogs.action, 'EXPENSE_DELETE'))).toHaveLength(1);
    expect((await req(admin, 'POST', '/v1/admin/expenses', { name: '', category: 'OTHER', billingCycle: 'MONTHLY', amountFcfa: 1 })).statusCode).toBe(400);
    expect((await req(admin, 'POST', '/v1/admin/expenses', { name: 'x', category: 'NOPE', billingCycle: 'MONTHLY', amountFcfa: 1 })).statusCode).toBe(400);
  });
});

describe('utilisateurs, transactions, système', () => {
  it('geler / dégeler un utilisateur : le portefeuille est bloqué, chaque action est dans le journal d’audit', async () => {
    const u = await login(t.app, nextPhone());
    let r = await req(admin, 'PATCH', `/v1/admin/users/${u.user.id}/status`, { status: 'frozen', reason: 'Fraude suspectée' });
    expect(r.statusCode).toBe(200);
    expect(json(r).user).toMatchObject({ id: u.user.id, status: 'frozen' });
    // Le portefeuille refuse les opérations du compte gelé.
    r = await req(u, 'POST', '/v1/wallet/withdraw', { amount: 200, network: 'FLOOZ', msisdn: '+22896001239', pin: PIN }, { 'idempotency-key': key() });
    expect(r.statusCode).toBe(403);
    expect(json(r).error?.code ?? json(r).code).toBe('BALANCE_FROZEN');

    const list = json(await req(admin, 'GET', `/v1/admin/users?q=${encodeURIComponent(u.user.phone)}`));
    expect(list.total).toBe(1);
    expect(list.users[0]).toMatchObject({ id: u.user.id, status: 'frozen', balance: 0, txCount: 0 });

    r = await req(admin, 'PATCH', `/v1/admin/users/${u.user.id}/status`, { status: 'active' });
    expect(json(r).user.status).toBe('active');
    const [b] = await t.ctx.db.select().from(balances).where(eq(balances.userId, u.user.id));
    expect(b!.status).toBe('ACTIVE');

    const logs = (await t.ctx.db.select().from(adminAuditLogs)).filter((l) => (l.details as { userId?: string }).userId === u.user.id);
    expect(logs.map((l) => l.action).sort()).toEqual(['USER_FREEZE', 'USER_UNFREEZE']);
    expect(logs.find((l) => l.action === 'USER_FREEZE')!.details).toMatchObject({ previous: 'ACTIVE', reason: 'Fraude suspectée', phone: u.user.phone });
    expect((await req(admin, 'PATCH', '/v1/admin/users/00000000-0000-4000-8000-000000000000/status', { status: 'frozen' })).statusCode).toBe(404);

    const audit = json(await req(admin, 'GET', '/v1/admin/audit?limit=5'));
    expect(audit.logs[0]).toMatchObject({ action: 'USER_UNFREEZE', adminPhone: ADMIN_PHONE });
  });

  it('liste des utilisateurs : recherche, solde, nombre et volume des transactions', async () => {
    const all = json(await req(admin, 'GET', '/v1/admin/users?limit=200'));
    const top = all.users.find((u: { txCount: number }) => u.txCount === 4); // alice : recharge, 2 envois, retrait
    expect(top).toMatchObject({ balance: 6_855 - 5_050, volume: 10_000 + 1_000 + 2_000 + 5_000, status: 'active' });
  });

  it('transactions : vue unifiée, filtres, recherche par référence, export CSV', async () => {
    const all = json(await req(admin, 'GET', '/v1/admin/transactions?limit=200'));
    expect(all.total).toBe(6); // 2 ponts, recharge, 2 envois internes, retrait
    const types = all.transactions.map((x: { type: string }) => x.type).sort();
    expect(types).toEqual(['INTERNAL_TRANSFER', 'INTERNAL_TRANSFER', 'P2P', 'P2P', 'RECHARGE', 'WITHDRAWAL']);
    const failed = json(await req(admin, 'GET', '/v1/admin/transactions?status=FAILED'));
    expect(failed.total).toBe(1);
    expect(failed.transactions[0]).toMatchObject({ type: 'P2P', rawStatus: 'REFUNDED', providerFee: 303 });
    const rech = all.transactions.find((x: { type: string }) => x.type === 'RECHARGE');
    expect(rech.reference).toMatch(/^VC-/);
    const byRef = json(await req(admin, 'GET', `/v1/admin/transactions?q=${rech.reference}`));
    expect(byRef.transactions.map((x: { id: string }) => x.id)).toEqual([rech.id]);
    expect(json(await req(admin, 'GET', '/v1/admin/transactions?type=INTERNAL_TRANSFER&period=today')).total).toBe(2);
    expect(json(await req(admin, 'GET', '/v1/admin/transactions?from=2000-01-01&to=2000-01-31')).total).toBe(0);

    const csv = await req(admin, 'GET', '/v1/admin/transactions/export.csv?status=COMPLETED');
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['content-disposition']).toMatch(/attachment; filename="virachap-transactions-/);
    const lines = csv.body.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toMatch(/^Date \(UTC\);Référence;Type;Statut/);
    expect(lines).toHaveLength(1 + 5);
  });

  it('système : base, compteurs, processus, configuration, paiements bloqués', async () => {
    const s = json(await req(admin, 'GET', '/v1/admin/system'));
    expect(s.database.kind).toBe('pglite');
    expect(s.database.rows.users).toBeGreaterThanOrEqual(5);
    expect(s.database.rows.transfers).toBe(4);
    expect(s.server.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(s.server.memory.rss).toBeGreaterThan(0);
    expect(s.server.nodeVersion).toMatch(/^v\d+/);
    expect(s.config.internalBalance).toBe(true);
    expect(s.config.fees.bridge).toEqual({ percent: 7, fixed: 50, min: 0, max: null });
    expect(s.config.fees.internal).toMatchObject({ percent: 1, min: 25 });
    expect(s.payments).toMatchObject({ stuck: 0, failedLast24h: 1, needsReview: 0 });
  });
});
