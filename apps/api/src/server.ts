import { existsSync } from 'node:fs';
import { buildApp } from './app.js';
import { EnvError, loadEnv } from './config/env.js';

async function main() {
  // Load .env (dev convenience). Real environments inject variables directly.
  if (existsSync('.env')) process.loadEnvFile('.env');
  let env;
  try {
    env = loadEnv();
  } catch (err) {
    if (err instanceof EnvError) {
      console.error(`[virachap-api] ${err.message}`);
      process.exit(1);
    }
    throw err;
  }
  const { app } = await buildApp({ env });
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  await app.listen({ host: env.HOST, port: env.PORT });
  app.log.info({ providers: env.PROVIDERS, db: env.DATABASE_URL ? 'postgres' : 'pglite' }, 'ViraChap API ready');
}

main().catch((err) => {
  console.error('[virachap-api] fatal', err);
  process.exit(1);
});
