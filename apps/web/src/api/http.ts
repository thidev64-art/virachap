import { ACCESS_TOKEN_CODES, messageForCode } from './errors';
import {
  ApiError,
  type ApiClient,
  type Announcement,
  type PlatformStatus,
  type Pricing,
  type Contact,
  type Favorite,
  type PublicProfile,
  type UserLookup,
  type UsernameAvailability,
  type Me,
  type Merchant,
  type MerchantQr,
  type OtpRequestResponse,
  type Page,
  type Quote,
  type Transfer,
  type VerifyOtpResponse,
  type Wallet,
  type PaymentRequest,
  type PublicRequest,
  type PayAttempt,
  type RecipientCheck,
  type WalletOverview,
  type WalletPreview,
  type WalletRechargeResult,
  type WalletRecipient,
  type WalletTransferResult,
  type WalletTx,
  type WalletWithdrawResult,
} from './types';

export interface HttpApiOptions {
  /** Appelé quand la session ne peut plus être rafraîchie (cookie absent, révoqué…). */
  onSessionEnded?: () => void;
}

export interface HttpApi extends ApiClient {
  /** Dev uniquement : invalide le jeton d'accès pour tester le refresh. */
  debugExpireAccessToken(): void;
}

/** Routes /auth qui ne doivent jamais déclencher de refresh automatique. */
const NO_REFRESH_PATHS = ['/auth/otp/request', '/auth/otp/verify', '/auth/refresh', '/auth/logout'];

async function toApiError(res: Response): Promise<ApiError> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  const err = (body as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | undefined)?.error;
  const code = err?.code ?? `HTTP_${res.status}`;
  return new ApiError(res.status, code, messageForCode(code, err?.details, err?.message), err?.details);
}

/**
 * Client HTTP réel.
 * - Jeton d'accès en mémoire uniquement ; refresh token dans le cookie httpOnly `vc_refresh`
 *   (Path=/v1/auth) → toutes les requêtes partent avec `credentials: 'include'`.
 * - Refresh « single-flight » : un seul POST /auth/refresh à la fois (l'API révoque toute la
 *   famille de jetons si un refresh token est réutilisé).
 * - `baseUrl` vide = même origine (proxy Vite `/v1` en dev).
 */
export function createHttpApi(baseUrl: string, opts: HttpApiOptions = {}): HttpApi {
  const root = baseUrl.replace(/\/+$/, '') + '/v1';
  let accessToken: string | null = null;
  let refreshing: Promise<boolean> | null = null;

  function send(path: string, init: { method: string; body?: unknown }, headers: Record<string, string> = {}): Promise<Response> {
    const h: Record<string, string> = { Accept: 'application/json', ...headers };
    if (init.body !== undefined) h['Content-Type'] = 'application/json';
    if (accessToken) h.Authorization = `Bearer ${accessToken}`;
    return fetch(root + path, {
      method: init.method,
      headers: h,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: 'include',
    });
  }

  function refresh(): Promise<boolean> {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        const res = await send('/auth/refresh', { method: 'POST', body: {} });
        if (!res.ok) {
          accessToken = null;
          return false;
        }
        const data = (await res.json()) as { accessToken: string };
        accessToken = data.accessToken;
        return true;
      } catch {
        return false;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  async function request<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    const res = await requestRaw(method, path, body, headers);
    if (res.status === 204) return undefined as T;
    return absolutize((await res.json()) as T);
  }

  /** Requête authentifiée (refresh automatique) ; renvoie la réponse brute, déjà vérifiée (2xx). */
  async function requestRaw(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response> {
    // Ne jamais partir avec un jeton en cours de remplacement.
    if (refreshing) await refreshing;
    const tokenUsed = accessToken;
    let res: Response;
    try {
      res = await send(path, { method, body }, headers);
    } catch {
      throw new ApiError(0, 'NETWORK', messageForCode('NETWORK'));
    }

    if (res.status === 401 && !NO_REFRESH_PATHS.includes(path)) {
      const err = await toApiError(res);
      // INVALID_PIN est aussi un 401 : on ne rafraîchit que pour un jeton d'accès expiré/absent.
      if (!ACCESS_TOKEN_CODES.has(err.code)) throw err;
      const ok = accessToken && accessToken !== tokenUsed ? true : await refresh();
      if (!ok) {
        opts.onSessionEnded?.();
        throw err;
      }
      try {
        res = await send(path, { method, body }, headers);
      } catch {
        throw new ApiError(0, 'NETWORK', messageForCode('NETWORK'));
      }
    }

    if (!res.ok) throw await toApiError(res);
    return res;
  }

  /** Les photos sont servies par l'API (« /v1/avatars/… ») : préfixer l'origine de l'API si elle est distincte. */
  const origin = baseUrl.replace(/\/+$/, '');
  function absolutize<T>(v: T): T {
    if (!origin || v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      v.forEach(absolutize);
      return v;
    }
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      const x = o[k];
      if (k === 'avatarUrl' && typeof x === 'string' && x.startsWith('/')) o[k] = origin + x;
      else if (x && typeof x === 'object') absolutize(x);
    }
    return v;
  }

  return {
    isMock: false,
    debugExpireAccessToken() {
      if (accessToken) accessToken = accessToken.slice(0, -4) + 'xxxx';
    },
    requestOtp: (phone) => request<OtpRequestResponse>('POST', '/auth/otp/request', { phone }),
    async verifyOtp(phone, code) {
      const r = await request<VerifyOtpResponse>('POST', '/auth/otp/verify', { phone, code });
      accessToken = r.accessToken;
      return r;
    },
    async setPin(pin, currentPin) {
      await request('POST', '/auth/pin', currentPin ? { pin, currentPin } : { pin });
    },
    refresh,
    async logout() {
      try {
        await request('POST', '/auth/logout', {});
      } finally {
        accessToken = null;
      }
    },
    me: () => request<Me>('GET', '/me'),
    addWallet: (input) => request<Wallet>('POST', '/wallets', input.label ? input : { network: input.network, msisdn: input.msisdn }),
    async removeWallet(id) {
      await request('DELETE', `/wallets/${encodeURIComponent(id)}`);
    },
    async recentContacts() {
      return (await request<{ contacts: Contact[] }>('GET', '/contacts/recent')).contacts;
    },
    updateProfile: (input) => request<PublicProfile>('PATCH', '/me', input),
    setAvatar: (image) => request<PublicProfile>('PUT', '/me/avatar', { image }),
    removeAvatar: () => request<PublicProfile>('DELETE', '/me/avatar'),
    usernameAvailable: (u) => request<UsernameAvailability>('GET', `/users/username-available?username=${encodeURIComponent(u)}`),
    checkRecipient: (m) => request<RecipientCheck>('GET', `/recipients/check?msisdn=${encodeURIComponent(m)}`),
    reportNumber: (msisdn, reason) => request<RecipientCheck>('POST', '/reports', { msisdn, reason }),
    withdrawReport: (msisdn) => request<RecipientCheck>('POST', '/reports/withdraw', { msisdn }),
    lookupUser: (u) => request<UserLookup>('GET', `/users/lookup?username=${encodeURIComponent(u)}`),
    async listFavorites() {
      return (await request<{ favorites: Favorite[] }>('GET', '/favorites')).favorites;
    },
    addFavorite: (input) => request<Favorite>('POST', '/favorites', input),
    renameFavorite: (id, name) => request<Favorite>('PATCH', `/favorites/${encodeURIComponent(id)}`, { name }),
    async removeFavorite(id) {
      await request('DELETE', `/favorites/${encodeURIComponent(id)}`);
    },
    async pushKey() {
      return (await request<{ publicKey: string }>('GET', '/push/key')).publicKey;
    },
    async subscribePush(sub) {
      await request('POST', '/push/subscriptions', { endpoint: sub.endpoint, keys: sub.keys });
    },
    async unsubscribePush(endpoint) {
      await request('DELETE', '/push/subscriptions', { endpoint });
    },
    testPush: () => request<{ devices: number }>('POST', '/push/test'),
    createRequest: (input) => request<PaymentRequest>('POST', '/requests', input),
    listRequests: async () => (await request<{ items: PaymentRequest[] }>('GET', '/requests')).items,
    getRequest: (id) => request<PaymentRequest>('GET', `/requests/${encodeURIComponent(id)}`),
    cancelRequest: (id) => request<PaymentRequest>('POST', `/requests/${encodeURIComponent(id)}/cancel`),
    getPublicRequest: (code) => request<PublicRequest>('GET', `/pay/${encodeURIComponent(code)}`),
    payRequest: (code, input) => request<{ attempt: PayAttempt; token: string }>('POST', `/pay/${encodeURIComponent(code)}`, input),
    getPayAttempt: (code, id, token) =>
      request<PayAttempt>('GET', `/pay/${encodeURIComponent(code)}/attempts/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`),
    quote: (input) => request<Quote>('POST', '/quotes', input),
    createTransfer: (input, key) => request<Transfer>('POST', '/transfers', input, { 'Idempotency-Key': key }),
    listTransfers(cursor, limit = 20) {
      const q = new URLSearchParams({ limit: String(limit) });
      if (cursor) q.set('cursor', cursor);
      return request<Page<Transfer>>('GET', `/transfers?${q}`);
    },
    getTransfer: (id) => request<Transfer>('GET', `/transfers/${encodeURIComponent(id)}`),
    async listMerchants() {
      return (await request<{ merchants: Merchant[] }>('GET', '/merchant')).merchants;
    },
    createMerchant: (input) => request<Merchant>('POST', '/merchant', input),
    merchantQr(input = {}) {
      const q = new URLSearchParams();
      if (input.amount) q.set('amount', String(input.amount));
      if (input.ttl) q.set('ttl', String(input.ttl));
      if (input.merchantId) q.set('merchantId', input.merchantId);
      const qs = q.toString();
      return request<MerchantQr>('GET', `/merchant/qr${qs ? `?${qs}` : ''}`);
    },
    merchantPay: (input, key) => request<Transfer>('POST', '/merchant/pay', input, { 'Idempotency-Key': key }),
    features: () => request<{ internalBalance: boolean }>('GET', '/features'),
    platformStatus: () => request<PlatformStatus>('GET', '/status'),
    pricing: () => request<Pricing>('GET', '/pricing'),
    activeAnnouncements: () => request<{ items: Announcement[] }>('GET', '/announcements/active'),
    wallet: () => request<WalletOverview>('GET', '/wallet'),
    walletTransactions(cursor, limit = 20) {
      const q = new URLSearchParams({ limit: String(limit) });
      if (cursor) q.set('cursor', cursor);
      return request<Page<WalletTx>>('GET', `/wallet/transactions?${q}`);
    },
    walletTransaction: (id) => request<WalletTx>('GET', `/wallet/transactions/${encodeURIComponent(id)}`),
    walletLookup: (query) => request<WalletRecipient>('GET', `/wallet/recipients/lookup?query=${encodeURIComponent(query)}`),
    walletPreview(op, amount) {
      const path = op === 'recharge' ? 'recharge' : op === 'internal' ? 'transfer' : 'withdraw';
      return request<WalletPreview>('POST', `/wallet/${path}/preview`, { amount });
    },
    walletRecharge: (input, key) => request<WalletRechargeResult>('POST', '/wallet/recharge', input, { 'Idempotency-Key': key }),
    walletTransfer: (input, key) => request<WalletTransferResult>('POST', '/wallet/transfer', input, { 'Idempotency-Key': key }),
    walletWithdraw: (input, key) => request<WalletWithdrawResult>('POST', '/wallet/withdraw', input, { 'Idempotency-Key': key }),
    adminRequest: <T,>(method: string, path: string, body?: unknown, headers?: Record<string, string>) => request<T>(method, '/admin' + path, body, headers),
    async adminDownload(path) {
      const res = await requestRaw('GET', '/admin' + path);
      const m = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') ?? '');
      return { blob: await res.blob(), filename: m?.[1] ?? null };
    },
  };
}
