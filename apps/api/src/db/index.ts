import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import * as schema from './schema.js';

export type Schema = typeof schema;
export type DB = PgDatabase<PgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
export type Executor = DB | Tx;

export interface Database {
  db: DB;
  kind: 'postgres' | 'pglite';
  ping(): Promise<void>;
  close(): Promise<void>;
}

const here = path.dirname(fileURLToPath(import.meta.url));
// src/db -> ../../drizzle ; dist/db -> ../../drizzle
export const MIGRATIONS_FOLDER = path.resolve(here, '../../drizzle');

export interface DbOptions {
  databaseUrl?: string | undefined;
  /** PGlite data dir; "memory" or undefined => in-memory. */
  pgliteDir?: string | undefined;
  /** Certificat racine PEM du serveur PostgreSQL (Supabase) : connexion TLS vérifiée. */
  caCert?: string | undefined;
}

/** Certificat passé en variable d'environnement (les retours à la ligne peuvent être écrits « \n »). */
const pem = (v: string) => v.replace(/\\n/g, '\n').trim();

/** Opens the database and applies pending migrations. Postgres if DATABASE_URL, PGlite otherwise. */
export async function openDatabase(opts: DbOptions): Promise<Database> {
  if (opts.databaseUrl) {
    const { default: pg } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    const pool = new pg.Pool({
      connectionString: opts.databaseUrl,
      max: 10,
      ...(opts.caCert ? { ssl: { ca: pem(opts.caCert), rejectUnauthorized: true } } : {}),
    });
    const db = drizzle(pool, { schema }) as unknown as DB;
    await migrate(drizzle(pool, { schema }), { migrationsFolder: MIGRATIONS_FOLDER });
    return {
      db,
      kind: 'postgres',
      ping: async () => {
        await pool.query('select 1');
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const { migrate } = await import('drizzle-orm/pglite/migrator');
  const dir = opts.pgliteDir && opts.pgliteDir !== 'memory' ? path.resolve(opts.pgliteDir) : undefined;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    lockPgliteDir(dir);
  }
  const client = dir ? new PGlite(dir) : new PGlite();
  await client.waitReady;
  const raw = drizzle(client, { schema });
  await migrate(raw, { migrationsFolder: MIGRATIONS_FOLDER });
  return {
    db: raw as unknown as DB,
    kind: 'pglite',
    ping: async () => {
      await client.query('select 1');
    },
    close: async () => {
      await client.close();
      if (dir) unlockPgliteDir(dir);
    },
  };
}

/**
 * PGlite n'accepte qu'un seul processus : deux API ouvertes sur le même dossier corrompent la base.
 * Un verrou (pid) refuse le démarrage d'une seconde API tant que la première tourne.
 */
function lockPgliteDir(dir: string) {
  const lock = `${dir}.lock`;
  try {
    const pid = Number(readFileSync(lock, 'utf8'));
    // Verrou écrit avant le dernier démarrage du PC : périmé, même si Windows a redonné ce numéro à un autre programme.
    const bootedAt = Date.now() - uptime() * 1000;
    const stale = statSync(lock).mtimeMs < bootedAt;
    if (pid && pid !== process.pid && !stale && isAlive(pid)) {
      throw new Error(`La base ${dir} est déjà utilisée par une autre API (processus ${pid}). Arrêtez-la avant d'en lancer une seconde.`);
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  writeFileSync(lock, String(process.pid));
  process.once('exit', () => unlockPgliteDir(dir));
}

function unlockPgliteDir(dir: string) {
  try {
    if (Number(readFileSync(`${dir}.lock`, 'utf8')) === process.pid) rmSync(`${dir}.lock`);
  } catch {
    /* déjà retiré */
  }
}

function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}
