import { and, count, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { detectNetwork, maskMsisdn, MSISDN_REGEX } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import { balances, otpChallenges, smsLogs, users, wallets } from '../../db/schema.js';
import { randomDigits } from '../../lib/crypto.js';
import { AppError, badRequest, forbidden, notFound, tooMany, unauthorized } from '../../lib/errors.js';
import { hashSecret, verifySecret } from '../../lib/hashing.js';
import { assertSingleSegment, otpMessage, SmsError } from '../../lib/sms.js';
import { checkSmsFailureStreak, smsFingerprint } from './smsLog.js';

export const OTP = {
  length: 6,
  ttlMs: 5 * 60 * 1000,
  maxAttempts: 5,
  resendCooldownMs: 60 * 1000,
  maxPerHour: 5,
  maxPerDay: 10,
};
export const PIN_POLICY = { maxFailures: 5, lockMs: 30 * 60 * 1000 };

export type PublicUser = { id: string; phone: string; hasPin: boolean };
const publicUser = (u: typeof users.$inferSelect): PublicUser => ({ id: u.id, phone: u.phone, hasPin: !!u.pinHash });

const HOUR_MS = 60 * 60 * 1000;

/**
 * Envoie un code de connexion par SMS. Protections (chaque SMS coûte des crédits) :
 * numéros +228 uniquement (validés en amont), 60 s entre deux demandes, 5 par heure et 10 par jour par numéro,
 * plafond par adresse IP. Un envoi échoué annule le code et ne consomme pas le délai de 60 s.
 */
export async function requestOtp(ctx: AppContext, phone: string, ip?: string): Promise<{ sent: true; expiresIn: number; devCode?: string }> {
  if (!MSISDN_REGEX.test(phone)) throw badRequest('PHONE_NOT_ALLOWED', 'Seuls les numéros du Togo (+228) peuvent recevoir un code');
  const code = randomDigits(OTP.length);
  const text = otpMessage(code);
  assertSingleSegment(text);
  const codeHash = await hashSecret(code);
  const ipHash = ip ? smsFingerprint(ctx, `ip:${ip}`) : null;
  const ipLimit = ctx.env.RATE_LIMIT_ENABLED ? ctx.env.SMS_MAX_PER_IP_HOUR : 0;
  const provider = ctx.sms;

  const { challengeId, logId } = await ctx.db.transaction(async (tx) => {
    // Deux demandes simultanées pour un même numéro ne passent jamais toutes les deux.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`virachap:otp:${phone}`}))`);
    const now = Date.now();
    const recent = await tx
      .select({ createdAt: otpChallenges.createdAt })
      .from(otpChallenges)
      .where(and(eq(otpChallenges.phone, phone), gt(otpChallenges.createdAt, new Date(now - 24 * HOUR_MS))))
      .orderBy(desc(otpChallenges.createdAt));
    const last = recent[0];
    if (last && now - last.createdAt.getTime() < OTP.resendCooldownMs) {
      const wait = Math.ceil((OTP.resendCooldownMs - (now - last.createdAt.getTime())) / 1000);
      throw new AppError(429, 'OTP_COOLDOWN', `Patientez ${wait} s avant de redemander un code`, { retryAfter: wait });
    }
    const lastHour = recent.filter((r) => now - r.createdAt.getTime() < HOUR_MS).length;
    if (lastHour >= OTP.maxPerHour) throw tooMany('OTP_TOO_MANY', 'Trop de codes demandés, réessayez plus tard');
    if (recent.length >= OTP.maxPerDay) throw tooMany('OTP_DAILY_LIMIT', "Trop de codes demandés aujourd'hui, réessayez demain");
    if (ipHash && ipLimit > 0) {
      const [r] = await tx
        .select({ n: count() })
        .from(smsLogs)
        .where(and(eq(smsLogs.ipHash, ipHash), gt(smsLogs.createdAt, new Date(now - HOUR_MS))));
      if ((r?.n ?? 0) >= ipLimit) throw tooMany('SMS_IP_LIMIT', 'Trop de codes demandés depuis cette connexion, réessayez plus tard');
    }

    // Invalidate any previous pending code for this number.
    await tx
      .update(otpChallenges)
      .set({ consumedAt: new Date() })
      .where(and(eq(otpChallenges.phone, phone), isNull(otpChallenges.consumedAt)));
    const [ch] = await tx.insert(otpChallenges).values({ phone, codeHash, expiresAt: new Date(now + OTP.ttlMs) }).returning({ id: otpChallenges.id });
    const [log] = await tx
      .insert(smsLogs)
      .values({ phoneMasked: maskMsisdn(phone), phoneHash: smsFingerprint(ctx, `phone:${phone}`), ipHash, provider: provider.name, purpose: 'OTP' })
      .returning({ id: smsLogs.id });
    return { challengeId: ch!.id, logId: log!.id };
  });

  try {
    const r = await provider.send(phone, text);
    await ctx.db
      .update(smsLogs)
      .set({ status: 'SENT', providerMessageId: r.providerMessageId, costFcfa: provider.costPerSegment, completedAt: new Date() })
      .where(eq(smsLogs.id, logId));
  } catch (err) {
    const errorCode = err instanceof SmsError ? err.code : 'SMS_ERROR';
    await ctx.db.transaction(async (tx) => {
      // Code jamais reçu : on l'annule et il ne compte ni dans le délai de 60 s ni dans les plafonds.
      await tx.delete(otpChallenges).where(eq(otpChallenges.id, challengeId));
      await tx.update(smsLogs).set({ status: 'FAILED', errorCode, completedAt: new Date() }).where(eq(smsLogs.id, logId));
    });
    ctx.log.warn({ sms: { provider: provider.name, errorCode } }, 'SMS send failed');
    await checkSmsFailureStreak(ctx, provider.name);
    throw new AppError(503, 'SMS_UNAVAILABLE', "Envoi du SMS impossible pour le moment, réessayez dans un instant");
  }

  if (!ctx.env.isProd) {
    ctx.log.info({ otp: { phone: maskMsisdn(phone) } }, `[DEV OTP] ${code}`);
    return { sent: true, expiresIn: OTP.ttlMs / 1000, devCode: code };
  }
  return { sent: true, expiresIn: OTP.ttlMs / 1000 };
}

/** Verifies an OTP. Attempts are counted under a row lock (no parallel brute force). Returns the user. */
export async function verifyOtp(ctx: AppContext, phone: string, code: string): Promise<{ user: PublicUser; isNew: boolean }> {
  const outcome = await ctx.db.transaction(async (tx) => {
    const [ch] = await tx
      .select()
      .from(otpChallenges)
      .where(and(eq(otpChallenges.phone, phone), isNull(otpChallenges.consumedAt)))
      .orderBy(desc(otpChallenges.createdAt))
      .limit(1)
      .for('update');
    if (!ch) return { kind: 'invalid' as const, remaining: 0 };
    if (ch.attempts >= OTP.maxAttempts) return { kind: 'locked' as const };
    if (ch.expiresAt.getTime() <= Date.now()) return { kind: 'expired' as const };
    const ok = await verifySecret(ch.codeHash, code);
    if (!ok) {
      const attempts = ch.attempts + 1;
      await tx.update(otpChallenges).set({ attempts }).where(eq(otpChallenges.id, ch.id));
      return attempts >= OTP.maxAttempts ? { kind: 'locked' as const } : { kind: 'invalid' as const, remaining: OTP.maxAttempts - attempts };
    }
    await tx.update(otpChallenges).set({ consumedAt: new Date() }).where(eq(otpChallenges.id, ch.id));

    const inserted = await tx.insert(users).values({ phone }).onConflictDoNothing({ target: users.phone }).returning();
    const isNew = inserted.length > 0;
    const user = inserted[0] ?? (await tx.select().from(users).where(eq(users.phone, phone)))[0]!;
    if (isNew) {
      const network = detectNetwork(phone);
      if (network) {
        await tx.insert(wallets).values({ userId: user.id, network, msisdn: phone, label: 'Mon numéro' }).onConflictDoNothing();
      }
      // Solde ViraChap à 0, créé à l'inscription (même si le portefeuille est désactivé : prêt le jour où il s'active).
      await tx.insert(balances).values({ userId: user.id }).onConflictDoNothing();
    }
    return { kind: 'ok' as const, user, isNew };
  });
  switch (outcome.kind) {
    case 'ok':
      return { user: publicUser(outcome.user), isNew: outcome.isNew };
    case 'locked':
      throw tooMany('OTP_LOCKED', 'Trop de tentatives, demandez un nouveau code');
    case 'expired':
      throw badRequest('OTP_EXPIRED', 'Code expiré, demandez un nouveau code');
    default:
      throw new AppError(400, 'OTP_INVALID', 'Code incorrect', { remainingAttempts: outcome.remaining });
  }
}

const WEAK_PINS = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '3210', '2345', '5432', '3456', '6543', '4567', '7654', '5678', '8765', '6789', '9876', '1212', '2580', '0852', '1004', '2000', '1122', '6969']);

/** Sets the PIN (first time), or changes it when `currentPin` is valid. */
export async function setPin(ctx: AppContext, userId: string, pin: string, currentPin?: string): Promise<void> {
  if (WEAK_PINS.has(pin)) throw badRequest('WEAK_PIN', 'PIN trop simple, choisissez-en un autre');
  const [user] = await ctx.db.select().from(users).where(eq(users.id, userId));
  if (!user) throw notFound();
  if (user.pinHash) {
    if (!currentPin) throw forbidden('PIN_ALREADY_SET', 'PIN déjà défini : fournissez currentPin pour le changer');
    await verifyPin(ctx, userId, currentPin);
  }
  await ctx.db
    .update(users)
    .set({ pinHash: await hashSecret(pin), pinFailedAttempts: 0, pinLockedUntil: null, updatedAt: new Date() })
    .where(eq(users.id, userId));
}

/** Verifies the PIN under a row lock; 5 failures -> locked for 30 min. Throws on failure. */
export async function verifyPin(ctx: AppContext, userId: string, pin: string): Promise<void> {
  const outcome = await ctx.db.transaction(async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!u) return { kind: 'nouser' as const };
    if (u.pinLockedUntil && u.pinLockedUntil.getTime() > Date.now()) return { kind: 'locked' as const, until: u.pinLockedUntil };
    if (!u.pinHash) return { kind: 'nopin' as const };
    if (await verifySecret(u.pinHash, pin)) {
      if (u.pinFailedAttempts > 0 || u.pinLockedUntil) {
        await tx.update(users).set({ pinFailedAttempts: 0, pinLockedUntil: null }).where(eq(users.id, userId));
      }
      return { kind: 'ok' as const };
    }
    const failures = u.pinFailedAttempts + 1;
    if (failures >= PIN_POLICY.maxFailures) {
      const until = new Date(Date.now() + PIN_POLICY.lockMs);
      await tx.update(users).set({ pinFailedAttempts: 0, pinLockedUntil: until }).where(eq(users.id, userId));
      return { kind: 'locked' as const, until };
    }
    await tx.update(users).set({ pinFailedAttempts: sql`${users.pinFailedAttempts} + 1` }).where(eq(users.id, userId));
    return { kind: 'wrong' as const, remaining: PIN_POLICY.maxFailures - failures };
  });
  switch (outcome.kind) {
    case 'ok':
      return;
    case 'nouser':
      throw unauthorized();
    case 'nopin':
      throw forbidden('PIN_NOT_SET', 'Définissez d’abord votre PIN');
    case 'locked':
      throw new AppError(423, 'PIN_LOCKED', 'PIN bloqué après 5 erreurs, réessayez plus tard', { lockedUntil: outcome.until.toISOString() });
    default:
      throw new AppError(401, 'INVALID_PIN', 'PIN incorrect', { remainingAttempts: outcome.remaining });
  }
}

