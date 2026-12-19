import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import type { AppContext } from '../src/context.js';
import { adminAlerts, otpChallenges, smsLogs } from '../src/db/schema.js';
import { assertSingleSegment, gsm7Length, otpMessage, SmsError, SmsProProvider } from '../src/lib/sms.js';
import { requestOtp } from '../src/modules/auth/service.js';
import { smsFingerprint } from '../src/modules/auth/smsLog.js';
import { auth, json, login } from './helpers.js';

const URL = 'https://api.smspro.africa/v1/send';
const KEY = 'test-smspro-key';

type Call = { url: string; init: RequestInit; body: Record<string, unknown> };

/** Faux SMSPro : enregistre les appels ; `reply` décide de la réponse. */
function fakeSmsPro(reply: () => Response | Promise<Response> = () => Response.json({ status: 'sent', messageId: `msg_${Math.random().toString(36).slice(2)}` })) {
  const calls: Call[] = [];
  const state = { reply };
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init!, body: JSON.parse(String(init?.body ?? '{}')) });
    return state.reply();
  }) as typeof fetch;
  const provider = new SmsProProvider({ apiKey: KEY, senderId: 'ViraChap', apiUrl: URL, costPerSegment: 12, fetch: fetchImpl });
  return { provider, calls, state };
}

const ADMIN = '+22890999001';
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function app(sms: SmsProProvider, over: Record<string, string> = {}) {
  const env = loadEnv({
    NODE_ENV: 'test',
    PROVIDERS: 'mock',
    MOCK_AUTO_SETTLE_MS: '-1',
    RATE_LIMIT_ENABLED: 'false',
    PGLITE_DIR: 'memory',
    ADMIN_PHONES: ADMIN,
    ...over,
  });
  const built = await buildApp({ env, smsProvider: sms });
  await built.app.ready();
  close = () => built.app.close();
  const req = (phone: string, remoteAddress?: string) =>
    built.app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone }, ...(remoteAddress ? { remoteAddress } : {}) });
  const verify = (phone: string, code: string) => built.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code } });
  return { ...built, req, verify };
}

const logsFor = (ctx: AppContext) => ctx.db.select().from(smsLogs);
/** Recule les codes déjà demandés pour ce numéro (évite d'attendre le délai de 60 s). */
const age = (ctx: AppContext, phone: string, ms: number) =>
  ctx.db.update(otpChallenges).set({ createdAt: new Date(Date.now() - ms) }).where(eq(otpChallenges.phone, phone));

describe('message SMS : 1 seul segment GSM-7', () => {
  it('le texte OTP tient en GSM-7 et en moins de 160 caractères', () => {
    const text = otpMessage('123456');
    expect(text).toBe('ViraChap : votre code est 123456. Valable 5 min. Ne le partagez jamais.');
    expect(gsm7Length(text)).toBe(text.length);
    expect(text.length).toBeLessThanOrEqual(160);
    expect(() => assertSingleSegment(text)).not.toThrow();
  });

  it('refuse un texte qui passerait en UCS-2 ou en plusieurs segments', () => {
    expect(gsm7Length('Votre côte')).toBeNull();
    expect(() => assertSingleSegment('Code 🔒 123456')).toThrow(SmsError);
    expect(() => assertSingleSegment('a'.repeat(161))).toThrow(/160/);
    expect(gsm7Length('€')).toBe(2);
  });
});

describe('SmsProProvider', () => {
  it('POST JSON avec Bearer, { sender, phone, content, type: OTP } ; lit messageId ou id', async () => {
    const f = fakeSmsPro(() => Response.json({ status: 'sent', messageId: 'abc123' }));
    expect(await f.provider.send('+22890000001', 'bonjour')).toEqual({ providerMessageId: 'abc123' });
    const c = f.calls[0]!;
    expect(c.url).toBe(URL);
    expect(c.init.method).toBe('POST');
    expect((c.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect((c.init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(c.body).toEqual({ sender: 'ViraChap', phone: '+22890000001', content: 'bonjour', type: 'OTP' });

    f.state.reply = () => Response.json({ id: 'msg_9' });
    expect(await f.provider.send('+22890000001', 'x')).toEqual({ providerMessageId: 'msg_9' });
  });

  it('HTTP en erreur, refus explicite ou réseau coupé : SmsError', async () => {
    const f = fakeSmsPro(() => Response.json({ message: 'unauthorized' }, { status: 401 }));
    await expect(f.provider.send('+22890000001', 'x')).rejects.toMatchObject({ code: 'SMSPRO_HTTP_401' });
    f.state.reply = () => Response.json({ status: 'failed' });
    await expect(f.provider.send('+22890000001', 'x')).rejects.toMatchObject({ code: 'SMSPRO_REJECTED' });
    f.state.reply = () => {
      throw new TypeError('fetch failed');
    };
    await expect(f.provider.send('+22890000001', 'x')).rejects.toMatchObject({ code: 'SMSPRO_NETWORK' });
  });

  it('production : refuse de démarrer avec SMS_PROVIDER=smspro sans clé', () => {
    const base = { NODE_ENV: 'production', SMS_PROVIDER: 'smspro' };
    expect(() => loadEnv(base)).toThrow(/SMSPRO_API_KEY/);
    try {
      loadEnv({ ...base, SMSPRO_API_KEY: KEY });
    } catch (e) {
      expect((e as Error).message).not.toMatch(/SMSPRO_API_KEY/);
    }
    // Dev : pas d'exigence (repli sur le mock).
    expect(() => loadEnv({ NODE_ENV: 'development', SMS_PROVIDER: 'smspro' })).not.toThrow();
  });
});

describe('envoi des codes par SMSPro', () => {
  it('envoi réussi : 1 appel, le code dans le SMS, journal SENT à 12 FCFA sans numéro en clair', async () => {
    const f = fakeSmsPro(() => Response.json({ status: 'sent', messageId: 'mid-1' }));
    const t = await app(f.provider);
    const r = await t.req('+22890100001');
    expect(r.statusCode).toBe(200);
    const { devCode } = json(r);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.body.phone).toBe('+22890100001');
    expect(f.calls[0]!.body.content).toBe(otpMessage(devCode));
    expect(gsm7Length(String(f.calls[0]!.body.content))).toBeLessThanOrEqual(160);

    const [log] = await logsFor(t.ctx);
    expect(log).toMatchObject({ status: 'SENT', provider: 'smspro', purpose: 'OTP', providerMessageId: 'mid-1', costFcfa: 12, segments: 1, errorCode: null });
    expect(log!.phoneMasked).not.toContain('90100001');
    expect(log!.phoneHash).not.toContain('90100001');
    expect(log!.completedAt).toBeInstanceOf(Date);
    expect((await t.verify('+22890100001', devCode)).statusCode).toBe(200);
  });

  it('numéro hors Togo : refusé, aucun SMS ni journal', async () => {
    const f = fakeSmsPro();
    const t = await app(f.provider);
    for (const p of ['+33612345678', '+2250707070707', '+229 97 00 00 00']) {
      const r = await t.req(p);
      expect(r.statusCode).toBe(400);
    }
    await expect(requestOtp(t.ctx, '+33612345678')).rejects.toMatchObject({ code: 'PHONE_NOT_ALLOWED' });
    expect(f.calls).toHaveLength(0);
    expect(await logsFor(t.ctx)).toHaveLength(0);
  });

  it('délai de 60 s, puis 5 par heure et 10 par jour par numéro', async () => {
    const f = fakeSmsPro();
    const t = await app(f.provider);
    const phone = '+22890100002';
    expect((await t.req(phone)).statusCode).toBe(200);
    const again = await t.req(phone);
    expect(again.statusCode).toBe(429);
    expect(json(again).error.code).toBe('OTP_COOLDOWN');
    expect(f.calls).toHaveLength(1);

    // 5 codes dans l'heure (espacés de plus de 60 s).
    for (let i = 0; i < 4; i++) {
      await age(t.ctx, phone, 61_000);
      expect((await t.req(phone)).statusCode).toBe(200);
    }
    await age(t.ctx, phone, 61_000);
    const hour = await t.req(phone);
    expect(json(hour).error.code).toBe('OTP_TOO_MANY');
    expect(f.calls).toHaveLength(5);

    // Les 5 premiers ont plus d'une heure : 5 de plus passent, puis plafond journalier (10).
    await age(t.ctx, phone, 2 * 60 * 60 * 1000);
    for (let i = 0; i < 5; i++) {
      expect((await t.req(phone)).statusCode).toBe(200);
      await t.ctx.db
        .update(otpChallenges)
        .set({ createdAt: new Date(Date.now() - 61 * 60 * 1000) })
        .where(and(eq(otpChallenges.phone, phone)));
    }
    const day = await t.req(phone);
    expect(day.statusCode).toBe(429);
    expect(json(day).error.code).toBe('OTP_DAILY_LIMIT');
    expect(f.calls).toHaveLength(10);
  });

  it('plafond par adresse IP (15 / heure) quand la limitation est active', async () => {
    const f = fakeSmsPro();
    const t = await app(f.provider, { RATE_LIMIT_ENABLED: 'true' });
    const ipHash = smsFingerprint(t.ctx, 'ip:10.1.2.3');
    await t.ctx.db.insert(smsLogs).values(
      Array.from({ length: 15 }, (_, i) => ({ phoneMasked: '+228******0' + (i % 10), phoneHash: `h${i}`, ipHash, provider: 'smspro', status: 'SENT' as const, costFcfa: 12 })),
    );
    const blocked = await t.req('+22890100003', '10.1.2.3');
    expect(blocked.statusCode).toBe(429);
    expect(json(blocked).error.code).toBe('SMS_IP_LIMIT');
    expect(f.calls).toHaveLength(0);
    // Une autre connexion n'est pas concernée.
    expect((await t.req('+22890100003', '10.9.9.9')).statusCode).toBe(200);
    const [log] = await t.ctx.db.select().from(smsLogs).where(eq(smsLogs.ipHash, smsFingerprint(t.ctx, 'ip:10.9.9.9')));
    expect(log?.status).toBe('SENT');
  });

  it('code invalidé après 5 faux essais, à expiration, ou remplacé par un nouveau', async () => {
    const f = fakeSmsPro();
    const t = await app(f.provider);
    const a = '+22890100004';
    const { devCode } = json(await t.req(a));
    const wrong = devCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect(json(await t.verify(a, wrong)).error.code).toBe('OTP_INVALID');
    expect(json(await t.verify(a, wrong)).error.code).toBe('OTP_LOCKED');
    expect(json(await t.verify(a, devCode)).error.code).toBe('OTP_LOCKED');

    const b = '+22890100005';
    const { devCode: c1 } = json(await t.req(b));
    await t.ctx.db.update(otpChallenges).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(otpChallenges.phone, b));
    expect(json(await t.verify(b, c1)).error.code).toBe('OTP_EXPIRED');

    const c = '+22890100006';
    const { devCode: old } = json(await t.req(c));
    await age(t.ctx, c, 61_000);
    const { devCode: fresh } = json(await t.req(c));
    if (old !== fresh) expect(json(await t.verify(c, old)).error.code).toBe('OTP_INVALID');
    expect((await t.verify(c, fresh)).statusCode).toBe(200);
    // Usage unique.
    expect(json(await t.verify(c, fresh)).error.code).toBe('OTP_INVALID');
  });
});

describe('échecs SMSPro : journal, délai non consommé, alerte CRITICAL', () => {
  it("échec : 503, code annulé, nouvel essai immédiat permis ; 3 d'affilée : une seule alerte CRITICAL", async () => {
    const f = fakeSmsPro(() => Response.json({ error: 'insufficient credits' }, { status: 402 }));
    const t = await app(f.provider);
    const phone = '+22890100007';

    for (let i = 1; i <= 2; i++) {
      const r = await t.req(phone);
      expect(r.statusCode).toBe(503);
      expect(json(r).error.code).toBe('SMS_UNAVAILABLE');
    }
    // Aucun code en attente ; le délai de 60 s n'a pas été consommé.
    expect(await t.ctx.db.select().from(otpChallenges).where(eq(otpChallenges.phone, phone))).toHaveLength(0);
    expect(await t.ctx.db.select().from(adminAlerts).where(eq(adminAlerts.type, 'SMS_PROVIDER_DOWN'))).toHaveLength(0);

    expect((await t.req(phone)).statusCode).toBe(503);
    expect((await t.req('+22890100008')).statusCode).toBe(503);
    const alerts = await t.ctx.db.select().from(adminAlerts).where(eq(adminAlerts.type, 'SMS_PROVIDER_DOWN'));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ severity: 'CRITICAL', isResolved: false, dedupeKey: 'SMS_PROVIDER_DOWN:smspro' });
    expect(alerts[0]!.metadata).toMatchObject({ provider: 'smspro' });

    const logs = await logsFor(t.ctx);
    expect(logs).toHaveLength(4);
    expect(logs.every((l) => l.status === 'FAILED' && l.errorCode === 'SMSPRO_HTTP_402' && l.costFcfa === 0)).toBe(true);

    // Retour à la normale : le code part tout de suite, la série est remise à zéro.
    f.state.reply = () => Response.json({ status: 'sent', messageId: 'ok-1' });
    const ok = await t.req(phone);
    expect(ok.statusCode).toBe(200);
    expect((await t.verify(phone, json(ok).devCode)).statusCode).toBe(200);
  });
});

describe('/admin : suivi des SMS', () => {
  it('compteurs du jour et du mois, coût, taux de succès, série en cours ; réservé aux admins', async () => {
    const f = fakeSmsPro();
    const t = await app(f.provider);
    const admin = await login(t.app, ADMIN);
    const user = await login(t.app, '+22890100009');
    f.state.reply = () => Response.json({ status: 'failed' }, { status: 500 });
    expect((await t.req('+22890100010')).statusCode).toBe(503);

    expect((await t.app.inject({ method: 'GET', url: '/v1/admin/system/sms', headers: auth(user.token) })).statusCode).toBe(403);
    const r = await t.app.inject({ method: 'GET', url: '/v1/admin/system/sms', headers: auth(admin.token) });
    expect(r.statusCode).toBe(200);
    const s = json(r);
    expect(s.provider).toBe('smspro');
    expect(s.live).toBe(true);
    expect(s.costPerSms).toBe(12);
    expect(s.today).toMatchObject({ sent: 2, failed: 1, cost: 24 });
    expect(s.month).toMatchObject({ sent: 2, failed: 1, cost: 24, successRate: 66.7 });
    expect(s.failureStreak).toBe(1);
    expect(s.alertThreshold).toBe(3);
    expect(s.recent).toHaveLength(3);
    expect(s.recent[0]).toMatchObject({ status: 'FAILED', errorCode: 'SMSPRO_HTTP_500', costFcfa: 0 });
    expect(JSON.stringify(s)).not.toContain('90100009');
  });
});
