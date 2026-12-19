import { and, desc, eq, inArray } from 'drizzle-orm';
import type { AppContext } from '../../context.js';
import { smsLogs } from '../../db/schema.js';
import { hmacSha256 } from '../../lib/crypto.js';

/** Échecs consécutifs du fournisseur SMS avant une alerte CRITICAL. */
export const SMS_FAILURE_STREAK_ALERT = 3;

/** Empreinte non réversible (sans le secret) d'un numéro ou d'une IP : permet de compter sans stocker en clair. */
export const smsFingerprint = (ctx: AppContext, value: string) => hmacSha256(ctx.env.JWT_SECRET, `virachap:sms:${value}`);

/** Nombre d'échecs d'affilée (envois terminés les plus récents) pour un fournisseur. */
export async function smsFailureStreak(ctx: AppContext, provider: string, limit = 50): Promise<number> {
  const last = await ctx.db
    .select({ status: smsLogs.status })
    .from(smsLogs)
    .where(and(eq(smsLogs.provider, provider), inArray(smsLogs.status, ['SENT', 'FAILED'])))
    .orderBy(desc(smsLogs.createdAt))
    .limit(limit);
  let n = 0;
  for (const r of last) {
    if (r.status !== 'FAILED') break;
    n++;
  }
  return n;
}

/** Après un échec : alerte CRITICAL (une seule tant qu'elle n'est pas résolue) à partir de 3 échecs d'affilée. */
export async function checkSmsFailureStreak(ctx: AppContext, provider: string): Promise<void> {
  try {
    const streak = await smsFailureStreak(ctx, provider, SMS_FAILURE_STREAK_ALERT);
    if (streak < SMS_FAILURE_STREAK_ALERT) return;
    const name = provider === 'smspro' ? 'SMSPro Africa' : provider;
    await ctx.alerts.raise({
      severity: 'CRITICAL',
      type: 'SMS_PROVIDER_DOWN',
      title: `${name} : échecs d'envoi SMS`,
      message: `${streak} envois de SMS consécutifs ont échoué chez ${name}. Les utilisateurs ne reçoivent plus leur code de connexion : vérifiez le solde de crédits, la clé API et l'état du service.`,
      metadata: { provider, streak },
      dedupeKey: `SMS_PROVIDER_DOWN:${provider}`,
    });
  } catch (err) {
    ctx.log.warn({ err: (err as Error).message }, 'sms streak check failed');
  }
}
