/**
 * Pré-lancement : interrupteur maître du portefeuille, tarif et interrupteur du paiement QR,
 * ligne d'historique des remboursements support, IP réelle derrière Vercel + Fly.io.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { adminAuditLogs, balances, smsLogs } from '../src/db/schema.js';
import { smsFingerprint } from '../src/modules/auth/smsLog.js';
import { ACCOUNTS, accountBalance, ledgerSummary } from '../src/modules/transfers/ledger.js';
import { auth, deliver, getTransfer, json, key, login, makeApp, PIN, postTransfer, type TestApp } from './helpers.js';

const ADMIN_PHONE = '+22890999201';
type User = Awaited<ReturnType<typeof login>>;

let t: TestApp;
let admin: User;
let seq = 0;
const nextPhone = () => `+228904${String(seq++).padStart(5, '0')}`; // T-Money

const req = (u: User | null, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  t.app.inject({ method, url, headers: { ...(u ? auth(u.token) : {}), ...headers }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const post = (u: User, url: string, payload: unknown) => req(u, 'POST', url, payload, { 'idempotency-key': key() });

async function settle(app: TestApp, transferId: string, op: 'collect' | 'payout', status: 'SUCCEEDED' | 'FAILED') {
  const target = app.mock().findByTransfer(transferId, op).at(-1);
  if (!target) throw new Error(`no ${op} op`);
  expect((await deliver(app.app, 'mock', app.mock().settle(target.providerRef, status))).statusCode).toBe(200);
}

async function funded(amount: number) {
  const u = await login(t.app, nextPhone());
  const r = await post(u, '/v1/wallet/recharge', { amount, network: 'TMONEY', sourceMsisdn: u.user.phone });
  expect(r.statusCode).toBe(201);
  await settle(t, json(r).transfer.id, 'collect', 'SUCCEEDED');
  return u;
}

async function merchantSetup() {
  const n = String(seq++).padStart(4, '0');
  const owner = await login(t.app, `+2289810${n}`);
  const m = await post(owner, '/v1/merchant', { name: 'Boutique QR', network: 'FLOOZ', msisdn: `+2289710${n}` });
  expect(m.statusCode).toBe(201);
  const payer = await login(t.app, `+2289110${n}`);
  return { owner, merchant: json(m), payer };
}

async function qrPay(owner: User, payer: User, amount: number) {
  const { qr } = json(await req(owner, 'GET', `/v1/merchant/qr?amount=${amount}`));
  return post(payer, '/v1/merchant/pay', { qr, sourceMsisdn: payer.user.phone, pin: PIN });
}

beforeAll(async () => {
  t = await makeApp({ ENABLE_INTERNAL_BALANCE: 'true', ADMIN_PHONES: ADMIN_PHONE }, { fresh: true });
  admin = await login(t.app, ADMIN_PHONE);
});
afterAll(async () => {
  await t.close();
});

describe('interrupteur maître du portefeuille', () => {
  it('coupé : /v1/wallet/* en 503, soldes intacts, Pont Direct et statut à jour ; rallumé : tout revient', async () => {
    const u = await funded(5_000);
    expect(json(await req(null, 'GET', '/v1/status')).internalBalanceEnabled).toBe(true);

    const off = await req(admin, 'PATCH', '/v1/admin/controls', { wallet: { enabled: false, message: 'Portefeuille en pause.' } });
    expect(off.statusCode).toBe(200);
    expect(json(off).controls.wallet).toEqual({ enabled: false, message: 'Portefeuille en pause.' });

    for (const [method, url] of [
      ['GET', '/v1/wallet'],
      ['GET', '/v1/wallet/transactions'],
      ['POST', '/v1/wallet/recharge/preview'],
      ['POST', '/v1/wallet/transfer'],
      ['POST', '/v1/wallet/withdraw'],
    ] as const) {
      const r = await req(u, method, url, method === 'POST' ? { amount: 1_000 } : undefined);
      expect(r.statusCode, url).toBe(503);
      expect(json(r).error).toMatchObject({ code: 'SERVICE_DISABLED', message: 'Portefeuille en pause.', details: { service: 'wallet' } });
    }
    const status = json(await req(null, 'GET', '/v1/status'));
    expect(status.internalBalanceEnabled).toBe(false);
    expect(status.services.wallet).toEqual({ enabled: false, message: 'Portefeuille en pause.' });
    expect(json(await req(null, 'GET', '/v1/features')).internalBalance).toBe(false);
    // Le solde n'est ni supprimé ni modifié.
    const [b] = await t.ctx.db.select().from(balances).where(eq(balances.userId, u.user.id));
    expect(b!.balance).toBe(5_000);
    // Le Pont Direct continue.
    const q = await req(u, 'POST', '/v1/quotes', { amount: 1_000, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: '+22896000201' });
    expect(q.statusCode).toBe(201);
    // Journal d'audit.
    const logs = await t.ctx.db.select().from(adminAuditLogs).where(eq(adminAuditLogs.action, 'CONTROLS_UPDATE'));
    expect(logs.at(-1)!.details).toMatchObject({ changes: { 'wallet.enabled': { from: true, to: false } } });

    expect((await req(admin, 'PATCH', '/v1/admin/controls', { wallet: { enabled: true } })).statusCode).toBe(200);
    const w = await req(u, 'GET', '/v1/wallet');
    expect(w.statusCode).toBe(200);
    expect(json(w).balance).toBe(5_000);
    expect(json(await req(null, 'GET', '/v1/status')).internalBalanceEnabled).toBe(true);
  });

  it('ENABLE_INTERNAL_BALANCE=false : 404 tant que l’interrupteur n’est pas réglé, activable depuis /admin sans redéployer', async () => {
    const phone = '+22890999202';
    const app = await makeApp({ ENABLE_INTERNAL_BALANCE: 'false', ADMIN_PHONES: phone }, { fresh: true });
    try {
      const a = await login(app.app, phone);
      const r = (method: 'GET' | 'PATCH', url: string, payload?: unknown) =>
        app.app.inject({ method, url, headers: auth(a.token), ...(payload !== undefined ? { payload: payload as object } : {}) });
      expect(json(await r('GET', '/v1/wallet')).error.code).toBe('FEATURE_DISABLED');
      // Toucher un autre interrupteur ne fige pas le portefeuille.
      expect((await r('PATCH', '/v1/admin/controls', { maintenance: { enabled: false } })).statusCode).toBe(200);
      expect(json(await r('GET', '/v1/wallet')).error.code).toBe('FEATURE_DISABLED');
      expect((await r('PATCH', '/v1/admin/controls', { wallet: { enabled: true } })).statusCode).toBe(200);
      expect((await r('GET', '/v1/wallet')).statusCode).toBe(200);
      expect(json(await app.app.inject({ method: 'GET', url: '/v1/status' })).internalBalanceEnabled).toBe(true);
      expect((await r('PATCH', '/v1/admin/controls', { wallet: { enabled: false } })).statusCode).toBe(200);
      expect(json(await r('GET', '/v1/wallet')).error.code).toBe('SERVICE_DISABLED');
    } finally {
      await app.close();
    }
  });
});

describe('paiement QR : tarif réglable et interrupteur', () => {
  it('7 % + 50 FCFA par défaut, payés par le client ; revenus « Paiement QR » et partie double justes', async () => {
    const p = json(await req(null, 'GET', '/v1/pricing'));
    expect(p.fees.merchantQr).toEqual({ bps: 700, fixedFee: 50, minFee: 0 });
    const before = json(await req(admin, 'GET', '/v1/admin/overview?period=all')).revenue.bySource.merchantQr;

    const { owner, merchant, payer } = await merchantSetup();
    const r = await qrPay(owner, payer, 10_000);
    expect(r.statusCode).toBe(201);
    const tr = json(r);
    expect(tr).toMatchObject({ type: 'MERCHANT', amount: 10_000, fee: 750, total: 10_750 });
    await settle(t, tr.id, 'collect', 'SUCCEEDED');
    const payout = t.mock().findByTransfer(tr.id, 'payout')[0]!;
    expect(payout.request).toMatchObject({ msisdn: merchant.msisdn, amount: 10_000 }); // le marchand reçoit le montant exact
    await settle(t, tr.id, 'payout', 'SUCCEEDED');
    expect((await getTransfer(t.app, payer.token, tr.id)).status).toBe('COMPLETED');

    const ledger = await ledgerSummary(t.ctx.db, tr.id);
    expect(ledger.balanced).toBe(true);
    expect(ledger.byAccount[ACCOUNTS.customerFunds] ?? 0).toBe(0);
    const after = json(await req(admin, 'GET', '/v1/admin/overview?period=all')).revenue.bySource.merchantQr;
    expect(after.gross - (before?.gross ?? 0)).toBe(750);
    expect(json(await req(admin, 'POST', '/v1/admin/alerts/scan', {})).balanced).toBe(true);
  });

  it('modifiable dans /admin ; sous le coût MoneyFusion : confirmation exigée ; simulation appliquée au paiement', async () => {
    const low = await req(admin, 'PATCH', '/v1/admin/settings', { fees: { merchantQr: { bps: 100, fixedFee: 0 } } });
    expect(low.statusCode).toBe(409);
    expect(json(low).error.code).toBe('BELOW_PROVIDER_COST');
    expect(json(low).error.details.belowCost[0]).toMatchObject({ op: 'merchantQr' });

    const ok = await req(admin, 'PATCH', '/v1/admin/settings', { fees: { merchantQr: { bps: 800, fixedFee: 100 } } });
    expect(ok.statusCode).toBe(200);
    expect(json(ok).fees.merchantQr).toEqual({ bps: 800, fixedFee: 100, minFee: 0 });
    expect(json(await req(null, 'GET', '/v1/pricing')).fees.merchantQr.bps).toBe(800);

    const { owner, payer } = await merchantSetup();
    const r = await qrPay(owner, payer, 10_000);
    expect(json(r)).toMatchObject({ fee: 900, total: 10_900 });
    await req(admin, 'PATCH', '/v1/admin/settings', { fees: { merchantQr: { bps: 700, fixedFee: 50 } } });
  });

  it('interrupteur dédié : QR coupé (503), Pont Direct toujours ouvert', async () => {
    expect((await req(admin, 'PATCH', '/v1/admin/controls', { merchantQr: { enabled: false, message: '' } })).statusCode).toBe(200);
    try {
      const { owner, payer } = await merchantSetup();
      const r = await qrPay(owner, payer, 5_000);
      expect(r.statusCode).toBe(503);
      expect(json(r).error).toMatchObject({ code: 'SERVICE_DISABLED', message: 'Le paiement par QR code est momentanément indisponible.' });
      const q = await req(payer, 'POST', '/v1/quotes', { amount: 1_000, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: '+22896000202' });
      expect(q.statusCode).toBe(201);
      expect(json(await req(null, 'GET', '/v1/status')).services.merchantQr.enabled).toBe(false);
    } finally {
      await req(admin, 'PATCH', '/v1/admin/controls', { merchantQr: { enabled: true } });
    }
  });
});

describe('remboursement support : ligne dans l’historique du portefeuille', () => {
  it('« Remboursement ViraChap » : entrée verte (IN), montant crédité, sans double écriture', async () => {
    const u = await login(t.app, nextPhone());
    const q = await req(u, 'POST', '/v1/quotes', { amount: 10_000, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: '+22896000203' });
    const tr = json(await postTransfer(t.app, u.token, { quoteId: json(q).quoteId, sourceMsisdn: u.user.phone, pin: PIN }, key()));
    t.mock().behavior.payout = 'reject';
    try {
      await settle(t, tr.id, 'collect', 'SUCCEEDED');
    } finally {
      t.mock().behavior.payout = 'ok';
    }
    const r = await req(admin, 'POST', `/v1/admin/transactions/${tr.id}/refund-to-balance`, { note: 'Versement refusé par Flooz' });
    expect(r.statusCode).toBe(200);
    expect(json(await req(admin, 'POST', `/v1/admin/transactions/${tr.id}/refund-to-balance`, { note: 'double clic' })).refund.replayed).toBe(true);

    const w = json(await req(u, 'GET', '/v1/wallet'));
    expect(w.balance).toBe(10_750);
    const lines = w.transactions.filter((x: { type: string }) => x.type === 'SUPPORT_REFUND');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ type: 'SUPPORT_REFUND', status: 'COMPLETED', direction: 'IN', amount: 10_750, fee: 0, total: 10_750, transferId: tr.id });
    // La note interne du support n'est pas montrée au client.
    expect(JSON.stringify(lines[0])).not.toContain('Flooz');
    expect(json(await req(u, 'GET', `/v1/wallet/transactions/${lines[0].id}`)).type).toBe('SUPPORT_REFUND');
    // Toujours une seule écriture de crédit sur le solde : la partie double est intacte.
    expect(await accountBalance(t.ctx.db, ACCOUNTS.balance(u.user.id))).toBe(10_750);
    expect(json(await req(admin, 'POST', '/v1/admin/alerts/scan', {})).balanced).toBe(true);
  });
});

describe('derrière Vercel + Fly.io : IP réelle', () => {
  it('TRUST_PROXY=2 : la limite SMS par IP lit l’adresse écrite par Vercel, pas celle du relais', async () => {
    expect(loadEnv({ NODE_ENV: 'test', TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    expect(loadEnv({ NODE_ENV: 'test', TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
    expect(loadEnv({ NODE_ENV: 'test' }).TRUST_PROXY).toBe(false);
    expect(() => loadEnv({ NODE_ENV: 'test', TRUST_PROXY: 'abc' })).toThrow(/TRUST_PROXY/);

    const app = await makeApp({ TRUST_PROXY: '2' }, { fresh: true });
    try {
      // Client 41.1.2.3 → Vercel (76.76.21.21) → proxy Fly (socket 172.16.0.2).
      const r = await app.app.inject({
        method: 'POST',
        url: '/v1/auth/otp/request',
        payload: { phone: '+22890999203' },
        remoteAddress: '172.16.0.2',
        headers: { 'x-forwarded-for': '41.1.2.3, 76.76.21.21' },
      });
      expect(r.statusCode).toBe(200);
      const [log] = await app.ctx.db.select().from(smsLogs).where(and(eq(smsLogs.ipHash, smsFingerprint(app.ctx, 'ip:41.1.2.3'))));
      expect(log).toBeTruthy();
    } finally {
      await app.close();
    }
  });
});
