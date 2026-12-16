import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Network } from '../../config/networks.js';
import type { AppContext } from '../../context.js';
import type { Executor } from '../../db/index.js';
import { users, wallets } from '../../db/schema.js';
import { AppError, badRequest, notFound } from '../../lib/errors.js';

type UserRow = typeof users.$inferSelect;

/** Pseudo : 3 à 20 caractères, commence par une lettre, lettres/chiffres/_/. (stocké en minuscules). */
export const USERNAME_RE = /^[a-z][a-z0-9_.]{2,19}$/;

const RESERVED = new Set([
  'admin', 'administrateur', 'support', 'aide', 'help', 'virachap', 'vira', 'bpay', 'tmoney', 't-money', 'flooz', 'moov', 'yas', 'mixx',
  'togocom', 'moneyfusion', 'moneroo', 'system', 'systeme', 'root', 'service', 'securite', 'security', 'official', 'officiel', 'api', 'null',
]);

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

/** Raison pour laquelle le pseudo est refusé, ou null s'il est valide (format seulement). */
export function usernameProblem(u: string): string | null {
  if (u.length < 3) return 'Au moins 3 caractères';
  if (u.length > 20) return '20 caractères maximum';
  if (!/^[a-z]/.test(u)) return 'Doit commencer par une lettre';
  if (!USERNAME_RE.test(u)) return 'Lettres, chiffres, « _ » et « . » uniquement';
  if (u.endsWith('.') || u.includes('..')) return 'Point mal placé';
  if (RESERVED.has(u)) return 'Pseudo réservé';
  return null;
}

export function assertUsername(u: string) {
  const p = usernameProblem(u);
  if (p) throw badRequest('USERNAME_INVALID', p);
}

export const avatarUrl = (u: Pick<UserRow, 'id' | 'avatar' | 'avatarUpdatedAt'>) =>
  u.avatar ? `/v1/avatars/${u.id}?v=${(u.avatarUpdatedAt ?? new Date(0)).getTime()}` : null;

export interface PublicProfile {
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export const publicProfile = (u: UserRow): PublicProfile => ({
  username: u.username ?? '',
  displayName: u.displayName,
  avatarUrl: avatarUrl(u),
});

/** « +228 •• •• 50 87 » : le numéro d'un destinataire désigné par pseudo n'est jamais exposé. */
export const maskMsisdn = (m: string) => `+228 •• •• ${m.slice(-4, -2)} ${m.slice(-2)}`;

export async function findByUsername(db: Executor, username: string): Promise<UserRow | undefined> {
  const [u] = await db.select().from(users).where(eq(users.username, normalizeUsername(username)));
  return u;
}

export async function profilesById(db: Executor, ids: string[]): Promise<Map<string, PublicProfile>> {
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return new Map();
  const rows = await db.select().from(users).where(inArray(users.id, uniq));
  return new Map(rows.map((u) => [u.id, publicProfile(u)]));
}

/** Réseaux sur lesquels l'utilisateur peut recevoir (au moins un numéro lié). */
export async function receivingNetworks(db: Executor, userId: string): Promise<Network[]> {
  const rows = await db.select({ network: wallets.network }).from(wallets).where(eq(wallets.userId, userId));
  return [...new Set(rows.map((r) => r.network))].sort() as Network[];
}

/** Numéro qui reçoit pour ce pseudo sur ce réseau : le premier numéro lié de ce réseau. */
export async function resolveRecipient(ctx: AppContext, senderId: string, username: string, network: Network) {
  const u = await findByUsername(ctx.db, username);
  if (!u || !u.username) throw notFound('USER_NOT_FOUND', 'Aucun utilisateur avec ce pseudo');
  if (u.id === senderId) throw badRequest('SELF_RECIPIENT', 'Vous ne pouvez pas vous envoyer de l’argent par pseudo');
  const [w] = await ctx.db
    .select()
    .from(wallets)
    .where(and(eq(wallets.userId, u.id), eq(wallets.network, network)))
    .orderBy(asc(wallets.createdAt))
    .limit(1);
  if (!w) throw new AppError(422, 'RECIPIENT_NO_WALLET', `@${u.username} ne reçoit pas sur ce réseau`);
  return { user: u, msisdn: w.msisdn };
}

/** Décode une photo de profil (data URL) ; null si invalide. */
export function parseAvatar(dataUrl: string): { mime: string; bytes: Buffer } | null {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const bytes = Buffer.from(m[2]!, 'base64');
  if (bytes.length < 64 || bytes.length > MAX_AVATAR_BYTES) return null;
  const sig = bytes.subarray(0, 12);
  const ok =
    (m[1] === 'image/jpeg' && sig[0] === 0xff && sig[1] === 0xd8) ||
    (m[1] === 'image/png' && sig.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) ||
    (m[1] === 'image/webp' && sig.subarray(0, 4).toString('ascii') === 'RIFF' && sig.subarray(8, 12).toString('ascii') === 'WEBP');
  return ok ? { mime: m[1]!, bytes } : null;
}

export const MAX_AVATAR_BYTES = 150_000;
