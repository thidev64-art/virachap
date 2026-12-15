import {
  ApiError,
  type ApiClient,
  type Contact,
  type Me,
  type MerchantQr,
  type Page,
  type Quote,
  type Transfer,
  type VerifyOtpResponse,
  type Wallet,
} from './types';

/**
 * Client HTTP réel. Access token gardé en mémoire uniquement ;
 * refresh token en cookie httpOnly (credentials: 'include').
 */
export function createHttpApi(baseUrl: string): ApiClient {
  const root = baseUrl.replace(/\/+$/, '') + '/v1';
  let accessToken: string | null = null;
  let refreshing: Promise<boolean> | null = null;

  async function raw(path: string, init: RequestInit = {}, headers: Record<string, string> = {}): Promise<Response> {
    const h: Record<string, string> = { Accept: 'application/json', ...headers };
    if (init.body !== undefined) h['Content-Type'] = 'application/json';
    if (accessToken) h.Authorization = `Bearer ${accessToken}`;
    return fetch(root + path, { ...init, headers: h, credentials: 'include' });
  }

  async function parse<T>(res: Response): Promise<T> {
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const data: unknown = text ? JSON.parse(text) : undefined;
    if (!res.ok) {
      const body = (data ?? {}) as Partial<{ code: string; message: string; error: string }>;
      throw new ApiError(res.status, body.code ?? body.error ?? `HTTP_${res.status}`, body.message ?? 'Une erreur est survenue.');
    }
    return data as T;
  }

  async function doRefresh(): Promise<boolean> {
    refreshing ??= (async () => {
      try {
        const res = await raw('/auth/refresh', { method: 'POST', body: '{}' });
        if (!res.ok) {
          accessToken = null;
          return false;
        }
        const data = (await res.json()) as { accessToken?: string };
        accessToken = data.accessToken ?? null;
        return !!accessToken;
      } catch {
        return false;
      } finally {
        queueMicrotask(() => (refreshing = null));
      }
    })();
    return refreshing;
  }

  async function request<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    const init: RequestInit = { method, body: body === undefined ? undefined : JSON.stringify(body) };
    let res: Response;
    try {
      res = await raw(path, init, headers);
    } catch {
      throw new ApiError(0, 'NETWORK', 'Connexion impossible. Vérifiez votre réseau.');
    }
    if (res.status === 401 && !path.startsWith('/auth/')) {
      if (await doRefresh()) res = await raw(path, init, headers);
    }
    return parse<T>(res);
  }

  return {
    isMock: false,
    requestOtp: (phone) => request('POST', '/auth/otp/request', { phone }),
    async verifyOtp(phone, code) {
      const r = await request<VerifyOtpResponse>('POST', '/auth/otp/verify', { phone, code });
      accessToken = r.accessToken;
      return r;
    },
    setPin: (pin, currentPin) => request('POST', '/auth/pin', currentPin ? { pin, currentPin } : { pin }),
    refresh: doRefresh,
    async logout() {
      try {
        await request('POST', '/auth/logout', {});
      } finally {
        accessToken = null;
      }
    },
    me: () => request<Me>('GET', '/me'),
    addWallet: (input) => request<Wallet>('POST', '/wallets', input),
    removeWallet: (id) => request<void>('DELETE', `/wallets/${encodeURIComponent(id)}`),
    async recentContacts() {
      const r = await request<Contact[] | { items: Contact[] }>('GET', '/contacts/recent');
      return Array.isArray(r) ? r : r.items;
    },
    quote: (input) => request<Quote>('POST', '/quotes', input),
    createTransfer: (input, key) => request<Transfer>('POST', '/transfers', input, { 'Idempotency-Key': key }),
    listTransfers: (cursor) =>
      request<Page<Transfer>>('GET', `/transfers${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),
    getTransfer: (id) => request<Transfer>('GET', `/transfers/${encodeURIComponent(id)}`),
    merchantQr: () => request<MerchantQr>('GET', '/merchant/qr'),
    merchantPay: (input, key) => request<Transfer>('POST', '/merchant/pay', input, { 'Idempotency-Key': key }),
  };
}
