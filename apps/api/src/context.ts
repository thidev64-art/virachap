import type { FastifyBaseLogger } from 'fastify';
import type { Env } from './config/env.js';
import type { Database, DB } from './db/index.js';
import type { SmsProvider } from './lib/sms.js';
import type { ProviderRouter } from './providers/router.js';
import type { TransferProcessor } from './modules/transfers/processor.js';
import type { TokenService } from './modules/auth/tokens.js';
import type { Notifier } from './modules/notifications/notifier.js';
import type { PushSender } from './modules/notifications/sender.js';
import type { SettingsStore } from './modules/control/settings.js';
import type { AlertCenter } from './modules/control/alerts.js';

export interface AppContext {
  env: Env;
  database: Database;
  db: DB;
  log: FastifyBaseLogger;
  /** Passerelle SMS (mock ou SMSPro Africa). */
  sms: SmsProvider;
  router: ProviderRouter;
  processor: TransferProcessor;
  tokens: TokenService;
  notifier: Notifier;
  push: PushSender;
  vapidPublicKey: string;
  /** Interrupteurs, tarifs et plafonds modifiables depuis /admin (cache court). */
  settings: SettingsStore;
  /** Radar : alertes admin. */
  alerts: AlertCenter;
}
