import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminAlerts, adminAuditLogs, founderWithdrawals, ledgerEntries, operatingExpenses, transfers } from '../src/db/schema.js';
import { auth, deliver, json, key, login, makeApp, PIN, postTransfer, quote, type TestApp } from './helpers.js';

/**
 * Retraits réels depuis /admin : versement MoneyFusion (simulé) du bénéfice ou d'une dépense de l'appli.
 * Frais MoneyFusion estimés : 2,5 % du montant, au franc supérieur (1 000 → 25 ; 500 → 13).
 */
const ADMIN_PHONE = '+22890999001'; // T-Money
const FLOOZ_PHONE = '+22896001234';
let t: TestApp;
let seq = 100;
const nextPhone = () => `+228903${String(seq++).padStart(5, '0')}`;

type User = Awaited<ReturnType<typeof login>>;
let admin: User;

const req = (u: User | null, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  t.app.inject({ method, url, headers: { ...(u ? auth(u.token) : {}), ...headers }, ...(payload !== undefined ? { payload: payload as object } : {}) });

const treasury = async () => json(await req(admin, 'GET', '/v1/admin/treasury'));
const payout = (body: Record<string, unknown>, idem = key(), u: User = admin) => req(u, 'POST', '/v1/admin/treasury/payout', { pin: PIN, ...body }, { 'idempotency-key': idem });
const profit = (amount: number, extra: Record<string, unknown> = {}) => payout({ purpose: 'PROFIT_PAYOUT', network: 'TMONEY', recipientPhone: ADMIN_PHONE, amount, ...extra });
const row = async (id: string) => (await t.ctx.db.select().from(founderWithdrawals).where(eq(founderWithdrawals.id, id)))[0]!;
const adminTransfers = () => t.ctx.db.select().from(transfers).where(eq(transfers.type, 'ADMIN_PAYOUT'));

async function settle(transferId: string, op: 'collect' | 'payout', status: 'SUCCEEDED' | 'FAILED') {
  const target = t.mock().findByTransfer(transferId, op).at(-1);
  if (!target) throw new Error(`no ${op} op`);
  expect((await deliver(t.app, 'mock', t.mock().settle(target.providerRef, status))).statusCode).toBe(200);
}

let A = 0; // bénéfice disponible au départ

beforeAll(async () => {
  t = await makeApp({ ENABLE_INTERNAL_BALANCE: 'true', ADMIN_PHONES: ADMIN_PHONE }, { fresh: true });
  admin = await login(t.app, ADMIN_PHONE);
  // Du bénéfice : quelques envois Pont Direct réussis.
  const sender = await login(t.app, nextPhone());
  for (let i = 0; i < 8; i++) {
    const q = await quote(t.app, sender.token, { amount: 50_000 });
    const r = await postTransfer(t.app, sender.token, { quoteId: q.quoteId, sourceMsisdn: sender.user.phone, pin: PIN }, key());
    expect(r.statusCode).toBe(201);
    await settle(json(r).id, 'collect', 'SUCCEEDED');
    await settle(json(r).id, 'payout', 'SUCCEEDED');
  }
  A = (await treasury()).available;
  expect(A).toBeGreaterThan(4_000);
});
afterAll(async () => {
  await t.close();
});

describe('accès et sécurité', () => {
  it('non-admin : 403 sur les routes de versement ; anonyme : 401 ; rien n’est créé', async () => {
    const u = await login(t.app, nextPhone());
    const routes: Array<[string, unknown]> = [
      ['/v1/admin/treasury/payout/preview', { amount: 1_000 }],
      ['/v1/admin/treasury/payout', { purpose: 'PROFIT_PAYOUT', network: 'TMONEY', recipientPhone: u.user.phone, amount: 1_000, pin: PIN }],
      ['/v1/admin/treasury/payout/00000000-0000-4000-8000-000000000000/sync', {}],
    ];
    for (const [url, body] of routes) {
      const r = await req(u, 'POST', url, body, { 'idempotency-key': key() });
      expect(r.statusCode, url).toBe(403);
      expect(json(r).error.code).toBe('ADMIN_ONLY');
      expect((await req(null, 'POST', url, body, { 'idempotency-key': key() })).statusCode, url).toBe(401);
    }
    expect(await adminTransfers()).toHaveLength(0);
  });

  it('PIN de l’admin faux : 401, aucun versement ni réservation', async () => {
    const r = await profit(1_000, { pin: '0000' }); // PIN des tests : 4826
    expect(r.statusCode).toBe(401);
    expect(json(r).error.code).toBe('INVALID_PIN');
    expect(await adminTransfers()).toHaveLength(0);
    expect(await t.ctx.db.select().from(founderWithdrawals)).toHaveLength(0);
    expect((await treasury()).available).toBe(A);
  });

  it('validations : minimum 200 FCFA, réseau du numéro, clé d’idempotence, champs de la dépense', async () => {
    expect(json(await profit(199)).error.code).toBe('VALIDATION_ERROR');
    expect(json(await payout({ purpose: 'PROFIT_PAYOUT', network: 'FLOOZ', recipientPhone: ADMIN_PHONE, amount: 1_000 })).error.code).toBe('NETWORK_MISMATCH');
    const noKey = await req(admin, 'POST', '/v1/admin/treasury/payout', { purpose: 'PROFIT_PAYOUT', network: 'TMONEY', recipientPhone: ADMIN_PHONE, amount: 1_000, pin: PIN });
    expect(json(noKey).error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const exp = await payout({ purpose: 'APP_EXPENSE', network: 'FLOOZ', recipientPhone: FLOOZ_PHONE, amount: 1_000, createExpense: true });
    expect(exp.statusCode).toBe(400);
    expect(await adminTransfers()).toHaveLength(0);
  });
});

describe('aperçu et versement', () => {
  it('aperçu : frais MoneyFusion 2,5 %, total déduit et bénéfice restant exacts', async () => {
    const p = json(await req(admin, 'POST', '/v1/admin/treasury/payout/preview', { amount: 1_000 }));
    expect(p).toMatchObject({ amount: 1_000, providerFee: 25, totalDeducted: 1_025, available: A, availableAfter: A - 1_025, exceedsAvailable: false, minAmount: 200 });
    expect(json(await req(admin, 'POST', '/v1/admin/treasury/payout/preview', { amount: 500 }))).toMatchObject({ providerFee: 13, totalDeducted: 513 });
  });

  it('bénéfice fondateur : PENDING réserve le total, COMPLETED le garde ; revenus et partie double intacts', async () => {
    const before = await treasury();
    const r = await profit(1_000, { note: 'Bénéfice de décembre' });
    expect(r.statusCode).toBe(201);
    const w = json(r).withdrawal;
    expect(w).toMatchObject({ mode: 'DIRECT_PAYOUT', purpose: 'PROFIT_PAYOUT', status: 'PENDING', amount: 1_000, providerFee: 25, totalDeducted: 1_025, network: 'TMONEY', recipientPhone: ADMIN_PHONE, forced: false });

    // Le versement est parti chez MoneyFusion, pour le montant net, vers le bon numéro.
    const ops = t.mock().findByTransfer(w.transferId, 'payout');
    expect(ops).toHaveLength(1);
    expect(ops[0]!.request).toMatchObject({ msisdn: ADMIN_PHONE, amount: 1_000 });

    let tr = await treasury();
    expect(tr.available).toBe(A - 1_025);
    expect(tr.payoutsPending).toEqual({ count: 1, total: 1_025 });
    expect(tr.netRevenue).toBe(before.netRevenue);
    expect(tr.pendingTransfers).toEqual(before.pendingTransfers); // pas un transfert client
    expect(tr.inTransit).toBe(before.inTransit);

    await settle(w.transferId, 'payout', 'SUCCEEDED');
    const done = await row(w.id);
    expect(done).toMatchObject({ status: 'COMPLETED', providerFee: 25, totalDeducted: 1_025 });
    expect(done.externalProviderRef).toBeTruthy();
    expect(done.completedAt).toBeTruthy();
    tr = await treasury();
    expect(tr.available).toBe(A - 1_025);
    expect(tr.payoutsPending).toEqual({ count: 0, total: 0 });
    expect(tr.netRevenue).toBe(before.netRevenue); // ses frais MoneyFusion ne sont pas comptés deux fois
    expect(tr.ledger).toMatchObject({ balanced: true, gap: 0 });

    // Absent des transactions clients, présent dans l'historique des retraits.
    const list = json(await req(admin, 'GET', '/v1/admin/transactions?limit=200'));
    expect(JSON.stringify(list)).not.toContain(w.transferId);
    expect(tr.withdrawals.find((x: { id: string }) => x.id === w.id)).toMatchObject({ status: 'COMPLETED', mode: 'DIRECT_PAYOUT' });

    const [log] = await t.ctx.db.select().from(adminAuditLogs).where(eq(adminAuditLogs.action, 'ADMIN_PAYOUT_CREATE'));
    expect(log).toMatchObject({ adminUserId: admin.user.id, details: { withdrawalId: w.id, amount: 1_000, providerFee: 25, totalDeducted: 1_025, availableBefore: A, forced: false } });
    expect(JSON.stringify(log!.details)).not.toContain(PIN);
    A -= 1_025;
  });

  it('idempotence : même clé rejouée = même retrait, un seul versement ; autre demande avec la même clé = 409', async () => {
    const idem = key();
    const body = { purpose: 'PROFIT_PAYOUT', network: 'TMONEY', recipientPhone: ADMIN_PHONE, amount: 300 };
    const r1 = await payout(body, idem);
    expect(r1.statusCode).toBe(201);
    const r2 = await payout(body, idem);
    expect(r2.statusCode).toBe(200);
    expect(json(r2)).toMatchObject({ replayed: true, withdrawal: { id: json(r1).withdrawal.id } });
    const r3 = await payout({ ...body, amount: 400 }, idem);
    expect(r3.statusCode).toBe(409);
    expect(json(r3).error.code).toBe('IDEMPOTENCY_CONFLICT');

    const id = json(r1).withdrawal.id;
    expect(t.mock().findByTransfer(json(r1).withdrawal.transferId, 'payout')).toHaveLength(1);
    expect(await t.ctx.db.select().from(founderWithdrawals).where(eq(founderWithdrawals.idempotencyKey, (await row(id)).idempotencyKey!))).toHaveLength(1);
    expect((await treasury()).available).toBe(A - 308); // 300 + 8 de frais, réservés une seule fois
    await settle(json(r1).withdrawal.transferId, 'payout', 'SUCCEEDED');
    A -= 308;
  });

  it('échec du versement : FAILED, réservation libérée, rien remboursé à personne, aucune dépense créée', async () => {
    const r = await payout({ purpose: 'APP_EXPENSE', network: 'FLOOZ', recipientPhone: FLOOZ_PHONE, amount: 500, createExpense: true, expenseName: 'Hébergement', expenseCategory: 'INFRASTRUCTURE' });
    expect(r.statusCode).toBe(201);
    const w = json(r).withdrawal;
    expect((await treasury()).available).toBe(A - 513);

    await settle(w.transferId, 'payout', 'FAILED');
    expect(await row(w.id)).toMatchObject({ status: 'FAILED', linkedExpenseId: null });
    const [tf] = await t.ctx.db.select().from(transfers).where(eq(transfers.id, w.transferId));
    expect(tf!.status).toBe('REFUNDED');
    expect(t.mock().findByTransfer(w.transferId)).toHaveLength(1); // pas de remboursement chez l'agrégateur
    const legs = await t.ctx.db.select().from(ledgerEntries).where(eq(ledgerEntries.transferId, w.transferId));
    expect(legs.map((l) => l.kind).sort()).toEqual(['ADMIN_PAYOUT_RELEASE', 'ADMIN_PAYOUT_RELEASE', 'ADMIN_PAYOUT_RESERVE', 'ADMIN_PAYOUT_RESERVE']);
    expect(await t.ctx.db.select().from(operatingExpenses)).toHaveLength(0);

    const tr = await treasury();
    expect(tr.available).toBe(A);
    expect(tr.ledger).toMatchObject({ balanced: true, gap: 0 });
  });

  it('dépense de l’appli : la dépense ONE_TIME n’est créée qu’au COMPLETED, pour le total réellement sorti', async () => {
    const r = await payout({ purpose: 'APP_EXPENSE', network: 'FLOOZ', recipientPhone: FLOOZ_PHONE, amount: 1_000, note: 'Pub Facebook', createExpense: true, expenseName: 'Campagne Facebook', expenseCategory: 'MARKETING' });
    expect(r.statusCode).toBe(201);
    const w = json(r).withdrawal;
    expect(w).toMatchObject({ purpose: 'APP_EXPENSE', status: 'PENDING', expenseName: 'Campagne Facebook', expenseCategory: 'MARKETING' });
    expect(await t.ctx.db.select().from(operatingExpenses)).toHaveLength(0);

    await settle(w.transferId, 'payout', 'SUCCEEDED');
    const done = await row(w.id);
    expect(done.status).toBe('COMPLETED');
    const exps = await t.ctx.db.select().from(operatingExpenses);
    expect(exps).toHaveLength(1);
    expect(exps[0]).toMatchObject({ id: done.linkedExpenseId, name: 'Campagne Facebook', category: 'MARKETING', billingCycle: 'ONE_TIME', amountFcfa: 1_025, isActive: true });
    // Rejouer le passage à COMPLETED ne crée pas une seconde dépense.
    await deliver(t.app, 'mock', t.mock().buildWebhook(t.mock().findByTransfer(w.transferId, 'payout')[0]!.providerRef));
    expect(await t.ctx.db.select().from(operatingExpenses)).toHaveLength(1);
    // Sans l'option, aucune dépense.
    const r2 = await payout({ purpose: 'APP_EXPENSE', network: 'FLOOZ', recipientPhone: FLOOZ_PHONE, amount: 200 });
    await settle(json(r2).withdrawal.transferId, 'payout', 'SUCCEEDED');
    expect(await t.ctx.db.select().from(operatingExpenses)).toHaveLength(1);
    A -= 1_025 + 205;
    expect((await treasury()).available).toBe(A);
  });

  it('synchroniser : un versement resté PENDING est relu chez MoneyFusion (sans webhook)', async () => {
    const r = await profit(400);
    const w = json(r).withdrawal;
    let s = await req(admin, 'POST', `/v1/admin/treasury/payout/${w.id}/sync`);
    expect(s.statusCode).toBe(200);
    expect(json(s)).toMatchObject({ statusBefore: 'PENDING', checked: 1, withdrawal: { status: 'PENDING' } });
    // MoneyFusion a payé mais son webhook n'est jamais arrivé.
    t.mock().settle(t.mock().findByTransfer(w.transferId, 'payout')[0]!.providerRef, 'SUCCEEDED');
    s = await req(admin, 'POST', `/v1/admin/treasury/payout/${w.id}/sync`);
    expect(json(s)).toMatchObject({ statusBefore: 'PENDING', withdrawal: { status: 'COMPLETED' } });
    expect(await t.ctx.db.select().from(adminAuditLogs).where(eq(adminAuditLogs.action, 'ADMIN_PAYOUT_SYNC'))).toHaveLength(2);
    A -= 410;
  });
});

describe('dépassement, forçage et suppression', () => {
  it('au-delà du disponible : 409 ; forcer sans note : 400 ; forcé avec note : CRITICAL au journal et en alerte', async () => {
    const amount = A; // + frais : dépasse forcément
    let r = await profit(amount);
    expect(r.statusCode).toBe(409);
    const fee = Math.ceil((amount * 250) / 10_000);
    expect(json(r).error).toMatchObject({ code: 'EXCEEDS_AVAILABLE', details: { available: A, amount, providerFee: fee, totalDeducted: amount + fee } });
    r = await profit(amount, { force: true });
    expect(json(r).error.code).toBe('NOTE_REQUIRED');
    const before = (await adminTransfers()).length;
    expect(before).toBeGreaterThan(0);

    r = await profit(amount, { force: true, note: 'Urgence validée par le fondateur' });
    expect(r.statusCode).toBe(201);
    const w = json(r).withdrawal;
    expect(w).toMatchObject({ forced: true, status: 'PENDING', totalDeducted: amount + fee });
    expect((await adminTransfers()).length).toBe(before + 1);
    expect((await treasury()).available).toBe(-fee);

    const logs = await t.ctx.db.select().from(adminAuditLogs).where(eq(adminAuditLogs.action, 'ADMIN_PAYOUT_CREATE'));
    expect(logs.find((l) => (l.details as { withdrawalId: string }).withdrawalId === w.id)!.details).toMatchObject({ forced: true, severity: 'CRITICAL', availableBefore: A, note: 'Urgence validée par le fondateur' });
    const [alert] = await t.ctx.db.select().from(adminAlerts).where(and(eq(adminAlerts.type, 'FORCED_ADMIN_PAYOUT'), eq(adminAlerts.severity, 'CRITICAL')));
    expect(alert!.metadata).toMatchObject({ withdrawalId: w.id, available: A, totalDeducted: amount + fee, gap: fee });

    // Il échoue : tout est libéré.
    await settle(w.transferId, 'payout', 'FAILED');
    expect((await treasury()).available).toBe(A);
  });

  it('DELETE interdit sur un versement direct ; un enregistrement manuel reste créé et supprimable comme avant', async () => {
    const tr = await treasury();
    const direct = tr.withdrawals.find((x: { mode: string }) => x.mode === 'DIRECT_PAYOUT');
    const d = await req(admin, 'DELETE', `/v1/admin/treasury/withdrawals/${direct.id}`);
    expect(d.statusCode).toBe(409);
    expect(json(d).error.code).toBe('DIRECT_PAYOUT_NOT_DELETABLE');
    expect(await row(direct.id)).toBeTruthy();

    const m = await req(admin, 'POST', '/v1/admin/treasury/withdrawals', { amount: 500, method: 'Flooz', reference: 'HORS-APPLI' });
    expect(m.statusCode).toBe(201);
    const manual = json(m).withdrawal;
    expect(manual).toMatchObject({ mode: 'MANUAL_RECORD', status: 'COMPLETED', amount: 500, providerFee: 0, totalDeducted: 500 });
    expect((await treasury()).available).toBe(A - 500);
    expect(json(await req(admin, 'POST', `/v1/admin/treasury/payout/${manual.id}/sync`)).error.code).toBe('NOT_DIRECT_PAYOUT');
    expect((await req(admin, 'DELETE', `/v1/admin/treasury/withdrawals/${manual.id}`)).statusCode).toBe(200);
    expect((await treasury()).available).toBe(A);
  });

  it('grand livre : toujours équilibré après tous ces versements', async () => {
    const tr = await treasury();
    expect(tr.ledger).toMatchObject({ balanced: true, gap: 0, balanceMismatches: 0 });
    const scan = await req(admin, 'POST', '/v1/admin/alerts/scan');
    expect(scan.statusCode).toBe(200);
    expect(json(scan)).toMatchObject({ balanced: true, alert: null });
  });
});
