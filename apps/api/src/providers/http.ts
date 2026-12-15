import { ProviderError } from './types.js';

const PRE_SEND_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_CONNECT',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
]);

function errorCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.cause?.code ?? e?.code;
}

export interface JsonResponse {
  status: number;
  body: unknown;
  text: string;
}

/**
 * fetch + JSON with failover-oriented error classification.
 * `mutating` = true for requests that move money: a failure after the request may have reached the
 * provider is classified AMBIGUOUS. For reads everything is UNAVAILABLE (safe to retry).
 */
export async function requestJson(
  url: string,
  init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: unknown; mutating: boolean },
  signal: AbortSignal,
): Promise<JsonResponse> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method,
      headers: { Accept: 'application/json', ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
      body: init.body !== undefined ? JSON.stringify(init.body) : null,
      signal,
      redirect: 'error',
    });
  } catch (err) {
    const code = errorCode(err);
    if (code && PRE_SEND_CODES.has(code)) throw new ProviderError('UNAVAILABLE', `connection error ${code}`, true);
    if (!init.mutating) throw new ProviderError('UNAVAILABLE', `request failed: ${code ?? (err as Error).name}`, true);
    throw new ProviderError('AMBIGUOUS', `no response after send: ${code ?? (err as Error).name}`);
  }
  let text: string;
  try {
    text = await res.text();
  } catch {
    if (!init.mutating) throw new ProviderError('UNAVAILABLE', 'response body read failed', true);
    throw new ProviderError('AMBIGUOUS', 'response body read failed after send');
  }
  let body: unknown = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (res.status >= 500) throw new ProviderError('UNAVAILABLE', `provider HTTP ${res.status}`);
  if (res.status === 429) throw new ProviderError('UNAVAILABLE', 'provider rate limited');
  return { status: res.status, body, text };
}

export const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
export const asString = (v: unknown): string | undefined => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined);
