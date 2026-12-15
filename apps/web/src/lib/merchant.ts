/** Charge utile des QR marchands ViraChap. */
export interface MerchantPayload {
  code: string;
  name?: string;
  amount?: number;
}

const CODE_RE = /^M-\d{4}$/i;

/** Accepte `virachap://pay?m=M-4821&n=Nom&a=5000` ou un code brut `M-4821`. */
export function parseMerchantPayload(raw: string): MerchantPayload | null {
  const text = raw.trim();
  if (CODE_RE.test(text)) return { code: text.toUpperCase() };
  if (!text.toLowerCase().startsWith('virachap://pay')) return null;
  const query = text.split('?')[1] ?? '';
  const params = new URLSearchParams(query);
  const code = params.get('m')?.toUpperCase();
  if (!code || !CODE_RE.test(code)) return null;
  const a = parseInt(params.get('a') ?? '', 10);
  return { code, name: params.get('n') ?? undefined, amount: Number.isFinite(a) && a > 0 ? a : undefined };
}

export function buildMerchantPayload(p: MerchantPayload): string {
  const params = new URLSearchParams({ m: p.code });
  if (p.name) params.set('n', p.name);
  if (p.amount) params.set('a', String(p.amount));
  return `virachap://pay?${params.toString()}`;
}
