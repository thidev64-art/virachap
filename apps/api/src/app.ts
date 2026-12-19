import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { type Env, loadEnv } from './config/env.js';
import type { AppContext } from './context.js';
import { type Database, openDatabase } from './db/index.js';
import { startReconciler } from './jobs/reconciler.js';
import { AppError } from './lib/errors.js';
import { MockSmsProvider, type SmsProvider, SmsProProvider } from './lib/sms.js';
import { authRoutes } from './modules/auth/routes.js';
import { TokenService } from './modules/auth/tokens.js';
import { healthRoutes } from './modules/health/routes.js';
import { merchantRoutes } from './modules/merchant/routes.js';
import { TransferProcessor } from './modules/transfers/processor.js';
import { transferRoutes } from './modules/transfers/routes.js';
import { walletRoutes } from './modules/wallets/routes.js';
import { profileRoutes } from './modules/profiles/routes.js';
import { webhookRoutes } from './modules/webhooks/routes.js';
import { Notifier } from './modules/notifications/notifier.js';
import { notificationRoutes } from './modules/notifications/routes.js';
import { requestRoutes } from './modules/requests/routes.js';
import { trustRoutes } from './modules/trust/routes.js';
import { balanceRoutes } from './modules/balance/routes.js';
import { adminRoutes } from './modules/admin/routes.js';
import { controlAdminRoutes, controlPublicRoutes } from './modules/control/routes.js';
import { SettingsStore } from './modules/control/settings.js';
import { AlertCenter, ExternalAlertSink } from './modules/control/alerts.js';
import { providerStreakAlert } from './modules/control/fraud.js';
import { startAlertScan } from './jobs/alerts.js';
import { FakePushSender, type PushSender, resolveVapid, WebPushSender } from './modules/notifications/sender.js';
import { createProviders, createRouter, MockProvider } from './providers/index.js';

export interface BuildOptions {
  env?: Env;
  database?: Database;
  /** Tests : remplace l'envoi réel vers Apple/Google. */
  pushSender?: PushSender;
  /** Tests : remplace la passerelle SMS. */
  smsProvider?: SmsProvider;
}

function loggerOptions(env: Env): FastifyServerOptions['logger'] {
  return {
    level: env.LOG_LEVEL ?? (env.isTest ? 'silent' : env.isProd ? 'info' : 'debug'),
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["idempotency-key"]',
        'res.headers["set-cookie"]',
        '*.phone',
        '*.msisdn',
        '*.sourceMsisdn',
        '*.recipientMsisdn',
        '*.pin',
        '*.currentPin',
        '*.code',
        '*.token',
        '*.accessToken',
        '*.refreshToken',
        '*.secret',
        '*.password',
        '*.qr',
      ],
      censor: '[REDACTED]',
    },
    serializers: {
      // Never log bodies or query strings (they carry phone numbers, PINs, signed tokens).
      req: (req: { id: string; method: string; url: string; ip?: string }) => ({ id: req.id, method: req.method, url: req.url.split('?')[0], ip: req.ip }),
    },
  };
}

export async function buildApp(opts: BuildOptions = {}): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const env = opts.env ?? loadEnv();
  const app = Fastify({
    logger: loggerOptions(env),
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    // Un nombre N : on croit les N relais les plus proches (ex. 2 = proxy Fly.io + réécriture Vercel).
    trustProxy: typeof env.TRUST_PROXY === 'number' ? (_addr: string, hop: number) => hop < (env.TRUST_PROXY as number) : env.TRUST_PROXY,
    bodyLimit: 32 * 1024,
  });

  const ownsDb = !opts.database;
  const database =
    opts.database ??
    (await openDatabase({
      databaseUrl: env.DATABASE_URL,
      caCert: env.DATABASE_CA_CERT,
      pgliteDir: env.PGLITE_DIR ?? (env.isTest ? 'memory' : '.data/pglite'),
    }));

  const providers = createProviders(env);
  const router = createRouter(env, providers);
  const processor = new TransferProcessor(database.db, router, app.log, {
    ambiguousTimeoutMs: 15 * 60 * 1000,
    collectionTimeoutMs: 30 * 60 * 1000,
  });
  const vapid = resolveVapid(env);
  const push: PushSender = opts.pushSender ?? (env.isTest ? new FakePushSender() : new WebPushSender(vapid));
  const notifier = new Notifier(database.db, push, env.APP_PUBLIC_URL, app.log);
  const sink = new ExternalAlertSink(env, app.log);
  const alerts = new AlertCenter(database.db, sink.configured ? sink : null, app.log);
  router.onFailureStreak = (provider, streak) => void providerStreakAlert(alerts, provider, streak);
  let sms: SmsProvider;
  if (opts.smsProvider) sms = opts.smsProvider;
  else if (env.SMS_PROVIDER === 'smspro' && env.SMSPRO_API_KEY) {
    sms = new SmsProProvider({ apiKey: env.SMSPRO_API_KEY, senderId: env.SMSPRO_SENDER_ID, apiUrl: env.SMSPRO_API_URL, costPerSegment: env.SMS_COST_FCFA });
  } else {
    if (env.SMS_PROVIDER === 'smspro') app.log.warn('SMS_PROVIDER=smspro sans SMSPRO_API_KEY : passerelle mock utilisée (aucun SMS envoyé)');
    sms = new MockSmsProvider(app.log, !env.isProd);
  }
  const ctx: AppContext = {
    env,
    database,
    db: database.db,
    log: app.log,
    sms,
    router,
    processor,
    tokens: new TokenService(database.db, env.JWT_SECRET, env.JWT_ISSUER, env.JWT_AUDIENCE),
    notifier,
    push,
    vapidPublicKey: vapid.publicKey,
    settings: new SettingsStore(database.db, env.ENABLE_INTERNAL_BALANCE),
    alerts,
  };
  if (env.isProd && sms.name === 'mock') app.log.warn('Mock SMS provider in use: set SMS_PROVIDER=smspro before launch');

  // ---- plugins ----
  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } });
  const origins = env.CORS_ORIGINS.length ? env.CORS_ORIGINS : env.isProd ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173'];
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || origins.includes(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'Retry-After'],
    maxAge: 600,
  });
  await app.register(cookie);
  if (env.RATE_LIMIT_ENABLED) {
    await app.register(rateLimit, {
      global: true,
      max: 120,
      timeWindow: '1 minute',
      errorResponseBuilder: (_req, c) => ({ statusCode: 429, code: 'RATE_LIMITED', message: `Trop de requêtes, réessayez dans ${Math.ceil(c.ttl / 1000)} s` }),
    });
  }

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  });

  // ---- errors: { error: { code, message, details? } } ----
  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof AppError) {
      reply.code(err.statusCode).send({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } });
      return;
    }
    const e = err as { statusCode?: number; code?: string; message?: string; validation?: unknown };
    if (e.statusCode === 429) {
      reply.code(429).send({ error: { code: 'RATE_LIMITED', message: e.message ?? 'Too many requests' } });
      return;
    }
    if (e.validation) {
      reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: e.message ?? 'Invalid request' } });
      return;
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      reply.code(e.statusCode).send({ error: { code: e.code?.startsWith('FST_') ? 'BAD_REQUEST' : (e.code ?? 'BAD_REQUEST'), message: e.message ?? 'Bad request' } });
      return;
    }
    req.log.error({ err }, 'unhandled error');
    reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: env.isProd ? 'Erreur interne' : (e.message ?? 'Internal error') } });
  });
  app.setNotFoundHandler((_req, reply) => {
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route introuvable' } });
  });

  // ---- routes ----
  await app.register(
    async (v1) => {
      await v1.register(healthRoutes, { ctx });
      await v1.register(authRoutes, { ctx });
      await v1.register(walletRoutes, { ctx });
      await v1.register(profileRoutes, { ctx });
      await v1.register(transferRoutes, { ctx });
      await v1.register(merchantRoutes, { ctx });
      await v1.register(webhookRoutes, { ctx });
      await v1.register(notificationRoutes, { ctx });
      await v1.register(requestRoutes, { ctx });
      await v1.register(trustRoutes, { ctx });
      await v1.register(balanceRoutes, { ctx });
      await v1.register(adminRoutes, { ctx, prefix: '/admin' });
      await v1.register(controlAdminRoutes, { ctx, prefix: '/admin' });
      await v1.register(controlPublicRoutes, { ctx });
    },
    { prefix: '/v1' },
  );

  // Dev: the mock provider "calls back" our webhook endpoint like a real aggregator would.
  for (const p of providers) {
    if (p instanceof MockProvider) {
      p.deliver = async (hook) => {
        await app.inject({ method: 'POST', url: `/v1/webhooks/${p.name}`, payload: hook.payload, headers: hook.headers });
      };
    }
  }

  const stopReconciler = env.isTest ? () => undefined : startReconciler(processor, app.log, env.RECONCILER_INTERVAL_MS);
  const stopNotifier = env.isTest ? () => undefined : notifier.start(env.NOTIFY_INTERVAL_MS);
  const stopAlertScan = env.isTest ? () => undefined : startAlertScan(ctx, env.ALERT_SCAN_INTERVAL_MS);
  app.addHook('onClose', async () => {
    stopReconciler();
    stopNotifier();
    stopAlertScan();
    for (const p of providers) if (p instanceof MockProvider) p.dispose();
    if (ownsDb) await database.close();
  });

  return { app, ctx };
}
