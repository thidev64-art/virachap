import type { Env } from '../config/env.js';
import { MockProvider } from './mock.js';
import { MoneyFusionProvider } from './moneyfusion.js';
import { MonerooProvider } from './moneroo.js';
import { ProviderRouter } from './router.js';
import type { PaymentProvider } from './types.js';

export function createProviders(env: Env): PaymentProvider[] {
  return env.PROVIDERS.map((name): PaymentProvider => {
    if (name === 'moneroo') {
      return new MonerooProvider({
        baseUrl: env.MONEROO_BASE_URL,
        secretKey: env.MONEROO_SECRET_KEY ?? '',
        webhookSecret: env.MONEROO_WEBHOOK_SECRET ?? '',
        returnUrl: `${env.APP_PUBLIC_URL}/transfers/return`,
      });
    }
    if (name === 'moneyfusion') {
      return new MoneyFusionProvider({
        payinUrl: env.MONEYFUSION_PAYIN_URL ?? '',
        baseUrl: env.MONEYFUSION_BASE_URL,
        privateKey: env.MONEYFUSION_PRIVATE_KEY ?? '',
        webhookSecret: env.MONEYFUSION_WEBHOOK_SECRET ?? '',
        publicApiUrl: env.PUBLIC_API_URL,
        returnUrl: `${env.APP_PUBLIC_URL}/transfers/return`,
        withdrawModes: { TMONEY: env.MONEYFUSION_WITHDRAW_MODE_TMONEY, FLOOZ: env.MONEYFUSION_WITHDRAW_MODE_FLOOZ },
      });
    }
    if (/^mock[a-z0-9_-]*$/.test(name)) {
      if (env.isProd) throw new Error('mock provider forbidden in production');
      return new MockProvider({ name, webhookSecret: env.MOCK_WEBHOOK_SECRET, autoSettleMs: env.MOCK_AUTO_SETTLE_MS });
    }
    throw new Error(`Unknown provider "${name}" in PROVIDERS`);
  });
}

export function createRouter(env: Env, providers: PaymentProvider[]): ProviderRouter {
  return new ProviderRouter(providers, {
    timeoutMs: env.PROVIDER_TIMEOUT_MS,
    failureThreshold: env.BREAKER_FAILURE_THRESHOLD,
    resetMs: env.BREAKER_RESET_MS,
    retries: env.isTest ? 1 : 2,
    backoffMs: env.isTest ? 5 : 250,
  });
}

export { MockProvider, ProviderRouter };
export type { PaymentProvider };
