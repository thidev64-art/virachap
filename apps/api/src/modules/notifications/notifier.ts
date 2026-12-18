import { eq, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { DB } from '../../db/index.js';
import { type NotificationEvent, notificationOutbox, pushSubscriptions } from '../../db/schema.js';
import { buildContent } from './messages.js';
import type { PushSender } from './sender.js';

const MAX_ATTEMPTS = 5;
/** Au-delà, une notification n'a plus de sens (« transfert réussi » trois jours après). */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface OutboxRow {
  id: string;
  user_id: string;
  event: NotificationEvent;
  transfer_id: string | null;
  balance_tx_id: string | null;
  attempts: number;
  created_at: string | Date;
}

/**
 * Envoie les notifications de l'outbox vers tous les appareils de l'utilisateur.
 * Plusieurs instances peuvent tourner : chaque ligne est réservée (FOR UPDATE SKIP LOCKED + verrou 60 s).
 */
export class Notifier {
  private running = false;

  constructor(
    private readonly db: DB,
    private readonly sender: PushSender,
    private readonly appUrl: string,
    private readonly log: FastifyBaseLogger,
  ) {}

  async flush(limit = 50): Promise<{ sent: number; dropped: number }> {
    if (this.running) return { sent: 0, dropped: 0 };
    this.running = true;
    let sent = 0;
    let dropped = 0;
    try {
      const res = await this.db.execute(sql`
        update notification_outbox set attempts = attempts + 1, locked_until = now() + interval '60 seconds'
        where id in (
          select id from notification_outbox
          where sent_at is null and attempts < ${MAX_ATTEMPTS} and (locked_until is null or locked_until < now())
          order by created_at
          limit ${limit}
          for update skip locked
        )
        returning id, user_id, event, transfer_id, balance_tx_id, attempts, created_at`);
      const rows = ((res as unknown as { rows?: OutboxRow[] }).rows ?? (res as unknown as OutboxRow[])) as OutboxRow[];
      for (const row of rows) {
        const r = await this.deliver(row);
        if (r === 'sent') sent++;
        else if (r === 'dropped') dropped++;
      }
    } catch (err) {
      this.log.error({ err: (err as Error).message, cause: String((err as { cause?: unknown }).cause ?? '') }, 'notification flush failed');
    } finally {
      this.running = false;
    }
    return { sent, dropped };
  }

  private async finish(id: string, lastError: string | null) {
    await this.db.update(notificationOutbox).set({ sentAt: new Date(), lastError, lockedUntil: null }).where(eq(notificationOutbox.id, id));
  }

  private async deliver(row: OutboxRow): Promise<'sent' | 'dropped' | 'retry'> {
    if (Date.now() - new Date(row.created_at).getTime() > MAX_AGE_MS) {
      await this.finish(row.id, 'EXPIRED');
      return 'dropped';
    }
    const content = await buildContent(this.db, row.event, row.transfer_id, row.balance_tx_id);
    if (!content) {
      await this.finish(row.id, 'NO_CONTENT');
      return 'dropped';
    }
    const subs = await this.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, row.user_id));
    if (subs.length === 0) {
      await this.finish(row.id, 'NO_SUBSCRIPTION');
      return 'dropped';
    }

    // Format « Declarative Web Push » (Safari / iOS 18.4+) : affichable sans exécuter le service worker.
    // Les autres navigateurs le reçoivent dans le service worker, qui affiche la même chose.
    const payload = JSON.stringify({
      web_push: 8030,
      notification: {
        title: content.title,
        body: content.body,
        navigate: new URL(content.path, this.appUrl).toString(),
        lang: 'fr-FR',
        dir: 'ltr',
        tag: content.tag,
        timestamp: new Date(row.created_at).getTime(),
        silent: false,
      },
    });
    const money = row.event !== 'TEST';
    const topic = content.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);

    let delivered = 0;
    let transient = 0;
    for (const s of subs) {
      try {
        const { statusCode } = await this.sender.send(s, payload, { ttl: 24 * 3600, urgency: money ? 'high' : 'normal', topic });
        if (statusCode >= 200 && statusCode < 300) {
          delivered++;
          await this.db.update(pushSubscriptions).set({ lastSuccessAt: new Date(), failures: 0 }).where(eq(pushSubscriptions.id, s.id));
        } else if (statusCode === 404 || statusCode === 410) {
          // Abonnement révoqué (appli désinstallée, permission retirée) : on l'oublie.
          await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
        } else if (statusCode === 429 || statusCode >= 500) {
          transient++;
        } else {
          // 400/403/413 : rejet définitif pour cet appareil (clé VAPID changée, charge trop grosse…).
          const failures = s.failures + 1;
          if (failures >= 3) await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
          else await this.db.update(pushSubscriptions).set({ failures }).where(eq(pushSubscriptions.id, s.id));
          this.log.warn({ statusCode, event: row.event }, 'push rejected');
        }
      } catch (err) {
        transient++;
        this.log.warn({ err: (err as Error).message }, 'push send error');
      }
    }

    if (delivered > 0 || transient === 0 || row.attempts >= MAX_ATTEMPTS) {
      await this.finish(row.id, delivered > 0 ? null : transient ? 'TRANSIENT_GAVE_UP' : 'REJECTED');
      return delivered > 0 ? 'sent' : 'dropped';
    }
    await this.db.update(notificationOutbox).set({ lastError: 'TRANSIENT' }).where(eq(notificationOutbox.id, row.id));
    return 'retry';
  }

  /** Tâche de fond : vide l'outbox toutes les `intervalMs`. */
  start(intervalMs: number): () => void {
    if (intervalMs <= 0) return () => undefined;
    const timer = setInterval(() => void this.flush(), intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}
