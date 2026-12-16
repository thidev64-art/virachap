import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { otpChallenges } from '../src/db/schema.js';
import { auth, json, login, makeApp, PIN, type TestApp } from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await makeApp();
});
afterEach(async () => {
  await t.close();
});

const requestOtp = (phone: string) => t.app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });
const verify = (phone: string, code: string) => t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code } });

describe('OTP', () => {
  it('logs in with the dev code, sets refresh cookie, auto-links the login number', async () => {
    const r = await requestOtp('90 00 00 01');
    expect(r.statusCode).toBe(200);
    const { devCode, sent } = json(r);
    expect(sent).toBe(true);
    expect(devCode).toMatch(/^\d{6}$/);
    const v = await verify('+22890000001', devCode);
    expect(v.statusCode).toBe(200);
    const body = json(v);
    expect(body.needsPin).toBe(true);
    expect(body.user.phone).toBe('+22890000001');
    const cookie = v.cookies.find((c) => c.name === 'vc_refresh')!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('Strict');
    const me = json(await t.app.inject({ method: 'GET', url: '/v1/me', headers: auth(body.accessToken) }));
    expect(me.wallets).toEqual([expect.objectContaining({ network: 'TMONEY', msisdn: '+22890000001' })]);
  });

  it('rejects invalid phone numbers', async () => {
    const r = await requestOtp('+33612345678');
    expect(r.statusCode).toBe(400);
    expect(json(r).error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces the resend cooldown', async () => {
    expect((await requestOtp('+22890000002')).statusCode).toBe(200);
    const r = await requestOtp('+22890000002');
    expect(r.statusCode).toBe(429);
    expect(json(r).error.code).toBe('OTP_COOLDOWN');
  });

  it('locks the code after 5 wrong attempts (even the right code then fails)', async () => {
    const { devCode } = json(await requestOtp('+22890000003'));
    const wrong = devCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) {
      const r = await verify('+22890000003', wrong);
      expect(json(r).error.code).toBe('OTP_INVALID');
    }
    const fifth = await verify('+22890000003', wrong);
    expect(json(fifth).error.code).toBe('OTP_LOCKED');
    const right = await verify('+22890000003', devCode);
    expect(right.statusCode).toBe(429);
    expect(json(right).error.code).toBe('OTP_LOCKED');
  });

  it('rejects expired codes and single-use codes', async () => {
    const { devCode } = json(await requestOtp('+22890000004'));
    await t.ctx.db.update(otpChallenges).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(otpChallenges.phone, '+22890000004'));
    expect(json(await verify('+22890000004', devCode)).error.code).toBe('OTP_EXPIRED');

    await t.ctx.db.update(otpChallenges).set({ createdAt: new Date(Date.now() - 120_000) }).where(eq(otpChallenges.phone, '+22890000004'));
    const { devCode: c2 } = json(await requestOtp('+22890000004'));
    expect((await verify('+22890000004', c2)).statusCode).toBe(200);
    expect(json(await verify('+22890000004', c2)).error.code).toBe('OTP_INVALID');
  });

  it('production: fails fast on missing secrets, and never returns devCode', async () => {
    const { loadEnv } = await import('../src/config/env.js');
    const { buildApp } = await import('../src/app.js');
    const { openDatabase } = await import('../src/db/index.js');
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
    expect(() =>
      loadEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', JWT_SECRET: 'change-me-change-me-change-me-change-me', PROVIDERS: 'mock' }),
    ).toThrow(/JWT_SECRET/);
    const strong = 'k3J9vQ2mX7pL4tR8wZ1nB6cF0hD5gY2s';
    const { generateVAPIDKeys } = await import('web-push');
    const k = generateVAPIDKeys();
    const vapid = { VAPID_PUBLIC_KEY: k.publicKey, VAPID_PRIVATE_KEY: k.privateKey, VAPID_SUBJECT: 'https://virachap.tg' };
    expect(() => loadEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x' })).toThrow(/VAPID/);
    const env = loadEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://unused',
      JWT_SECRET: strong,
      MERCHANT_QR_SECRET: `${strong}x`,
      CORS_ORIGINS: 'https://app.virachap.tg',
      PUBLIC_API_URL: 'https://api.virachap.tg',
      PROVIDERS: 'moneroo',
      MONEROO_SECRET_KEY: 'sk_test',
      MONEROO_WEBHOOK_SECRET: 'whsec_0123456789abcdef',
      ...vapid,
      LOG_LEVEL: 'silent',
    });
    const database = await openDatabase({ pgliteDir: 'memory' });
    const { app } = await buildApp({ env, database });
    try {
      const r = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: '+22890000099' } });
      expect(r.statusCode).toBe(200);
      expect(json(r).devCode).toBeUndefined();
    } finally {
      await app.close();
      await database.close();
    }
  });
});

describe('PIN', () => {
  it('requires auth, rejects weak PINs, and locks after 5 failures', async () => {
    const { token } = await login(t.app, '+22890000010', null);
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/pin', payload: { pin: PIN } })).statusCode).toBe(401);
    const weak = await t.app.inject({ method: 'POST', url: '/v1/auth/pin', headers: auth(token), payload: { pin: '1234' } });
    expect(json(weak).error.code).toBe('WEAK_PIN');
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/pin', headers: auth(token), payload: { pin: PIN } })).statusCode).toBe(200);
    // Setting again without currentPin is refused.
    expect(json(await t.app.inject({ method: 'POST', url: '/v1/auth/pin', headers: auth(token), payload: { pin: '9371' } })).error.code).toBe('PIN_ALREADY_SET');

    const change = (currentPin: string) =>
      t.app.inject({ method: 'POST', url: '/v1/auth/pin', headers: auth(token), payload: { pin: '9371', currentPin } });
    for (let i = 0; i < 4; i++) expect(json(await change('0001')).error.code).toBe('INVALID_PIN');
    const fifth = await change('0001');
    expect(fifth.statusCode).toBe(423);
    expect(json(fifth).error.code).toBe('PIN_LOCKED');
    // Correct PIN is refused while locked.
    expect(json(await change(PIN)).error.code).toBe('PIN_LOCKED');
  });
});

describe('refresh tokens', () => {
  it('rotates and detects reuse (whole family revoked)', async () => {
    const { refresh } = await login(t.app, '+22890000020');
    const r1 = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { vc_refresh: refresh } });
    expect(r1.statusCode).toBe(200);
    expect(json(r1).accessToken).toBeTruthy();
    const rotated = r1.cookies.find((c) => c.name === 'vc_refresh')!.value;
    expect(rotated).not.toBe(refresh);

    // Reuse of the old token -> family revoked.
    const reuse = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { vc_refresh: refresh } });
    expect(reuse.statusCode).toBe(401);
    expect(json(reuse).error.code).toBe('REFRESH_REUSED');
    // The legit rotated token is now revoked too.
    const after = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { vc_refresh: rotated } });
    expect(after.statusCode).toBe(401);
  });

  it('logout revokes the session', async () => {
    const { refresh } = await login(t.app, '+22890000021');
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/logout', cookies: { vc_refresh: refresh } })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { vc_refresh: refresh } })).statusCode).toBe(401);
  });

  it('rejects forged access tokens', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/v1/me', headers: auth('eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.') });
    expect(r.statusCode).toBe(401);
    expect(json(r).error.code).toBe('INVALID_TOKEN');
  });
});
