import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { detectNetwork, maskMsisdn } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import { balances, otpChallenges, users, wallets } from '../../db/schema.js';
import { randomDigits } from '../../lib/crypto.js';
import { AppError, badRequest, forbidden, notFound, tooMany, unauthorized } from '../../lib/errors.js';
import { hashSecret, verifySecret } from '../../lib/hashing.js';

export const OTP = {
  length: 6,
  ttlMs: 5 * 60 * 1000,
  maxAttempts: 5,
  resendCooldownMs: 60 * 1000,
  maxPerHour: 5,
};
export const PIN_POLICY = { maxFailures: 5, lockMs: 30 * 60 * 1000 };

export type PublicUser = { id: string; phone: string; hasPin: boolean };
const publicUser = (u: typeof users.$inferSelect): PublicUser => ({ id: u.id, phone: u.phone, hasPin: !!u.pinHash });

export async function requestOtp(ctx: AppContext, phone: string): Promise<{ sent: true; expiresIn: number; devCode?: string }> {
  const now = Date.now();
  const recent = await ctx.db
    .select({ createdAt: otpChallenges.createdAt })
    .from(otpChallenges)
    .where(and(eq(otpChallenges.phone, phone), gt(otpChallenges.createdAt, new Date(now - 60 * 60 * 1000))))
    .orderBy(desc(otpChallenges.createdAt));
  const last = recent[0];
  if (last && now - last.createdAt.getTime() < OTP.resendCooldownMs) {
    const wait = Math.ceil((OTP.resendCooldownMs - (now - last.createdAt.getTime())) / 1000);
    throw new AppError(429, 'OTP_COOLDOWN', `Patientez ${wait} s avant de redemander un code`, { retryAfter: wait });
  }
  if (recent.length >= OTP.maxPerHour) throw tooMany('OTP_TOO_MANY', 'Trop de codes demandés, réessayez plus tard');

  const code = randomDigits(OTP.length);
  const codeHash = await hashSecret(code);
  await ctx.db.transaction(async (tx) => {
    // Invalidate any previous pending code for this number.
    await tx
      .update(otpChallenges)
      .set({ consumedAt: new Date() })
      .where(and(eq(otpChallenges.phone, phone), isNull(otpChallenges.consumedAt)));
    await tx.insert(otpChallenges).values({ phone, codeHash, expiresAt: new Date(now + OTP.ttlMs) });
  });
  await ctx.sms.send(phone, `ViraChap : votre code est ${code}. Il expire dans 5 minutes. Ne le partagez jamais.`);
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

