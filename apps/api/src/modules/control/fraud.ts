/**
 * Règles du radar. Toutes non bloquantes : elles signalent, l'admin décide (geler un compte, etc.).
 *  1. Écart de partie double (débits ≠ crédits, ou solde ≠ grand livre)            → CRITICAL
 *  2. Plus de 3 échecs consécutifs d'un agrégateur (MoneyFusion...)                   → CRITICAL
 *  3. Un utilisateur avec ≥ 5 opérations échouées en 1 h                              → WARNING
 *  4. Retrait élevé (seuil réglable, 50 000 FCFA par défaut) d'un compte de moins de 24 h → WARNING
 */
import { sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Executor, Tx } from '../../db/index.js';
import { type AlertCenter, insertAlert } from './alerts.js';

async function rows<T>(db: Executor, query: ReturnType<typeof sql>): Promise<T[]> {
  const res = await db.execute(query);
  return ((res as unknown as { rows?: T[] }).rows ?? (res as unknown as T[])) as T[];
}
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

export const USER_FAILURES_THRESHOLD = 5;
export const PROVIDER_FAILURE_STREAK = 3;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const fcfa = (n: number) => `${new Intl.NumberFormat('fr-FR').format(n).replace(/[\u202f\u00a0]/g, ' ')} FCFA`;

/** Règle 2 : appelée par le routeur d'agrégateurs à chaque échec technique au-delà du seuil. */
export function providerStreakAlert(alerts: AlertCenter, provider: string, streak: number) {
  const name = provider === 'moneyfusion' ? 'MoneyFusion' : provider;
  return alerts.raise({
    severity: 'CRITICAL',
    type: 'PROVIDER_FAILURES',
    title: `${name} : échecs consécutifs`,
    message: `${streak} appels consécutifs à ${name} ont échoué (indisponible ou sans réponse). Vérifiez son état ; pensez à couper l'opérateur concerné.`,
    metadata: { provider, streak },
    dedupeKey: `PROVIDER_FAILURES:${provider}`,
  });
}

/** Règle 3 : dans la transaction qui fait passer un transfert en échec. */
export async function checkUserFailures(tx: Tx, userId: string, log?: FastifyBaseLogger) {
  const since = new Date(Date.now() - HOUR);
  const [r] = await rows<{ n: number }>(
    tx,
    sql`select count(distinct e.transfer_id)::float8 as n from transfer_events e join transfers t on t.id = e.transfer_id
        where t.user_id = ${userId} and e.to_status = 'FAILED' and e.from_status is distinct from 'FAILED' and e.created_at >= ${since.toISOString()}`,
  );
  const n = num(r?.n);
  if (n < USER_FAILURES_THRESHOLD) return null;
  return insertAlert(
    tx,
    {
      severity: 'WARNING',
      type: 'USER_FAILURES',
      title: 'Échecs répétés d’un utilisateur',
      message: `${n} opérations échouées en moins d'une heure pour le même compte.`,
      metadata: { userId, failures: n },
      dedupeKey: `USER_FAILURES:${userId}`,
    },
    log,
  );
}

/** Règle 4 : dans la transaction qui crée le retrait. */
export async function checkNewAccountWithdrawal(
  tx: Tx,
  a: { userId: string; userCreatedAt: Date; amount: number; transferId: string; threshold: number },
  log?: FastifyBaseLogger,
) {
  const ageMs = Date.now() - a.userCreatedAt.getTime();
  if (a.threshold <= 0 || a.amount < a.threshold || ageMs >= DAY) return null;
  const hours = Math.max(0, Math.floor(ageMs / HOUR));
  return insertAlert(
    tx,
    {
      severity: 'WARNING',
      type: 'NEW_ACCOUNT_WITHDRAWAL',
      title: 'Retrait élevé d’un compte récent',
      message: `Retrait de ${fcfa(a.amount)} demandé par un compte créé il y a ${hours < 1 ? 'moins d’une heure' : `${hours} h`}.`,
      metadata: { userId: a.userId, transferId: a.transferId, amount: a.amount, accountAgeHours: hours, threshold: a.threshold },
      dedupeKey: `NEW_ACCOUNT_WITHDRAWAL:${a.transferId}`,
    },
    log,
  );
}
