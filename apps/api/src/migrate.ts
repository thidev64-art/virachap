/**
 * Applique les migrations Drizzle (drizzle/0000 → dernière) sur PostgreSQL, puis s'arrête.
 * Fly.io : release_command, exécuté avant chaque mise en ligne (une seule fois, pas par machine).
 * N'exige que DATABASE_URL (et DATABASE_CA_CERT si fourni) : pas les autres secrets de l'API.
 */
import { existsSync } from 'node:fs';
import { openDatabase } from './db/index.js';

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('[virachap-migrate] DATABASE_URL est requis');
    process.exit(1);
  }
  const started = Date.now();
  const db = await openDatabase({ databaseUrl, caCert: process.env.DATABASE_CA_CERT });
  await db.close();
  console.log(`[virachap-migrate] migrations à jour (${Date.now() - started} ms)`);
}

main().catch((err) => {
  console.error('[virachap-migrate] échec', err);
  process.exit(1);
});
