/**
 * QR marchand ViraChap : `VC1.<base64url(JSON payload)>.<base64url(HMAC)>`.
 * Le client ne vérifie pas la signature (c'est le rôle de l'API) : il lit seulement le contenu
 * pour l'afficher (montant, expiration) avant le paiement.
 */
export const QR_PREFIX = 'VC1';

export interface QrPayload {
  /** id marchand */
  m: string;
  /** montant XOF (optionnel) */
  a?: number;
  /** expiration, secondes unix */
  e: number;
  /** nonce à usage unique */
  n: string;
}

export interface ParsedMerchantQr {
  qr: string;
  merchantId: string;
  amount?: number;
  expiresAt: Date;
}

export function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(b64: string): string {
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/');
  const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4);
  const bin = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Lit un QR `VC1.…` ; `null` si le format est invalide. */
export function parseMerchantQr(raw: string): ParsedMerchantQr | null {
  const qr = raw.trim();
  const parts = qr.split('.');
  if (parts.length !== 3 || parts[0] !== QR_PREFIX || !parts[1] || !parts[2]) return null;
  try {
    const p = JSON.parse(base64UrlDecode(parts[1])) as Partial<QrPayload>;
    if (typeof p.m !== 'string' || typeof p.e !== 'number' || typeof p.n !== 'string') return null;
    if (p.a !== undefined && !Number.isSafeInteger(p.a)) return null;
    return { qr, merchantId: p.m, amount: p.a, expiresAt: new Date(p.e * 1000) };
  } catch {
    return null;
  }
}

/** Construit un QR non signé (API simulée uniquement). */
export function buildUnsignedQr(p: QrPayload, signature = 'mock'): string {
  return `${QR_PREFIX}.${base64UrlEncode(JSON.stringify(p))}.${signature}`;
}
