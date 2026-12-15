import { randomBytes } from 'node:crypto';
import { hmacSha256, safeEqual } from '../../lib/crypto.js';
import { badRequest } from '../../lib/errors.js';

export const QR_PREFIX = 'VC1';

export interface QrPayload {
  /** merchant id */
  m: string;
  /** amount (XOF), optional: payer enters it when absent */
  a?: number;
  /** expiry, unix seconds */
  e: number;
  /** single-use nonce */
  n: string;
}

/** Format: VC1.<base64url(JSON payload)>.<base64url(HMAC-SHA256(secret, "VC1." + payloadB64))> */
export function signQr(secret: string, p: Omit<QrPayload, 'n'> & { n?: string }): { qr: string; payload: QrPayload } {
  const payload: QrPayload = { m: p.m, ...(p.a !== undefined ? { a: p.a } : {}), e: p.e, n: p.n ?? randomBytes(16).toString('base64url') };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = hmacSha256(secret, `${QR_PREFIX}.${body}`, 'base64url');
  return { qr: `${QR_PREFIX}.${body}.${sig}`, payload };
}

export function verifyQr(secret: string, qr: string, now = Date.now()): QrPayload {
  const parts = qr.split('.');
  if (parts.length !== 3 || parts[0] !== QR_PREFIX) throw badRequest('QR_INVALID', 'QR code invalide');
  const [, body, sig] = parts as [string, string, string];
  const expected = hmacSha256(secret, `${QR_PREFIX}.${body}`, 'base64url');
  if (!safeEqual(expected, sig)) throw badRequest('QR_INVALID', 'QR code invalide');
  let p: QrPayload;
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as QrPayload;
  } catch {
    throw badRequest('QR_INVALID', 'QR code invalide');
  }
  if (typeof p.m !== 'string' || typeof p.e !== 'number' || typeof p.n !== 'string' || (p.a !== undefined && !Number.isSafeInteger(p.a))) {
    throw badRequest('QR_INVALID', 'QR code invalide');
  }
  if (p.e * 1000 <= now) throw badRequest('QR_EXPIRED', 'QR code expiré');
  return p;
}
