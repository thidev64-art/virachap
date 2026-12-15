import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import type { AppContext } from '../src/context.js';
import { type Database, openDatabase } from '../src/db/index.js';
import { MockProvider } from '../src/providers/mock.js';
import type { MockWebhook } from '../src/providers/mock.js';

export const PIN = '4826';

export interface TestApp {
  app: FastifyInstance;
  ctx: AppContext;
  mock: (name?: string) => MockProvider;
  close: () => Promise<void>;
}

let shared: Promise<Database> | undefined;
/** One in-memory PGlite per test file (vitest forks isolate files); tests use distinct phone numbers. */
export const sharedDatabase = () => (shared ??= openDatabase({ pgliteDir: 'memory' }));

export async function makeApp(over: Record<string, string> = {}, opts: { fresh?: boolean } = {}): Promise<TestApp> {
  const env = loadEnv({
    NODE_ENV: 'test',
    PROVIDERS: 'mock',
    MOCK_AUTO_SETTLE_MS: '-1',
    RATE_LIMIT_ENABLED: 'false',
    PGLITE_DIR: 'memory',
    ...over,
  });
  const { app, ctx } = opts.fresh ? await buildApp({ env }) : await buildApp({ env, database: await sharedDatabase() });
  await app.ready();
  return {
    app,
    ctx,
    mock: (name = 'mock') => {
      const p = ctx.router.get(name);
      if (!(p instanceof MockProvider)) throw new Error(`no mock ${name}`);
      return p;
    },
    close: () => app.close(),
  };
}

export const json = <T = any>(res: LightMyRequestResponse): T => res.json() as T;

export async function login(app: FastifyInstance, phone = '+22890000001', pin: string | null = PIN) {
  const r1 = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });
  if (r1.statusCode !== 200) throw new Error(`otp request ${r1.statusCode} ${r1.body}`);
  const code = json(r1).devCode as string;
  const r2 = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code } });
  if (r2.statusCode !== 200) throw new Error(`otp verify ${r2.statusCode} ${r2.body}`);
  const token = json(r2).accessToken as string;
  const refresh = r2.cookies.find((c) => c.name === 'vc_refresh')!.value;
  if (pin) {
    const r3 = await app.inject({ method: 'POST', url: '/v1/auth/pin', headers: auth(token), payload: { pin } });
    if (r3.statusCode !== 200) throw new Error(`pin ${r3.statusCode} ${r3.body}`);
  }
  return { token, refresh, user: json(r2).user };
}

export const auth = (token: string) => ({ authorization: `Bearer ${token}` });

export async function quote(app: FastifyInstance, token: string, p: Partial<{ amount: number; from: string; to: string; recipientMsisdn: string }> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/quotes',
    headers: auth(token),
    payload: { amount: 10_000, from: 'TMONEY', to: 'FLOOZ', recipientMsisdn: '+22896000001', ...p },
  });
  if (res.statusCode !== 201) throw new Error(`quote ${res.statusCode} ${res.body}`);
  return json(res);
}

export function postTransfer(app: FastifyInstance, token: string, body: Record<string, unknown>, key: string) {
  return app.inject({ method: 'POST', url: '/v1/transfers', headers: { ...auth(token), 'idempotency-key': key }, payload: body });
}

export function deliver(app: FastifyInstance, provider: string, hook: MockWebhook) {
  return app.inject({ method: 'POST', url: `/v1/webhooks/${provider}`, payload: hook.payload, headers: hook.headers });
}

export async function getTransfer(app: FastifyInstance, token: string, id: string) {
  return json(await app.inject({ method: 'GET', url: `/v1/transfers/${id}`, headers: auth(token) }));
}

let n = 0;
export const key = () => `test-key-${Date.now()}-${n++}`;
