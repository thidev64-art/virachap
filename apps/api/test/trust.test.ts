import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { numberReports } from '../src/db/schema.js';
import { impersonates } from '../src/modules/profiles/routes.js';
import { REPORT_THRESHOLD } from '../src/modules/trust/service.js';
import { auth, json, key, login, makeApp, PIN, postTransfer, quote, type TestApp } from './helpers.js';

let t: TestApp;
type U = Awaited<ReturnType<typeof login>>;
let ama: U;
let yao: U;

const SCAMMER = '+22896555001'; // Flooz, sans compte ViraChap

const check = async (u: U, msisdn: string) => json(await t.app.inject({ method: 'GET', url: `/v1/recipients/check?msisdn=${encodeURIComponent(msisdn)}`, headers: auth(u.token) }));
const report = (u: U, msisdn: string, reason = 'FAKE_REFUND') => t.app.inject({ method: 'POST', url: '/v1/reports', headers: auth(u.token), payload: { msisdn, reason } });

async function sendTo(u: U, recipientMsisdn: string) {
  const q = await quote(t.app, u.token, { amount: 2_000, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn });
  const r = await postTransfer(t.app, u.token, { quoteId: q.quoteId, sourceMsisdn: u.user.phone, pin: PIN }, key());
  expect(r.statusCode).toBeLessThan(300);
}

beforeAll(async () => {
  t = await makeApp();
  ama = await login(t.app, '+22890555000');
  yao = await login(t.app, '+22896555002'); // Flooz : son numéro de connexion est vérifié par SMS
  await t.app.inject({ method: 'PATCH', url: '/v1/me', headers: auth(yao.token), payload: { displayName: 'Yao Agbeko', username: 'yao_t' } });
});
afterAll(() => t.close());

describe('vérification du destinataire', () => {
  it('nouveau numéro inconnu : ni nom, ni historique', async () => {
    const c = await check(ama, SCAMMER);
    expect(c).toMatchObject({ msisdn: SCAMMER, network: 'FLOOZ', self: false, known: false, sentCount: 0, user: null, reports: 0, canReport: false });
  });

  it('montre le nom ViraChap seulement pour un numéro de connexion vérifié', async () => {
    const c = await check(ama, yao.user.phone);
    expect(c.user).toMatchObject({ displayName: 'Yao Agbeko', username: 'yao_t' });
    expect(c.user.memberSince).toBeTruthy();

    // Un numéro simplement lié (non prouvé) à un compte ne révèle jamais de nom.
    await t.app.inject({ method: 'POST', url: '/v1/wallets', headers: auth(yao.token), payload: { network: 'FLOOZ', msisdn: '+22896555009' } });
    expect((await check(ama, '+22896555009')).user).toBeNull();
  });

  it('mon propre numéro est reconnu', async () => {
    expect(await check(ama, ama.user.phone)).toMatchObject({ self: true, known: true, user: null });
  });

  it('refuse un numéro invalide', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/v1/recipients/check?msisdn=123', headers: auth(ama.token) });
    expect(r.statusCode).toBe(400);
  });
});

describe('signalements', () => {
  it('impossible de signaler un numéro à qui on n’a jamais envoyé d’argent', async () => {
    expect(json(await report(ama, SCAMMER)).error.code).toBe('REPORT_NOT_ALLOWED');
    expect(json(await report(ama, ama.user.phone)).error.code).toBe('SELF_REPORT');
  });

  it('un signalement par personne, affiché seulement au-delà du seuil, retirable', async () => {
    await sendTo(ama, SCAMMER);
    const r = await report(ama, SCAMMER);
    expect(r.statusCode).toBe(201);
    expect(json(r)).toMatchObject({ myReport: 'FAKE_REFUND', canReport: true, reports: 0 }); // 1 < seuil : rien d'affiché
    expect(json(await report(ama, SCAMMER, 'SCAM')).myReport).toBe('SCAM'); // remplace, ne cumule pas

    // D'autres victimes signalent aussi.
    for (let i = 1; i < REPORT_THRESHOLD; i++) {
      const v = await login(t.app, `+2289055510${i}`);
      await sendTo(v, SCAMMER);
      expect((await report(v, SCAMMER, 'FAKE_REFUND')).statusCode).toBe(201);
    }
    const c = await check(yao, SCAMMER);
    expect(c.reports).toBe(REPORT_THRESHOLD);
    expect(c.reportReasons).toEqual(['FAKE_REFUND', 'SCAM']);
    expect(c.myReport).toBeNull();

    const w = json(await t.app.inject({ method: 'POST', url: '/v1/reports/withdraw', headers: auth(ama.token), payload: { msisdn: SCAMMER } }));
    expect(w).toMatchObject({ myReport: null, reports: 0 });
  });

  it('les vieux signalements ne comptent plus', async () => {
    await t.ctx.db.update(numberReports).set({ createdAt: new Date(Date.now() - 200 * 24 * 3600 * 1000) });
    expect((await check(yao, SCAMMER)).reports).toBe(0);
  });
});

describe('noms réservés', () => {
  it('refuse les noms qui imitent un opérateur ou un service client', async () => {
    for (const name of ['Service Client Moov', 'Agent T-Money', 'Flooz Officiel', 'MIXX by Yas', 'Sécurité ViraChap']) {
      expect(impersonates(name)).toBe(true);
      const r = await t.app.inject({ method: 'PATCH', url: '/v1/me', headers: auth(ama.token), payload: { displayName: name } });
      expect(json(r).error.code).toBe('DISPLAY_NAME_RESERVED');
    }
    for (const name of ['Yasmine Kodjo', 'Afi Agbo', 'Kossi Mensah', 'Supportine']) expect(impersonates(name)).toBe(false);
  });
});
