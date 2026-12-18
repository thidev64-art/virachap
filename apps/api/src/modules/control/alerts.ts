/**
 * Radar : alertes pour l'admin. Jamais bloquant : une alerte qui ne peut pas être écrite ou envoyée ne fait
 * échouer aucune opération (point de sauvegarde + try/catch). Une alerte non résolue de même dedupe_key
 * n'est pas recréée (index unique partiel).
 *
 * Alertes CRITICAL : envoyées aussi sur Telegram et/ou un webhook, seulement si le .env les configure.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Env } from '../../config/env.js';
import type { Executor } from '../../db/index.js';
import { adminAlerts } from '../../db/schema.js';

export type Severity = 'INFO' | 'WARNING' | 'CRITICAL';
export type AlertRow = typeof adminAlerts.$inferSelect;

export interface NewAlert {
  severity: Severity;
  type: string;
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
  dedupeKey?: string;
}

/** Écrit l'alerte (dans la transaction de l'appelant si `db` en est une). null : doublon ou échec. */
export async function insertAlert(db: Executor, a: NewAlert, log?: FastifyBaseLogger): Promise<AlertRow | null> {
  try {
    // Point de sauvegarde : un échec ici n'annule pas la transaction de l'opération en cours.
    return await db.transaction(async (sp) => {
      const [row] = await sp
        .insert(adminAlerts)
        .values({ severity: a.severity, type: a.type, title: a.title, message: a.message, metadata: a.metadata ?? null, dedupeKey: a.dedupeKey ?? null })
        .onConflictDoNothing()
        .returning();
      return row ?? null;
    });
  } catch (err) {
    log?.warn({ err: (err as Error).message, type: a.type }, 'alert not recorded');
    return null;
  }
}

export interface AlertSink {
  send(alert: AlertRow): Promise<void>;
}

/** Telegram (bot + chat) et/ou webhook JSON. Rien n'est configuré : rien n'est envoyé. */
export class ExternalAlertSink implements AlertSink {
  constructor(
    private readonly env: Pick<Env, 'ADMIN_TELEGRAM_BOT_TOKEN' | 'ADMIN_TELEGRAM_CHAT_ID' | 'ADMIN_ALERT_WEBHOOK_URL'>,
    private readonly log: FastifyBaseLogger,
  ) {}

  get configured() {
    return !!(this.env.ADMIN_TELEGRAM_BOT_TOKEN && this.env.ADMIN_TELEGRAM_CHAT_ID) || !!this.env.ADMIN_ALERT_WEBHOOK_URL;
  }

  async send(alert: AlertRow) {
    const jobs: Promise<unknown>[] = [];
    const text = `🚨 ViraChap — ${alert.title}\n${alert.message}`;
    if (this.env.ADMIN_TELEGRAM_BOT_TOKEN && this.env.ADMIN_TELEGRAM_CHAT_ID) {
      jobs.push(
        post(`https://api.telegram.org/bot${this.env.ADMIN_TELEGRAM_BOT_TOKEN}/sendMessage`, {
          chat_id: this.env.ADMIN_TELEGRAM_CHAT_ID,
          text,
          disable_web_page_preview: true,
        }),
      );
    }
    if (this.env.ADMIN_ALERT_WEBHOOK_URL) {
      jobs.push(
        post(this.env.ADMIN_ALERT_WEBHOOK_URL, {
          id: alert.id,
          severity: alert.severity,
          type: alert.type,
          title: alert.title,
          message: alert.message,
          metadata: alert.metadata,
          createdAt: alert.createdAt.toISOString(),
          text,
        }),
      );
    }
    const results = await Promise.allSettled(jobs);
    for (const r of results) if (r.status === 'rejected') this.log.warn({ err: String(r.reason?.message ?? r.reason), alert: alert.type }, 'alert delivery failed');
  }
}

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

/** Point d'entrée des alertes hors transaction (tâches de fond, agrégateurs). */
export class AlertCenter {
  constructor(
    private readonly db: Executor,
    private readonly sink: AlertSink | null,
    private readonly log: FastifyBaseLogger,
  ) {}

  async raise(a: NewAlert): Promise<AlertRow | null> {
    const row = await insertAlert(this.db, a, this.log);
    if (row) this.dispatch(row);
    return row;
  }

  /** Envoi externe des alertes CRITICAL, sans attendre ni jamais échouer. */
  dispatch(row: AlertRow) {
    if (row.severity !== 'CRITICAL' || !this.sink) return;
    this.sink.send(row).catch((err) => this.log.warn({ err: (err as Error).message }, 'alert sink failed'));
  }
}
