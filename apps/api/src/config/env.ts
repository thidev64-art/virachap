import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const bool = (def: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? def : v === 'true' || v === '1'));

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const optionalSecret = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v : undefined));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  /**
   * Relais devant l'API dont on croit l'en-tête X-Forwarded-For (IP réelle pour les limites par IP).
   * false (défaut) ; true = tous (déconseillé) ; un nombre = ce nombre de relais. Vercel → Fly.io : 2.
   */
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v, c) => {
      if (v === undefined || v === '' || v === 'false' || v === '0') return false;
      if (v === 'true' || v === '1') return v === 'true' ? true : 1;
      if (/^\d+$/.test(v)) return Number(v);
      c.addIssue({ code: 'custom', message: 'TRUST_PROXY : true, false ou un nombre de relais' });
      return z.NEVER;
    }),

  DATABASE_URL: optionalSecret,
  /** Certificat racine PEM de PostgreSQL (Supabase : « SSL certificate » du projet) pour une connexion TLS vérifiée. */
  DATABASE_CA_CERT: optionalSecret,
  /** PGlite data directory (dev only). "memory" = in-memory. */
  PGLITE_DIR: z.string().optional(),

  JWT_SECRET: optionalSecret,
  JWT_ISSUER: z.string().default('virachap-api'),
  JWT_AUDIENCE: z.string().default('virachap-app'),
  COOKIE_SECURE: bool(true),
  CORS_ORIGINS: csv,

  PUBLIC_API_URL: z.string().url().default('http://localhost:3000'),
  APP_PUBLIC_URL: z.string().url().default('http://localhost:5173'),

  PROVIDERS: csv,
  PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  BREAKER_FAILURE_THRESHOLD: z.coerce.number().int().positive().default(3),
  BREAKER_RESET_MS: z.coerce.number().int().positive().default(30_000),

  MONEROO_BASE_URL: z.string().url().default('https://api.moneroo.io'),
  MONEROO_SECRET_KEY: optionalSecret,
  MONEROO_WEBHOOK_SECRET: optionalSecret,

  MONEYFUSION_PAYIN_URL: optionalSecret,
  MONEYFUSION_BASE_URL: z.string().url().default('https://pay.moneyfusion.net'),
  MONEYFUSION_PRIVATE_KEY: optionalSecret,
  MONEYFUSION_WEBHOOK_SECRET: optionalSecret,
  MONEYFUSION_WITHDRAW_MODE_TMONEY: z.string().default('t-money-togo'),
  MONEYFUSION_WITHDRAW_MODE_FLOOZ: z.string().default('moov-togo'),

  MOCK_WEBHOOK_SECRET: optionalSecret,
  /** Delay before the mock provider settles operations and calls our webhook. -1 disables (tests). */
  MOCK_AUTO_SETTLE_MS: z.coerce.number().int().default(1500),

  MERCHANT_QR_SECRET: optionalSecret,

  RECONCILER_INTERVAL_MS: z.coerce.number().int().default(30_000),

  /** Web Push (VAPID). Générer avec : npx web-push generate-vapid-keys. En dev, générées et gardées dans .data/vapid.json. */
  VAPID_PUBLIC_KEY: optionalSecret,
  VAPID_PRIVATE_KEY: optionalSecret,
  /** mailto: ou https: — Apple refuse les autres formes. */
  VAPID_SUBJECT: optionalSecret,
  /** Intervalle d'envoi des notifications en attente. -1 désactive (tests). */
  NOTIFY_INTERVAL_MS: z.coerce.number().int().default(2_000),
  RATE_LIMIT_ENABLED: bool(true),
  /** Portefeuille interne (solde ViraChap). Désactivé par défaut : émettre de la monnaie électronique demande un agrément BCEAO. */
  ENABLE_INTERNAL_BALANCE: bool(false),
  /** Passerelle SMS : mock (dev/tests, aucun crédit consommé) ou smspro (SMSPro Africa). "console" = ancien nom de mock. */
  SMS_PROVIDER: z
    .enum(['mock', 'console', 'smspro'])
    .default('mock')
    .transform((v) => (v === 'console' ? 'mock' : v)),
  SMSPRO_API_KEY: optionalSecret,
  SMSPRO_SENDER_ID: z.string().min(1).max(11).default('ViraChap'),
  SMSPRO_API_URL: z.string().url().default('https://api.smspro.africa/v1/send'),
  /** Coût d'un SMS (1 segment) en FCFA, pour le suivi /admin. */
  SMS_COST_FCFA: z.coerce.number().int().min(0).default(12),
  /** Plafond de demandes de code par adresse IP et par heure (appliqué quand RATE_LIMIT_ENABLED). 0 = désactivé. */
  SMS_MAX_PER_IP_HOUR: z.coerce.number().int().min(0).default(15),
  /** Tableau de bord /admin : numéros (format +228...) et identifiants d'utilisateurs administrateurs. */
  ADMIN_PHONES: csv,
  ADMIN_USER_IDS: csv,
  /** Radar : alertes CRITICAL envoyées sur Telegram (bot + chat) et/ou un webhook JSON. Facultatif. */
  ADMIN_TELEGRAM_BOT_TOKEN: optionalSecret,
  ADMIN_TELEGRAM_CHAT_ID: optionalSecret,
  ADMIN_ALERT_WEBHOOK_URL: optionalSecret,
  /** Contrôle automatique de la partie double (ms ; 0 = désactivé). */
  ALERT_SCAN_INTERVAL_MS: z.coerce.number().int().default(300_000),
});

export type RawEnv = z.infer<typeof EnvSchema>;

export interface Env extends Omit<RawEnv, 'JWT_SECRET' | 'MOCK_WEBHOOK_SECRET' | 'MERCHANT_QR_SECRET'> {
  JWT_SECRET: string;
  MOCK_WEBHOOK_SECRET: string;
  MERCHANT_QR_SECRET: string;
  isProd: boolean;
  isTest: boolean;
}

const WEAK_MARKERS = ['change-me', 'changeme', 'secret', 'example', 'password', 'xxxx'];

function isStrongSecret(v: string | undefined): v is string {
  if (!v || v.length < 32) return false;
  const lower = v.toLowerCase();
  return !WEAK_MARKERS.some((m) => lower.includes(m));
}

export class EnvError extends Error {}

/**
 * Validates the environment. In production every secret must be present and strong,
 * PROVIDERS must be explicit and must not contain the mock provider. Fails fast.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new EnvError(`Invalid environment: ${issues}`);
  }
  const e = parsed.data;
  const isProd = e.NODE_ENV === 'production';
  const isTest = e.NODE_ENV === 'test';
  const problems: string[] = [];

  if (isProd) {
    if (!e.DATABASE_URL) problems.push('DATABASE_URL is required in production');
    if (!isStrongSecret(e.JWT_SECRET)) problems.push('JWT_SECRET must be >= 32 random chars');
    if (!isStrongSecret(e.MERCHANT_QR_SECRET)) problems.push('MERCHANT_QR_SECRET must be >= 32 random chars');
    if (e.CORS_ORIGINS.length === 0) problems.push('CORS_ORIGINS is required in production');
    if (e.PROVIDERS.length === 0) problems.push('PROVIDERS is required in production');
    if (e.PROVIDERS.some((p) => p.startsWith('mock'))) problems.push('mock provider is forbidden in production');
    if (!e.COOKIE_SECURE) problems.push('COOKIE_SECURE must be true in production');
    if (!e.PUBLIC_API_URL.startsWith('https://')) problems.push('PUBLIC_API_URL must be https in production');
    if (!e.VAPID_PUBLIC_KEY || !e.VAPID_PRIVATE_KEY) problems.push('VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are required in production (push notifications)');
    if (!e.VAPID_SUBJECT || !/^(mailto:|https:\/\/)/.test(e.VAPID_SUBJECT)) problems.push('VAPID_SUBJECT must be a mailto: or https:// URL');
    if (e.SMS_PROVIDER === 'smspro' && !e.SMSPRO_API_KEY) problems.push('SMSPRO_API_KEY is required when SMS_PROVIDER=smspro');
    if (e.PROVIDERS.includes('moneroo')) {
      if (!e.MONEROO_SECRET_KEY) problems.push('MONEROO_SECRET_KEY missing');
      if (!e.MONEROO_WEBHOOK_SECRET || e.MONEROO_WEBHOOK_SECRET.length < 16) problems.push('MONEROO_WEBHOOK_SECRET missing/weak');
    }
    if (e.PROVIDERS.includes('moneyfusion')) {
      if (!e.MONEYFUSION_PAYIN_URL) problems.push('MONEYFUSION_PAYIN_URL missing');
      if (!e.MONEYFUSION_PRIVATE_KEY) problems.push('MONEYFUSION_PRIVATE_KEY missing');
      if (!isStrongSecret(e.MONEYFUSION_WEBHOOK_SECRET)) problems.push('MONEYFUSION_WEBHOOK_SECRET must be >= 32 random chars');
    }
  }
  if (problems.length) throw new EnvError(`Invalid production environment: ${problems.join('; ')}`);

  // Dev/test: ephemeral random secrets when not provided (tokens do not survive restarts).
  const devSecret = () => randomBytes(32).toString('base64url');
  return {
    ...e,
    PROVIDERS: e.PROVIDERS.length ? e.PROVIDERS : ['mock'],
    JWT_SECRET: e.JWT_SECRET ?? devSecret(),
    MOCK_WEBHOOK_SECRET: e.MOCK_WEBHOOK_SECRET ?? devSecret(),
    MERCHANT_QR_SECRET: e.MERCHANT_QR_SECRET ?? devSecret(),
    COOKIE_SECURE: isProd ? true : e.COOKIE_SECURE && source.COOKIE_SECURE !== undefined ? e.COOKIE_SECURE : false,
    isProd,
    isTest,
  };
}
