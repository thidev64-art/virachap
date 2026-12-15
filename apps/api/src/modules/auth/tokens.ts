import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { SignJWT, jwtVerify } from 'jose';
import type { DB } from '../../db/index.js';
import { refreshTokens } from '../../db/schema.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { unauthorized } from '../../lib/errors.js';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const REFRESH_COOKIE = 'vc_refresh';

export class TokenService {
  private readonly key: Uint8Array;

  constructor(
    private readonly db: DB,
    secret: string,
    private readonly issuer: string,
    private readonly audience: string,
  ) {
    this.key = new TextEncoder().encode(secret);
  }

  signAccess(userId: string): Promise<string> {
    return new SignJWT({})
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setIssuedAt()
      .setJti(randomUUID())
      .setExpirationTime(`${ACCESS_TTL_SECONDS}s`)
      .sign(this.key);
  }

  async verifyAccess(token: string): Promise<{ userId: string }> {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: this.issuer, audience: this.audience, algorithms: ['HS256'] });
      if (!payload.sub) throw new Error('no sub');
      return { userId: payload.sub };
    } catch {
      throw unauthorized('INVALID_TOKEN', 'Session expirée ou invalide');
    }
  }

  /** Starts a new refresh-token family (login). */
  async issueRefresh(userId: string, familyId: string = randomUUID()): Promise<string> {
    const token = randomToken(32);
    await this.db.insert(refreshTokens).values({
      userId,
      familyId,
      tokenHash: sha256Hex(token),
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    });
    return token;
  }

  /**
   * Rotates a refresh token. Reuse of an already-rotated/revoked token revokes the whole family
   * (stolen-token detection) and fails.
   */
  async rotate(token: string): Promise<{ userId: string; refreshToken: string; accessToken: string }> {
    const hash = sha256Hex(token);
    const outcome = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, hash)).for('update');
      if (!row) return { kind: 'invalid' as const };
      if (row.revokedAt || row.replacedById) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
        return { kind: 'reused' as const };
      }
      if (row.expiresAt.getTime() <= Date.now()) return { kind: 'expired' as const };
      const next = randomToken(32);
      const [created] = await tx
        .insert(refreshTokens)
        .values({ userId: row.userId, familyId: row.familyId, tokenHash: sha256Hex(next), expiresAt: new Date(Date.now() + REFRESH_TTL_MS) })
        .returning({ id: refreshTokens.id });
      await tx.update(refreshTokens).set({ revokedAt: new Date(), replacedById: created!.id }).where(eq(refreshTokens.id, row.id));
      return { kind: 'ok' as const, userId: row.userId, next };
    });
    if (outcome.kind === 'reused') throw unauthorized('REFRESH_REUSED', 'Session révoquée, reconnectez-vous');
    if (outcome.kind !== 'ok') throw unauthorized('INVALID_REFRESH', 'Session expirée, reconnectez-vous');
    return { userId: outcome.userId, refreshToken: outcome.next, accessToken: await this.signAccess(outcome.userId) };
  }

  /** Logout: revokes the family of the given token (no error if unknown). */
  async revokeFamilyOf(token: string): Promise<void> {
    const [row] = await this.db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256Hex(token)));
    if (!row) return;
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
  }
}
