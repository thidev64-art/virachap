import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminAlerts, adminAuditLogs, balances, notificationOutbox, promoCodes, transfers } from '../src/db/schema.js';
import { AlertCenter, type AlertRow } from '../src/modules/control/alerts.js';
import { DEFAULT_FEES, DEFAULT_LIMITS } from '../src/modules/control/settings.js';
import { buildContent } from '../src/modules/notifications/messages.js';
import { accountBalance, ACCOUNTS, ledgerSummary } from '../src/modules/transfers/ledger.js';
import { auth, deliver, getTransfer, json, key, login, makeApp, PIN, postTransfer, type TestApp } from './helpers.js';

const ADMIN_PHONE = '+22890999101';
const FLOOZ_RECIPIENT = '+22896000101';
const TMONEY_RECIPIENT = '+22890000555';

let t: TestApp;
let seq = 100;
const nextPhone = () => `+228903${String(seq++).padStart(5, '0')}`; // T-Money

type User = Awaited<ReturnType<typeof login>>;
let admin: User;

const req = (u: User | null, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  t.app.inject({ method, url, headers: { ...(u ? auth(u.token) : {}), ...headers }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const post = (u: User, url: string, payload: unknown, idem: string | null = key()) => req(u, 'POST', url, payload, idem ? { 'idempotency-key': idem } : {});
const balanceOf = async (u: User) => json(await req(u, 'GET', '/v1/wallet')).balance as number;

async function settle(transferId: string, op: 'collect' | 'payout', status: 'SUCCEEDED' | 'FAILED', deliverHook = true) {
  const target = t.mock().findByTransfer(transferId, op).at(-1);
  if (!target) throw new Error(`no ${op} op`);
  const hook = t.mock().settle(target.providerRef, status);
  if (deliverHook) expect((await deliver(t.app, 'mock', hook)).statusCode).toBe(200);
}

async function quoteFor(u: User, body: Record<string, unknown> = {}) {
  return req(u, 'POST', '/v1/quotes', { amount: 10_000, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: FLOOZ_RECIPIENT, ...body });
}

/** Devis + transfert lancé (encaissement en attente). */
async function startTransfer(u: User, body: Record<string, unknown> = {}) {
  const q = await quoteFor(u, body);
  expect(q.statusCode).toBe(201);
  const r = await postTransfer(t.app, u.token, { quoteId: json(q).quoteId, sourceMsisdn: u.user.phone, pin: PIN }, key());
  expect(r.statusCode).toBe(201);
  return json(r) as { id: string; status: string; fee: number; total: number };
}

async function funded(amount: number) {
  const u = await login(t.app, nextPhone());
  const r = await post(u, '/v1/wallet/recharge', { amount, network: 'TMONEY', sourceMsisdn: u.user.phone });
  expect(r.statusCode).toBe(201);
  await settle(json(r).transfer.id, 'collect', 'SUCCEEDED');
  expect(await balanceOf(u)).toBe(amount);
  return u;
}

const audits = (action: string) => t.ctx.db.select().from(adminAuditLogs).where(eq(adminAuditLogs.action, action));
const openAlerts = (type: string) => t.ctx.db.select().from(adminAlerts).where(and(eq(adminAlerts.type, type), eq(adminAlerts.isResolved, false)));

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 2_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function resetSettings() {
  const r = await req(admin, 'PATCH', '/v1/admin/settings', { fees: DEFAULT_FEES, limits: DEFAULT_LIMITS });
  expect(r.statusCode).toBe(200);
  const c = await req(admin, 'PATCH', '/v1/admin/controls', {
    maintenance: { enabled: false, message: '' },
    tmoney: { enabled: true, message: '' },
    flooz: { enabled: true, message: '' },
    bridge: { enabled: true, message: '' },
    recharge: { enabled: true, message: '' },
    internal: { enabled: true, message: '' },
    withdrawal: { enabled: true, message: '' },
  });
  expect(c.statusCode).toBe(200);
}

beforeAll(async () => {
  // Base neuve ; disjoncteur haut pour pouvoir compter plus de 3 échecs consécutifs de l'agrégateur.
  t = await makeApp({ ENABLE_INTERNAL_BALANCE: 'true', ADMIN_PHONES: ADMIN_PHONE, BREAKER_FAILURE_THRESHOLD: '50' }, { fresh: true });
  admin = await login(t.app, ADMIN_PHONE);
});
afterAll(async () => {
  await t.close();
});

describe('accès', () => {
  it('routes du centre de contrôle : 401 sans connexion, 403 pour un non-admin', async () => {
    const user = await login(t.app, nextPhone());
    const routes: Array<['GET' | 'POST' | 'PATCH' | 'DELETE', string, unknown?]> = [
      ['GET', '/v1/admin/controls'],
      ['PATCH', '/v1/admin/controls', { maintenance: { enabled: true } }],
      ['GET', '/v1/admin/settings'],
      ['PATCH', '/v1/admin/settings', { fees: { bridge: { bps: 1 } } }],
      ['GET', '/v1/admin/transactions/00000000-0000-4000-8000-000000000000'],
      ['POST', '/v1/admin/transactions/00000000-0000-4000-8000-000000000000/sync', {}],
      ['POST', '/v1/admin/transactions/00000000-0000-4000-8000-000000000000/refund-to-balance', { note: 'test' }],
      ['GET', '/v1/admin/alerts'],
      ['PATCH', '/v1/admin/alerts/00000000-0000-4000-8000-000000000000/resolve', {}],
      ['POST', '/v1/admin/alerts/scan', {}],
      ['GET', '/v1/admin/announcements'],
      ['POST', '/v1/admin/announcements', { title: 'x', message: 'y' }],
      ['GET', '/v1/admin/promos'],
      ['POST', '/v1/admin/promos', { code: 'HACK', discountPercent: 100 }],
    ];
    for (const [m, url, body] of routes) {
      expect((await req(null, m, url, body)).statusCode, `${m} ${url}`).toBe(401);
      const r = await req(user, m, url, body);
      expect(r.statusCode, `${m} ${url}`).toBe(403);
      expect(json(r).error.code).toBe('ADMIN_ONLY');
    }
    // Rien n'a été modifié par le non-admin.
    expect(json(await req(admin, 'GET', '/v1/admin/controls')).controls.maintenance.enabled).toBe(false);
    expect(await t.ctx.db.select().from(promoCodes)).toHaveLength(0);
  });

  it('routes publiques : état des services, tarifs, annonces', async () => {
    const s = json(await req(null, 'GET', '/v1/status'));
    expect(s.maintenance).toEqual({ enabled: false, message: null });
    expect(s.networks.FLOOZ.enabled).toBe(true);
    const p = json(await req(null, 'GET', '/v1/pricing'));
    expect(p.fees.bridge).toEqual({ bps: 700, fixedFee: 50, minFee: 0 });
    expect(p.limits.maxPerDay).toBe(2_000_000);
    expect(p.limits).not.toHaveProperty('newAccountWithdrawalAlert');
    expect(json(await req(null, 'GET', '/v1/announcements/active')).items).toEqual([]);
  });
});

describe('interrupteurs & maintenance', () => {
  it('Flooz coupé : 503 avec le message choisi ; T-Money → T-Money continue ; journal d’audit', async () => {
    const u = await login(t.app, nextPhone());
    const before = await quoteFor(u); // devis fait AVANT la coupure
    expect(before.statusCode).toBe(201);

    const r = await req(admin, 'PATCH', '/v1/admin/controls', { flooz: { enabled: false, message: 'Flooz en maintenance chez Moov, retour vers 18 h.' } });
    expect(r.statusCode).toBe(200);
    expect(json(r).changes).toMatchObject({ 'flooz.enabled': { from: true, to: false } });

    const q = await quoteFor(u);
    expect(q.statusCode).toBe(503);
    expect(json(q).error).toMatchObject({ code: 'NETWORK_DISABLED', message: 'Flooz en maintenance chez Moov, retour vers 18 h.', details: { network: 'FLOOZ' } });
    // Le devis d'avant la coupure ne passe pas non plus à l'exécution.
    const exec = await postTransfer(t.app, u.token, { quoteId: json(before).quoteId, sourceMsisdn: u.user.phone, pin: PIN }, key());
    expect(exec.statusCode).toBe(503);
    expect(json(exec).error.code).toBe('NETWORK_DISABLED');
    // Retrait vers Flooz bloqué aussi.
    const w = await post(u, '/v1/wallet/withdraw', { amount: 1_000, network: 'FLOOZ', msisdn: '+22896001234', pin: PIN });
    expect(w.statusCode).toBe(503);

    expect((await quoteFor(u, { to: 'TMONEY', recipientMsisdn: TMONEY_RECIPIENT })).statusCode).toBe(201);
    expect(json(await req(null, 'GET', '/v1/status')).networks.FLOOZ).toEqual({ enabled: false, message: 'Flooz en maintenance chez Moov, retour vers 18 h.' });

    const logs = await audits('CONTROLS_UPDATE');
    expect(logs.at(-1)!.adminUserId).toBe(admin.user.id);
    await resetSettings();
    expect((await quoteFor(u)).statusCode).toBe(201);
  });

  it('service coupé : seul ce service répond 503 (message par défaut)', async () => {
    const u = await funded(5_000);
    await req(admin, 'PATCH', '/v1/admin/controls', { internal: { enabled: false } });
    const other = await login(t.app, nextPhone());
    const r = await post(u, '/v1/wallet/transfer', { amount: 1_000, recipient: other.user.phone, pin: PIN });
    expect(r.statusCode).toBe(503);
    expect(json(r).error).toMatchObject({ code: 'SERVICE_DISABLED', message: 'L’envoi entre comptes ViraChap est momentanément indisponible.' });
    expect((await post(u, '/v1/wallet/transfer/preview', { amount: 1_000 }, null)).statusCode).toBe(503);
    expect(await balanceOf(u)).toBe(5_000);
    // Les autres services fonctionnent.
    expect((await quoteFor(u)).statusCode).toBe(201);
    expect((await post(u, '/v1/wallet/recharge/preview', { amount: 1_000 }, null)).statusCode).toBe(200);
    await resetSettings();
    expect((await post(u, '/v1/wallet/transfer', { amount: 1_000, recipient: other.user.phone, pin: PIN })).statusCode).toBe(201);
  });

  it('maintenance : nouvelles opérations refusées, connexion et /admin accessibles, opérations en cours terminées', async () => {
    const u = await login(t.app, nextPhone());
    const running = await startTransfer(u);

    await req(admin, 'PATCH', '/v1/admin/controls', { maintenance: { enabled: true, message: 'Mise à jour en cours, 10 minutes.' } });
    const q = await quoteFor(u);
    expect(q.statusCode).toBe(503);
    expect(json(q).error).toEqual({ code: 'MAINTENANCE', message: 'Mise à jour en cours, 10 minutes.' });
    expect((await post(u, '/v1/wallet/recharge/preview', { amount: 1_000 }, null)).statusCode).toBe(503);
    expect((await login(t.app, nextPhone())).token).toBeTruthy(); // connexion OK
    expect((await req(admin, 'GET', '/v1/admin/overview?period=today')).statusCode).toBe(200);
    expect(json(await req(null, 'GET', '/v1/status')).maintenance).toEqual({ enabled: true, message: 'Mise à jour en cours, 10 minutes.' });

    // Le transfert lancé avant la maintenance va au bout.
    await settle(running.id, 'collect', 'SUCCEEDED');
    await settle(running.id, 'payout', 'SUCCEEDED');
    expect((await getTransfer(t.app, u.token, running.id)).status).toBe('COMPLETED');
    await resetSettings();
  });

  it('PATCH invalide : clé inconnue ou corps vide refusés', async () => {
    expect((await req(admin, 'PATCH', '/v1/admin/controls', { orange: { enabled: false } })).statusCode).toBe(400);
    expect(json(await req(admin, 'PATCH', '/v1/admin/controls', {})).error.code).toBe('EMPTY_UPDATE');
    expect((await req(admin, 'PATCH', '/v1/admin/controls', { flooz: { enabled: 'non' } })).statusCode).toBe(400);
  });
});

describe('tarifs & plafonds dynamiques', () => {
  it('valeurs par défaut = celles du code ; aucun tarif sous le coût MoneyFusion', async () => {
    const s = json(await req(admin, 'GET', '/v1/admin/settings'));
    expect(s.fees).toEqual(DEFAULT_FEES);
    expect(s.limits).toEqual(DEFAULT_LIMITS);
    expect(s.limits.newAccountWithdrawalAlert).toBe(50_000);
    expect(s.belowCost).toEqual([]);
    expect(s.providerCosts).toEqual({ collectBps: 310, payoutBps: 250 });
  });

  it('un nouveau tarif s’applique immédiatement (cache vidé) au pont et au portefeuille', async () => {
    const u = await login(t.app, nextPhone());
    expect(json(await quoteFor(u)).fee).toBe(750);
    const r = await req(admin, 'PATCH', '/v1/admin/settings', { fees: { bridge: { bps: 800 }, internal: { bps: 200 } } });
    expect(r.statusCode).toBe(200);
    expect(json(r).changes).toMatchObject({ 'fees.bridge.bps': { from: 700, to: 800 }, 'fees.internal.bps': { from: 100, to: 200 } });
    expect(json(await quoteFor(u)).fee).toBe(850);
    expect(json(await post(u, '/v1/wallet/transfer/preview', { amount: 5_000 }, null)).fee).toBe(100);
    expect(json(await req(null, 'GET', '/v1/pricing')).fees.bridge.bps).toBe(800);
    const log = (await audits('SETTINGS_UPDATE')).at(-1)!;
    expect(log.details).toMatchObject({ changes: { 'fees.bridge.bps': { from: 700, to: 800 } } });
    await resetSettings();
    expect(json(await quoteFor(u)).fee).toBe(750);
  });

  it('validation stricte : taux négatif, plafonds incohérents, champ inconnu', async () => {
    const neg = await req(admin, 'PATCH', '/v1/admin/settings', { fees: { bridge: { bps: -1 } } });
    expect(neg.statusCode).toBe(400);
    expect(json(neg).error.code).toBe('INVALID_SETTINGS');
    expect((await req(admin, 'PATCH', '/v1/admin/settings', { fees: { bridge: { bps: 7.5 } } })).statusCode).toBe(400);
    expect((await req(admin, 'PATCH', '/v1/admin/settings', { limits: { maxPerDay: 1_000, maxPerTransaction: 5_000 } })).statusCode).toBe(400);
    expect((await req(admin, 'PATCH', '/v1/admin/settings', { fees: { orange: { bps: 1 } } })).statusCode).toBe(400);
    expect(json(await req(admin, 'GET', '/v1/admin/settings')).fees).toEqual(DEFAULT_FEES); // rien n'a changé
  });

  it('sous le coût MoneyFusion : refusé sans confirmation, accepté et tracé avec confirmation', async () => {
    const r = await req(admin, 'PATCH', '/v1/admin/settings', { fees: { bridge: { bps: 300, fixedFee: 0 } } });
    expect(r.statusCode).toBe(409);
    expect(json(r).error.code).toBe('BELOW_PROVIDER_COST');
    expect(json(r).error.details.belowCost[0]).toMatchObject({ op: 'bridge' });
    expect(json(await req(admin, 'GET', '/v1/admin/settings')).fees.bridge.bps).toBe(700);

    const ok = await req(admin, 'PATCH', '/v1/admin/settings', { fees: { bridge: { bps: 300, fixedFee: 0 } }, confirmBelowCost: true });
    expect(ok.statusCode).toBe(200);
    expect(json(ok).belowCost.map((b: { op: string }) => b.op)).toEqual(['bridge']);
    expect((await audits('SETTINGS_UPDATE')).at(-1)!.details).toHaveProperty('confirmedBelowCost');
    // Déjà confirmé : changer un plafond ne redemande pas de confirmation.
    expect((await req(admin, 'PATCH', '/v1/admin/settings', { limits: { maxPerDay: 1_500_000 } })).statusCode).toBe(200);
    await resetSettings();
  });

  it('plafonds : minimum, maximum par transaction et plafond journalier appliqués', async () => {
    const u = await login(t.app, nextPhone());
    await req(admin, 'PATCH', '/v1/admin/settings', { limits: { minAmount: 500, maxPerTransaction: 20_000, maxPerDay: 30_000 } });
    const low = await quoteFor(u, { amount: 400 });
    expect(json(low).error).toMatchObject({ code: 'AMOUNT_TOO_LOW', message: 'Montant minimum : 500 FCFA' });
    expect(json(await quoteFor(u, { amount: 25_000 })).error.code).toBe('AMOUNT_TOO_HIGH');
    await startTransfer(u, { amount: 20_000 }); // 21 450 utilisés aujourd'hui
    expect(json(await quoteFor(u, { amount: 10_000 })).error.code).toBe('DAILY_LIMIT_EXCEEDED');
    await resetSettings();
    expect((await quoteFor(u, { amount: 10_000 })).statusCode).toBe(201);
  });
});

describe('centre de support', () => {
  it('fiche d’un transfert terminé : chronologie, frais réels/estimés, remboursement impossible', async () => {
    const u = await login(t.app, nextPhone());
    const tr = await startTransfer(u);
    await settle(tr.id, 'collect', 'SUCCEEDED');
    await settle(tr.id, 'payout', 'SUCCEEDED');
    const d = json(await req(admin, 'GET', `/v1/admin/transactions/${tr.id}`));
    expect(d).toMatchObject({ kind: 'transfer', status: 'COMPLETED', fee: 750, payer: { id: u.user.id } });
    const kinds = new Set(d.timeline.map((i: { kind: string }) => i.kind));
    for (const k of ['CREATED', 'STATUS', 'PROVIDER_CALL', 'PROVIDER_RESULT', 'LEDGER']) expect(kinds.has(k), k).toBe(true);
    const sorted = [...d.timeline].sort((a: { at: string }, b: { at: string }) => a.at.localeCompare(b.at));
    expect(d.timeline).toEqual(sorted);
    // 3,1 % de 10 750 = 334 (arrondi sup.) + 2,5 % de 10 000 = 250 ; estimés (le mock ne donne pas ses frais).
    expect(d.fees).toMatchObject({ charged: 750, earned: 750, providerEstimated: 584, providerReal: 0, net: 166 });
    expect(d.actions).toMatchObject({ canRefundToBalance: false, refundBlockedCode: 'ALREADY_COMPLETED', canSync: false });
    expect((await req(admin, 'GET', '/v1/admin/transactions/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
  });

  it('versement en cours : remboursement refusé (double paiement) ; synchronisation MoneyFusion le termine', async () => {
    const u = await login(t.app, nextPhone());
    const tr = await startTransfer(u);
    await settle(tr.id, 'collect', 'SUCCEEDED'); // versement lancé, en attente
    const r = await req(admin, 'POST', `/v1/admin/transactions/${tr.id}/refund-to-balance`, { note: 'Client mécontent' });
    expect(r.statusCode).toBe(409);
    expect(json(r).error.code).toBe('PROVIDER_LEG_ACTIVE');
    expect((await getTransfer(t.app, u.token, tr.id)).status).toBe('PAYOUT_PENDING');

    // L'agrégateur a payé, mais le webhook s'est perdu : la synchronisation le découvre.
    await settle(tr.id, 'payout', 'SUCCEEDED', false);
    const s = await req(admin, 'POST', `/v1/admin/transactions/${tr.id}/sync`, {});
    expect(s.statusCode).toBe(200);
    expect(json(s).sync).toMatchObject({ checked: 1, legs: [{ kind: 'PAYOUT', before: 'PENDING', after: 'SUCCEEDED' }] });
    expect(json(s).transaction.status).toBe('COMPLETED');
    expect((await audits('TRANSACTION_SYNC')).at(-1)!.details).toMatchObject({ transferId: tr.id, checked: 1 });
  });

  it('versement et remboursement impossibles : remboursement sur le solde, note obligatoire, idempotent, grand livre équilibré', async () => {
    const u = await login(t.app, nextPhone());
    const tr = await startTransfer(u);
    t.mock().behavior.payout = 'reject'; // versement ET remboursement refusés partout
    try {
      await settle(tr.id, 'collect', 'SUCCEEDED');
    } finally {
      t.mock().behavior.payout = 'ok';
    }
    const [stuck] = await t.ctx.db.select().from(transfers).where(eq(transfers.id, tr.id));
    expect(stuck).toMatchObject({ status: 'REFUNDING', needsReview: true });
    const d = json(await req(admin, 'GET', `/v1/admin/transactions/${tr.id}`));
    expect(d.actions).toMatchObject({ canRefundToBalance: true, refundBlockedReason: null });

    const noNote = await req(admin, 'POST', `/v1/admin/transactions/${tr.id}/refund-to-balance`, {});
    expect(noNote.statusCode).toBe(400);
    const r = await req(admin, 'POST', `/v1/admin/transactions/${tr.id}/refund-to-balance`, { note: 'Flooz refuse le remboursement, crédit sur le solde' });
    expect(r.statusCode).toBe(200);
    expect(json(r).refund).toMatchObject({ replayed: false, amount: 10_750 });
    expect(json(r).transaction).toMatchObject({ status: 'REFUNDED', needsReview: false });
    expect(await balanceOf(u)).toBe(10_750);

    // Rejouer : rien n'est recrédité.
    const again = await req(admin, 'POST', `/v1/admin/transactions/${tr.id}/refund-to-balance`, { note: 'double clic' });
    expect(json(again).refund.replayed).toBe(true);
    expect(await balanceOf(u)).toBe(10_750);

    const ledger = await ledgerSummary(t.ctx.db, tr.id);
    expect(ledger.balanced).toBe(true);
    expect(ledger.byAccount[ACCOUNTS.customerFunds] ?? 0).toBe(0); // plus rien de dû sur ce transfert
    expect(await accountBalance(t.ctx.db, ACCOUNTS.balance(u.user.id))).toBe(10_750);
    const logs = await audits('TRANSACTION_REFUND_TO_BALANCE');
    expect(logs).toHaveLength(1);
    expect(logs[0]!.details).toMatchObject({ transferId: tr.id, amount: 10_750, note: 'Flooz refuse le remboursement, crédit sur le solde' });
    // Notification : « crédités sur votre solde ViraChap ».
    const [n] = await t.ctx.db
      .select()
      .from(notificationOutbox)
      .where(and(eq(notificationOutbox.transferId, tr.id), eq(notificationOutbox.event, 'TRANSFER_REFUNDED')));
    expect((await buildContent(t.ctx.db, 'TRANSFER_REFUNDED', tr.id))!.body).toContain('solde ViraChap');
    expect(n).toBeTruthy();
  });

  it('encaissement non confirmé : rien à rembourser', async () => {
    const u = await login(t.app, nextPhone());
    const tr = await startTransfer(u);
    const r = await req(admin, 'POST', `/v1/admin/transactions/${tr.id}/refund-to-balance`, { note: 'test' });
    expect(r.statusCode).toBe(409);
    expect(json(r).error.code).toBe('NOT_COLLECTED');
    expect(json(await req(admin, 'GET', `/v1/admin/transactions/${tr.id}`)).actions.canSync).toBe(true);
  });

  it('fiche d’un envoi interne (par identifiant d’opération)', async () => {
    const u = await funded(3_000);
    const other = await login(t.app, nextPhone());
    const r = await post(u, '/v1/wallet/transfer', { amount: 1_000, recipient: other.user.phone, pin: PIN, note: 'resto' });
    const d = json(await req(admin, 'GET', `/v1/admin/transactions/${json(r).transaction.id}`));
    expect(d).toMatchObject({ kind: 'internal', amount: 1_000, fee: 25, payer: { id: u.user.id }, recipient: { id: other.user.id }, note: 'resto' });
    expect(d.fees).toMatchObject({ earned: 25, provider: 0, net: 25 });
    expect(d.actions.canRefundToBalance).toBe(false);
    expect(d.timeline.filter((i: { kind: string }) => i.kind === 'LEDGER')).toHaveLength(4);
  });
});

describe('radar de fraude', () => {
  it('≥ 5 opérations échouées en 1 h pour un compte : une seule alerte WARNING', async () => {
    const u = await login(t.app, nextPhone());
    for (let i = 0; i < 6; i++) {
      const tr = await startTransfer(u, { amount: 1_000 });
      await settle(tr.id, 'collect', 'FAILED');
    }
    const alerts = await openAlerts('USER_FAILURES');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ severity: 'WARNING', metadata: { userId: u.user.id, failures: 5 } });
  });

  it('retrait élevé d’un compte de moins de 24 h : WARNING (seuil 50 000 FCFA), petit retrait : rien', async () => {
    const u = await funded(120_000);
    expect((await post(u, '/v1/wallet/withdraw', { amount: 2_000, network: 'TMONEY', msisdn: u.user.phone, pin: PIN })).statusCode).toBe(201);
    expect(await openAlerts('NEW_ACCOUNT_WITHDRAWAL')).toHaveLength(0);
    const r = await post(u, '/v1/wallet/withdraw', { amount: 50_000, network: 'TMONEY', msisdn: u.user.phone, pin: PIN });
    expect(r.statusCode).toBe(201); // jamais bloquant
    const [a] = await openAlerts('NEW_ACCOUNT_WITHDRAWAL');
    expect(a).toMatchObject({ severity: 'WARNING', metadata: { userId: u.user.id, amount: 50_000, threshold: 50_000 } });
  });

  it('écart de partie double : CRITICAL une seule fois, résolution tracée', async () => {
    expect(json(await req(admin, 'POST', '/v1/admin/alerts/scan', {})).balanced).toBe(true);
    const u = await funded(1_000);
    await t.ctx.db.update(balances).set({ balance: 1_001 }).where(eq(balances.userId, u.user.id)); // corruption simulée
    try {
      const s1 = json(await req(admin, 'POST', '/v1/admin/alerts/scan', {}));
      expect(s1).toMatchObject({ balanced: false, gap: 1, balanceMismatches: 1 });
      await req(admin, 'POST', '/v1/admin/alerts/scan', {}); // pas de doublon
      const list = json(await req(admin, 'GET', '/v1/admin/alerts?status=open&severity=CRITICAL'));
      const gaps = list.items.filter((a: { type: string }) => a.type === 'LEDGER_GAP');
      expect(gaps).toHaveLength(1);
      expect(list.open.CRITICAL).toBeGreaterThanOrEqual(1);

      const res = await req(admin, 'PATCH', `/v1/admin/alerts/${gaps[0].id}/resolve`, { note: 'Solde corrigé' });
      expect(json(res)).toMatchObject({ isResolved: true, resolvedBy: admin.user.id });
      expect((await audits('ALERT_RESOLVE')).at(-1)!.details).toMatchObject({ alertId: gaps[0].id, note: 'Solde corrigé' });
      expect(json(await req(admin, 'PATCH', `/v1/admin/alerts/${gaps[0].id}/resolve`, {})).isResolved).toBe(true); // idempotent
    } finally {
      await t.ctx.db.update(balances).set({ balance: 1_000 }).where(eq(balances.userId, u.user.id));
    }
    expect(json(await req(admin, 'POST', '/v1/admin/alerts/scan', {})).balanced).toBe(true);
  });

  it('seules les alertes CRITICAL partent vers Telegram / webhook', async () => {
    const sent: AlertRow[] = [];
    const center = new AlertCenter(t.ctx.db, { send: async (a) => void sent.push(a) }, t.ctx.log);
    await center.raise({ severity: 'WARNING', type: 'TEST', title: 't', message: 'm', dedupeKey: `test-w-${key()}` });
    await center.raise({ severity: 'CRITICAL', type: 'TEST', title: 't', message: 'm', dedupeKey: 'test-c' });
    await center.raise({ severity: 'CRITICAL', type: 'TEST', title: 't', message: 'm', dedupeKey: 'test-c' }); // doublon
    await waitFor(async () => sent.length === 1);
    expect(sent.map((a) => a.severity)).toEqual(['CRITICAL']);
  });

  it('plus de 3 échecs consécutifs de l’agrégateur : CRITICAL', async () => {
    const u = await login(t.app, nextPhone());
    t.mock().behavior.collect = 'down';
    try {
      // 2 tentatives par appel en test : 2 transferts = 4 échecs consécutifs.
      await startTransfer(u, { amount: 1_000 });
      await startTransfer(u, { amount: 1_000 });
    } finally {
      t.mock().behavior.collect = 'ok';
    }
    const [a] = await waitFor(async () => {
      const rows = await openAlerts('PROVIDER_FAILURES');
      return rows.length ? rows : null;
    });
    expect(a).toMatchObject({ severity: 'CRITICAL', dedupeKey: 'PROVIDER_FAILURES:mock' });
    expect(t.ctx.router.failureStreak('mock')).toBeGreaterThan(3);
  });
});

describe('codes promo', () => {
  it('sous le coût MoneyFusion : confirmation exigée ; réduction sur les frais du pont ; une utilisation par personne', async () => {
    const r = await req(admin, 'POST', '/v1/admin/promos', { code: 'lome50', discountPercent: 50, maxUses: 100 });
    expect(r.statusCode).toBe(409);
    expect(json(r).error.code).toBe('BELOW_PROVIDER_COST');
    const ok = await req(admin, 'POST', '/v1/admin/promos', { code: 'lome50', discountPercent: 50, maxUses: 100, confirmBelowCost: true });
    expect(ok.statusCode).toBe(201);
    expect(json(ok)).toMatchObject({ code: 'LOME50', appliesTo: 'ALL', usedCount: 0, state: 'ACTIVE' });
    expect(json(ok).belowCost.length).toBeGreaterThan(0);
    expect((await req(admin, 'POST', '/v1/admin/promos', { code: 'LOME50', discountPercent: 10 })).statusCode).toBe(409); // déjà pris

    const u = await login(t.app, nextPhone());
    const q = json(await quoteFor(u, { promoCode: 'lome50' }));
    expect(q).toMatchObject({ fee: 375, total: 10_375, promoDiscount: 375, feeBeforeDiscount: 750 });
    const tr = await postTransfer(t.app, u.token, { quoteId: q.quoteId, sourceMsisdn: u.user.phone, pin: PIN }, key());
    expect(json(tr)).toMatchObject({ fee: 375, total: 10_375 });
    expect(json((await req(admin, 'GET', '/v1/admin/promos'))).items[0]).toMatchObject({ code: 'LOME50', usedCount: 1, totalDiscount: 375 });

    const again = await quoteFor(u, { promoCode: 'LOME50' });
    expect(again.statusCode).toBe(422);
    expect(json(again).error.code).toBe('PROMO_ALREADY_USED');

    // Encaissement refusé : l'utilisation est rendue, le code redevient utilisable.
    await settle(json(tr).id, 'collect', 'FAILED');
    const [p] = await t.ctx.db.select().from(promoCodes).where(eq(promoCodes.code, 'LOME50'));
    expect(p!.usedCount).toBe(0);
    expect((await quoteFor(u, { promoCode: 'LOME50' })).statusCode).toBe(201);
    expect((await audits('PROMO_CREATE')).at(-1)!.details).toHaveProperty('confirmedBelowCost');
  });

  it('INTERNAL_TRANSFER : envoi interne gratuit, refusé sur le pont', async () => {
    const c = await req(admin, 'POST', '/v1/admin/promos', { code: 'INTERNE100', discountPercent: 100, appliesTo: 'INTERNAL_TRANSFER' });
    expect(c.statusCode).toBe(201); // aucun coût agrégateur : pas de confirmation
    expect(json(c).belowCost).toEqual([]);
    const u = await funded(5_000);
    const other = await login(t.app, nextPhone());
    const bridge = await quoteFor(u, { promoCode: 'INTERNE100' });
    expect(json(bridge).error.code).toBe('PROMO_NOT_APPLICABLE');
    expect(json(await post(u, '/v1/wallet/withdraw/preview', { amount: 1_000, promoCode: 'INTERNE100' }, null)).error.code).toBe('PROMO_NOT_APPLICABLE');

    const pv = json(await post(u, '/v1/wallet/transfer/preview', { amount: 2_000, promoCode: 'interne100' }, null));
    expect(pv).toMatchObject({ fee: 0, total: 2_000, promo: { code: 'INTERNE100', discountPercent: 100, discount: 25 } });
    const r = await post(u, '/v1/wallet/transfer', { amount: 2_000, recipient: other.user.phone, pin: PIN, promoCode: 'INTERNE100' });
    expect(r.statusCode).toBe(201);
    expect(json(r).transaction).toMatchObject({ amount: 2_000, fee: 0 });
    expect(await balanceOf(u)).toBe(3_000);
    expect(await balanceOf(other)).toBe(2_000);
    const second = await post(u, '/v1/wallet/transfer', { amount: 1_000, recipient: other.user.phone, pin: PIN, promoCode: 'INTERNE100' });
    expect(second.statusCode).toBe(422);
    expect(json(second).error.code).toBe('PROMO_ALREADY_USED');
    expect(await balanceOf(u)).toBe(3_000);
  });

  it('max_uses global, expiration, code inconnu ; suppression d’un code utilisé = désactivation', async () => {
    // -10 % : la recharge (3,5 % → 3,15 %) ne couvre plus les 3,1 % que prend MoneyFusion sur le total payé.
    const warn = json(await req(admin, 'POST', '/v1/admin/promos', { code: 'UNSEUL', discountPercent: 10, maxUses: 1 }));
    expect(warn.error.details.belowCost.map((b: { op: string }) => b.op)).toEqual(['recharge']);
    const c = json(await req(admin, 'POST', '/v1/admin/promos', { code: 'UNSEUL', discountPercent: 10, maxUses: 1, confirmBelowCost: true }));
    const a = await login(t.app, nextPhone());
    const b = await login(t.app, nextPhone());
    await startTransfer(a, { promoCode: 'UNSEUL' });
    const q = await quoteFor(b, { promoCode: 'UNSEUL' });
    expect(json(q).error.code).toBe('PROMO_EXHAUSTED');
    expect((await req(admin, 'PATCH', `/v1/admin/promos/${c.id}`, { maxUses: 0 })).statusCode).toBe(400);

    const e = json(await req(admin, 'POST', '/v1/admin/promos', { code: 'PERIME', discountPercent: 10, confirmBelowCost: true }));
    await req(admin, 'PATCH', `/v1/admin/promos/${e.id}`, { expiresAt: new Date(Date.now() - 60_000).toISOString() });
    expect(json(await quoteFor(b, { promoCode: 'PERIME' })).error.code).toBe('PROMO_EXPIRED');
    expect(json(await quoteFor(b, { promoCode: 'NEXISTEPAS' })).error.code).toBe('PROMO_INVALID');

    expect(json(await req(admin, 'DELETE', `/v1/admin/promos/${c.id}`))).toEqual({ deleted: false, deactivated: true });
    expect(json(await req(admin, 'DELETE', `/v1/admin/promos/${e.id}`))).toEqual({ deleted: true, deactivated: false });
    expect(json(await quoteFor(b, { promoCode: 'UNSEUL' })).error.code).toBe('PROMO_INVALID');
    expect((await audits('PROMO_DELETE')).length).toBe(2);
  });
});

describe('annonces', () => {
  it('seules les annonces actives et dans leur fenêtre sont publiques ; modifications tracées', async () => {
    const now = Date.now();
    const live = json(await req(admin, 'POST', '/v1/admin/announcements', { title: 'Promo de Noël', message: 'Code NOEL : -20 % sur les frais', type: 'PROMO' }));
    await req(admin, 'POST', '/v1/admin/announcements', { title: 'Demain', message: 'plus tard', startsAt: new Date(now + 86_400_000).toISOString() });
    await req(admin, 'POST', '/v1/admin/announcements', { title: 'Hier', message: 'fini', endsAt: new Date(now - 60_000).toISOString() });
    await req(admin, 'POST', '/v1/admin/announcements', { title: 'Brouillon', message: 'inactif', isActive: false });
    const bad = await req(admin, 'POST', '/v1/admin/announcements', {
      title: 'x',
      message: 'y',
      startsAt: new Date(now).toISOString(),
      endsAt: new Date(now - 1).toISOString(),
    });
    expect(json(bad).error.code).toBe('INVALID_WINDOW');

    const pub = json(await req(null, 'GET', '/v1/announcements/active')).items;
    expect(pub.map((a: { title: string }) => a.title)).toEqual(['Promo de Noël']);
    expect(pub[0]).toMatchObject({ type: 'PROMO', message: 'Code NOEL : -20 % sur les frais' });
    expect(json(await req(admin, 'GET', '/v1/admin/announcements')).items).toHaveLength(4);

    await req(admin, 'PATCH', `/v1/admin/announcements/${live.id}`, { isActive: false });
    expect(json(await req(null, 'GET', '/v1/announcements/active')).items).toEqual([]);
    expect((await req(admin, 'DELETE', `/v1/admin/announcements/${live.id}`)).statusCode).toBe(204);
    expect((await req(admin, 'DELETE', `/v1/admin/announcements/${live.id}`)).statusCode).toBe(404);
    expect((await audits('ANNOUNCEMENT_CREATE')).length).toBe(4);
    expect((await audits('ANNOUNCEMENT_UPDATE')).at(-1)!.details).toMatchObject({ changes: { isActive: { from: true, to: false } } });
    expect((await audits('ANNOUNCEMENT_DELETE')).length).toBe(1);
  });
});
