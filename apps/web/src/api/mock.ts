/**
 * API simulée en mémoire, mêmes types et mêmes codes d'erreur que l'API réelle.
 * - Code OTP : renvoyé dans `devCode` (toujours 123456)
 * - Transfert : PENDING_COLLECTION → COLLECTED → PAYOUT_PENDING → COMPLETED en ~5 s
 * - Montant se terminant par 13 (ex. 5 013) : payout échoué → REFUNDING → REFUNDED
 * - Montant se terminant par 66 (ex. 2 066) : débit échoué → FAILED
 */
import { detectNetwork, normalizeMsisdn, type Network } from '../lib/network';
import { uuid } from '../lib/id';
import { buildUnsignedQr, parseMerchantQr } from '../lib/merchant';
import { messageForCode } from './errors';
import {
  ApiError,
  type ApiClient,
  type Contact,
  type Favorite,
  type PublicProfile,
  type Merchant,
  type Quote,
  type Transfer,
  type TransferStatus,
  type Wallet,
} from './types';

export const MOCK_OTP = '123456';
const SESSION_KEY = 'vc.mock.session';
const LIMITS = { perTransaction: 500_000, daily: 2_000_000 };
const WEAK_PINS = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '1212']);

interface Session {
  phone: string;
  pin: string | null;
  createdAt: string;
  wallets: Wallet[];
  merchants: Merchant[];
  loggedIn: boolean;
  username?: string | null;
  displayName?: string | null;
  /** data URL (le mock n'a pas de serveur de photos) */
  avatar?: string | null;
  favorites?: Favorite[];
}

/** Annuaire fictif pour tester l'envoi par pseudo (@kofi, @ama.d, @yao_t). */
const DIRECTORY: Array<PublicProfile & { wallets: Partial<Record<Network, string>> }> = [
  { username: 'kofi', displayName: 'Kofi Mensah', avatarUrl: null, wallets: { TMONEY: '+22890556611', FLOOZ: '+22899556611' } },
  { username: 'ama.d', displayName: 'Ama Dzifa', avatarUrl: null, wallets: { FLOOZ: '+22898334455' } },
  { username: 'yao_t', displayName: 'Yao Tchalla', avatarUrl: null, wallets: { TMONEY: '+22891778899' } },
];
const USERNAME_RE = /^[a-z][a-z0-9_.]{2,19}$/;
const RESERVED = new Set(['admin', 'support', 'virachap', 'tmoney', 'flooz', 'moov', 'yas']);
const normUser = (u: string) => u.trim().replace(/^@+/, '').toLowerCase();
const maskMsisdn = (m: string) => `+228 •• •• ${m.slice(-4, -2)} ${m.slice(-2)}`;
const publicOf = (d: (typeof DIRECTORY)[number]): PublicProfile => ({ username: d.username, displayName: d.displayName, avatarUrl: d.avatarUrl });
const networksOf = (d: (typeof DIRECTORY)[number]) => (Object.keys(d.wallets) as Network[]).sort();

const wait = (min = 250, max = 700) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

function fail(status: number, code: string, details?: Record<string, unknown>): never {
  throw new ApiError(status, code, messageForCode(code, details), details);
}

/** Miroir de apps/api/src/config/fees.ts (barème par paliers, arrondi au franc supérieur). */
const FEE_TIERS = [
  { upTo: 5_000, bps: 150 },
  { upTo: 50_000, bps: 120 },
  { upTo: 200_000, bps: 100 },
  { upTo: Infinity, bps: 80 },
];
export function computeFee(amount: number): number {
  const tier = FEE_TIERS.find((t) => amount <= t.upTo)!;
  return Math.min(5_000, Math.max(25, Math.ceil((amount * tier.bps) / 10_000)));
}

const CONTACTS: Array<Pick<Contact, 'msisdn' | 'network'>> = [
  { msisdn: '+22898123456', network: 'FLOOZ' },
  { msisdn: '+22891234567', network: 'TMONEY' },
  { msisdn: '+22899887766', network: 'FLOOZ' },
  { msisdn: '+22870556677', network: 'TMONEY' },
  { msisdn: '+22879001122', network: 'FLOOZ' },
];

const SEED_MERCHANTS = [
  { id: 'm-seed-1', name: 'Boutique Chez Ama' },
  { id: 'm-seed-2', name: 'Pharmacie du Grand Marché' },
];

function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const s = raw ? (JSON.parse(raw) as Session) : null;
    return s ? { ...s, merchants: s.merchants ?? [], createdAt: s.createdAt ?? new Date().toISOString() } : null;
  } catch {
    return null;
  }
}

function saveSession(s: Session | null) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
}

function buildEvents(final: TransferStatus, start: number) {
  const path: TransferStatus[] =
    final === 'FAILED'
      ? ['PENDING_COLLECTION', 'FAILED']
      : final === 'REFUNDED'
        ? ['PENDING_COLLECTION', 'COLLECTED', 'PAYOUT_PENDING', 'REFUNDING', 'REFUNDED']
        : ['PENDING_COLLECTION', 'COLLECTED', 'PAYOUT_PENDING', 'COMPLETED'];
  return path.map((status, i) => ({ status, from: i ? path[i - 1] : null, note: null, at: new Date(start + i * 1800).toISOString() }));
}

function seedTransfers(ownT: string, ownF: string): Transfer[] {
  const now = Date.now();
  const day = 86_400_000;
  type Seed = [daysAgo: number, kind: 'OUT' | 'IN' | 'MERCHANT', amount: number, contact: number, status?: TransferStatus];
  const seeds: Seed[] = [
    [0.1, 'OUT', 10_000, 0],
    [0.4, 'IN', 25_000, 1],
    [1.2, 'MERCHANT', 3_500, 0],
    [2.5, 'OUT', 5_013, 2, 'REFUNDED'],
    [4, 'OUT', 15_000, 3],
    [7, 'IN', 7_500, 4],
    [12, 'OUT', 50_000, 0],
    [18, 'MERCHANT', 12_000, 1],
    [26, 'OUT', 2_066, 1, 'FAILED'],
    [33, 'OUT', 20_000, 1],
    [38, 'IN', 100_000, 2],
    [45, 'OUT', 8_000, 4],
    [61, 'OUT', 30_000, 3],
    [70, 'IN', 12_500, 0],
  ];
  const own = (n: Network) => (n === 'TMONEY' ? ownT : ownF);
  return seeds.map(([daysAgo, kind, amount, ci, status = 'COMPLETED'], i) => {
    const created = new Date(now - daysAgo * day).getTime();
    const c = CONTACTS[ci % CONTACTS.length];
    let from: Network, to: Network, source: string, recipient: string;
    if (kind === 'IN') {
      from = c.network;
      to = c.network === 'TMONEY' ? 'FLOOZ' : 'TMONEY';
      source = c.msisdn;
      recipient = own(to);
    } else if (kind === 'MERCHANT') {
      from = 'TMONEY';
      to = 'FLOOZ';
      source = ownT;
      recipient = '+22896000' + String(100 + i);
    } else {
      to = c.network;
      from = to === 'TMONEY' ? 'FLOOZ' : 'TMONEY';
      source = own(from);
      recipient = c.msisdn;
    }
    const fee = kind === 'OUT' ? computeFee(amount) : 0;
    const events = buildEvents(status, created);
    return {
      id: uuid(),
      type: kind === 'MERCHANT' ? 'MERCHANT' : 'P2P',
      status,
      amount,
      fee,
      total: amount + fee,
      receive: amount,
      currency: 'XOF',
      from,
      to,
      sourceMsisdn: source,
      recipientMsisdn: recipient,
      merchant: kind === 'MERCHANT' ? SEED_MERCHANTS[ci % SEED_MERCHANTS.length] : null,
      paymentUrl: null,
      failureReason:
        status === 'FAILED'
          ? "Débit refusé par l'opérateur (solde insuffisant ou opération annulée)."
          : status === 'REFUNDED'
            ? "Le réseau de destination n'a pas pu créditer le bénéficiaire."
            : null,
      needsReview: false,
      createdAt: new Date(created).toISOString(),
      updatedAt: events[events.length - 1].at,
      events,
    } satisfies Transfer;
  });
}

export function createMockApi(): ApiClient {
  let session = loadSession();
  let authed = false;
  let pinAttempts = 0;
  const transfers: Transfer[] = [];
  let seededFor: string | null = null;
  const idempotency = new Map<string, Transfer>();
  const quotes = new Map<string, Quote & { used?: boolean }>();
  const usedNonces = new Set<string>();

  function ensureSeed() {
    if (!session || seededFor === session.phone) return;
    const t = session.wallets.find((w) => w.network === 'TMONEY')?.msisdn ?? '+22890112233';
    const f = session.wallets.find((w) => w.network === 'FLOOZ')?.msisdn ?? '+22897445566';
    transfers.splice(0, transfers.length, ...seedTransfers(t, f));
    seededFor = session.phone;
  }

  function requireAuth(): Session {
    if (!authed || !session) fail(401, 'UNAUTHORIZED');
    ensureSeed();
    return session;
  }

  function checkPin(pin: string) {
    const s = requireAuth();
    if (!s.pin) fail(403, 'PIN_NOT_SET');
    if (pinAttempts >= 5) fail(423, 'PIN_LOCKED');
    if (pin !== s.pin) {
      pinAttempts++;
      if (pinAttempts >= 5) fail(423, 'PIN_LOCKED');
      fail(401, 'INVALID_PIN', { remainingAttempts: 5 - pinAttempts });
    }
    pinAttempts = 0;
  }

  function usedToday(): number {
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    const mine = new Set(session?.wallets.map((w) => w.msisdn));
    return transfers
      .filter((t) => mine.has(t.sourceMsisdn) && new Date(t.createdAt) >= start && t.status !== 'FAILED' && t.status !== 'REFUNDED')
      .reduce((s, t) => s + t.total, 0);
  }

  function setStatus(t: Transfer, status: TransferStatus, reason?: string) {
    const at = new Date().toISOString();
    const prev = t.status;
    t.status = status;
    t.updatedAt = at;
    t.paymentUrl = null;
    t.events = [...(t.events ?? []), { status, from: prev, note: reason ?? null, at }];
    if (reason) t.failureReason = reason;
  }

  function simulate(t: Transfer) {
    const tail = t.amount % 100;
    const steps: Array<[number, TransferStatus, string?]> =
      tail === 66
        ? [[2200, 'FAILED', "Débit refusé par l'opérateur (solde insuffisant ou opération annulée)."]]
        : tail === 13
          ? [
              [1600, 'COLLECTED'],
              [1000, 'PAYOUT_PENDING'],
              [2200, 'REFUNDING', "Le réseau de destination n'a pas pu créditer le bénéficiaire."],
              [2400, 'REFUNDED'],
            ]
          : [
              [1600, 'COLLECTED'],
              [1000, 'PAYOUT_PENDING'],
              [2000, 'COMPLETED'],
            ];
    let delay = 0;
    for (const [d, status, reason] of steps) {
      delay += d;
      setTimeout(() => setStatus(t, status, reason), delay);
    }
  }

  function makeQuote(s: Session, amount: number, from: Network, to: Network, recipientMsisdn: string, merchant = false, user: PublicProfile | null = null): Quote {
    if (!Number.isInteger(amount) || amount < 100) fail(400, 'AMOUNT_TOO_LOW');
    if (amount > LIMITS.perTransaction) fail(400, 'AMOUNT_TOO_HIGH');
    if (usedToday() + amount + (merchant ? 0 : computeFee(amount)) > LIMITS.daily) fail(422, 'DAILY_LIMIT_EXCEEDED');
    const recipient = normalizeMsisdn(recipientMsisdn);
    if (!recipient) fail(400, 'VALIDATION_ERROR');
    if (!merchant && detectNetwork(recipient) && detectNetwork(recipient) !== to) fail(400, 'NETWORK_MISMATCH');
    void s;
    const fee = merchant ? 0 : computeFee(amount);
    const q: Quote = {
      quoteId: uuid(),
      amount,
      fee,
      total: amount + fee,
      receive: amount,
      from,
      to,
      recipientMsisdn: user ? maskMsisdn(recipient) : recipient,
      recipientUser: user,
      currency: 'XOF',
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
    quotes.set(q.quoteId, q);
    return q;
  }

  function startTransfer(s: Session, q: Quote & { used?: boolean }, sourceMsisdn: string, merchant: Transfer['merchant']): Transfer {
    const source = normalizeMsisdn(sourceMsisdn);
    if (!source || !s.wallets.some((w) => w.msisdn === source)) fail(400, 'SOURCE_NOT_LINKED');
    if (source === q.recipientMsisdn) fail(400, 'SAME_NUMBER');
    if (q.used) fail(409, 'QUOTE_ALREADY_USED');
    if (new Date(q.expiresAt).getTime() < Date.now()) fail(410, 'QUOTE_EXPIRED');
    q.used = true;
    const now = new Date().toISOString();
    const id = uuid();
    const t: Transfer = {
      id,
      type: merchant ? 'MERCHANT' : 'P2P',
      status: 'PENDING_COLLECTION',
      amount: q.amount,
      fee: q.fee,
      total: q.total,
      receive: q.receive,
      currency: 'XOF',
      from: detectNetwork(source) ?? q.from,
      to: q.to,
      sourceMsisdn: source,
      recipientMsisdn: q.recipientMsisdn,
      recipientUser: q.recipientUser ?? null,
      merchant,
      // Même parcours que l'agrégateur réel : page de confirmation qui revient sur l'app.
      paymentUrl: `${window.location.origin}/transfers/return?transferId=${id}`,
      failureReason: null,
      needsReview: false,
      createdAt: now,
      updatedAt: now,
      events: [{ status: 'PENDING_COLLECTION', from: null, note: null, at: now }],
    };
    transfers.unshift(t);
    simulate(t);
    return t;
  }

  const clone = <T,>(v: T): T => structuredClone(v);
  const summary = (t: Transfer): Transfer => {
    const { events: _events, ...rest } = clone(t);
    void _events;
    return rest;
  };

  return {
    isMock: true,

    async requestOtp(phone) {
      await wait(500, 900);
      if (!normalizeMsisdn(phone)) fail(400, 'VALIDATION_ERROR');
      return { sent: true, expiresIn: 300, devCode: MOCK_OTP };
    },

    async verifyOtp(phone, code) {
      await wait(500, 900);
      const msisdn = normalizeMsisdn(phone);
      if (!msisdn) fail(400, 'VALIDATION_ERROR');
      if (code !== MOCK_OTP) fail(400, 'OTP_INVALID', { remainingAttempts: 4 });
      if (!session || session.phone !== msisdn) {
        const net = detectNetwork(msisdn) ?? 'TMONEY';
        const other: Wallet =
          net === 'TMONEY'
            ? { id: uuid(), network: 'FLOOZ', msisdn: '+22897445566', label: 'Flooz' }
            : { id: uuid(), network: 'TMONEY', msisdn: '+22890112233', label: 'T-Money' };
        session = {
          phone: msisdn,
          pin: null,
          createdAt: new Date().toISOString(),
          wallets: [{ id: uuid(), network: net, msisdn, label: 'Principal' }, other],
          merchants: [],
          loggedIn: true,
        };
      }
      session.loggedIn = true;
      saveSession(session);
      authed = true;
      return {
        accessToken: 'mock-' + uuid(),
        expiresIn: 900,
        user: { id: 'u_' + session.phone.slice(-6), phone: session.phone, hasPin: !!session.pin },
        needsPin: !session.pin,
      };
    },

    async setPin(pin, currentPin) {
      await wait();
      const s = requireAuth();
      if (!/^\d{4}$/.test(pin)) fail(400, 'VALIDATION_ERROR');
      if (s.pin && !currentPin) fail(403, 'PIN_ALREADY_SET');
      if (s.pin && currentPin) checkPin(currentPin);
      if (WEAK_PINS.has(pin)) fail(400, 'WEAK_PIN');
      s.pin = pin;
      saveSession(s);
    },

    async refresh() {
      await wait(150, 350);
      authed = !!session?.loggedIn;
      return authed;
    },

    async logout() {
      await wait(150, 300);
      authed = false;
      if (session) {
        session.loggedIn = false;
        saveSession(session);
      }
    },

    async me() {
      await wait();
      const s = requireAuth();
      return {
        id: 'u_' + s.phone.slice(-6),
        phone: s.phone,
        hasPin: !!s.pin,
        username: s.username ?? null,
        displayName: s.displayName ?? null,
        avatarUrl: s.avatar ?? null,
        createdAt: s.createdAt,
        wallets: clone(s.wallets),
      };
    },

    async addWallet({ network, msisdn, label }) {
      await wait();
      const s = requireAuth();
      const n = normalizeMsisdn(msisdn);
      if (!n) fail(400, 'VALIDATION_ERROR');
      if (detectNetwork(n) !== network) fail(400, 'NETWORK_MISMATCH');
      if (s.wallets.some((w) => w.msisdn === n)) fail(409, 'WALLET_EXISTS');
      if (s.wallets.length >= 5) fail(400, 'TOO_MANY_WALLETS');
      const w: Wallet = { id: uuid(), network, msisdn: n, label: label || (network === 'TMONEY' ? 'T-Money' : 'Flooz') };
      s.wallets.push(w);
      saveSession(s);
      return clone(w);
    },

    async removeWallet(id) {
      await wait();
      const s = requireAuth();
      s.wallets = s.wallets.filter((w) => w.id !== id);
      saveSession(s);
    },

    async recentContacts() {
      await wait();
      requireAuth();
      const kofi = DIRECTORY[0];
      return [
        { msisdn: maskMsisdn(kofi.wallets.FLOOZ!), network: 'FLOOZ' as Network, user: publicOf(kofi), lastAt: new Date(Date.now() - 3_600_000).toISOString(), count: 3 },
        ...CONTACTS.map((c, i) => ({ ...c, user: null, lastAt: new Date(Date.now() - i * 86_400_000).toISOString(), count: 5 - i })),
      ];
    },

    async updateProfile({ displayName, username }) {
      await wait();
      const s = requireAuth();
      if (username !== undefined) {
        const u = normUser(username);
        if (!USERNAME_RE.test(u) || RESERVED.has(u) || u.endsWith('.')) fail(400, 'USERNAME_INVALID');
        if (DIRECTORY.some((d) => d.username === u)) fail(409, 'USERNAME_TAKEN');
        s.username = u;
      }
      if (displayName !== undefined) s.displayName = displayName?.trim() || null;
      saveSession(s);
      return { username: s.username ?? '', displayName: s.displayName ?? null, avatarUrl: s.avatar ?? null };
    },

    async setAvatar(image) {
      await wait(400, 800);
      const s = requireAuth();
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(image) || image.length > 210_000) fail(400, 'AVATAR_INVALID');
      s.avatar = image;
      saveSession(s);
      return { username: s.username ?? '', displayName: s.displayName ?? null, avatarUrl: image };
    },

    async removeAvatar() {
      await wait();
      const s = requireAuth();
      s.avatar = null;
      saveSession(s);
      return { username: s.username ?? '', displayName: s.displayName ?? null, avatarUrl: null };
    },

    async usernameAvailable(raw) {
      await wait(150, 300);
      const s = requireAuth();
      const u = normUser(raw);
      if (u.length < 3) return { username: u, available: false, reason: 'Au moins 3 caractères' };
      if (!/^[a-z]/.test(u)) return { username: u, available: false, reason: 'Doit commencer par une lettre' };
      if (!USERNAME_RE.test(u) || u.endsWith('.')) return { username: u, available: false, reason: 'Lettres, chiffres, « _ » et « . » uniquement' };
      if (RESERVED.has(u)) return { username: u, available: false, reason: 'Pseudo réservé' };
      if (DIRECTORY.some((d) => d.username === u) && s.username !== u) return { username: u, available: false, reason: 'Déjà pris' };
      return { username: u, available: true };
    },

    async lookupUser(raw) {
      await wait(250, 500);
      const s = requireAuth();
      const u = normUser(raw);
      if (s.username && s.username === u) {
        return { username: u, displayName: s.displayName ?? null, avatarUrl: s.avatar ?? null, isMe: true, networks: [...new Set(s.wallets.map((w) => w.network))].sort() };
      }
      const d = DIRECTORY.find((x) => x.username === u);
      if (!d) fail(404, 'USER_NOT_FOUND');
      return { ...publicOf(d), isMe: false, networks: networksOf(d) };
    },

    async listFavorites() {
      await wait(150, 350);
      return clone(requireAuth().favorites ?? []);
    },

    async addFavorite({ name, msisdn, username }) {
      await wait();
      const s = requireAuth();
      const favs = (s.favorites ??= []);
      let f: Favorite;
      if (username) {
        const d = DIRECTORY.find((x) => x.username === normUser(username));
        if (!d) fail(404, 'USER_NOT_FOUND');
        if (favs.some((x) => x.user?.username === d.username)) fail(409, 'FAVORITE_EXISTS');
        f = { id: uuid(), name: name?.trim() || d.displayName || `@${d.username}`, msisdn: null, network: null, user: { ...publicOf(d), networks: networksOf(d) }, createdAt: new Date().toISOString() };
      } else {
        const n = msisdn ? normalizeMsisdn(msisdn) : null;
        if (!n) fail(400, 'VALIDATION_ERROR');
        const network = detectNetwork(n);
        if (!network) fail(400, 'UNKNOWN_NETWORK');
        if (favs.some((x) => x.msisdn === n)) fail(409, 'FAVORITE_EXISTS');
        f = { id: uuid(), name: name?.trim() || n, msisdn: n, network, user: null, createdAt: new Date().toISOString() };
      }
      favs.push(f);
      saveSession(s);
      return clone(f);
    },

    async renameFavorite(id, name) {
      await wait();
      const s = requireAuth();
      const f = s.favorites?.find((x) => x.id === id);
      if (!f) fail(404, 'FAVORITE_NOT_FOUND');
      f.name = name.trim();
      saveSession(s);
      return clone(f);
    },

    async removeFavorite(id) {
      await wait();
      const s = requireAuth();
      s.favorites = (s.favorites ?? []).filter((x) => x.id !== id);
      saveSession(s);
    },

    // Démo : pas de serveur push ; la notification de test est affichée localement par le service worker.
    async pushKey() {
      return null;
    },
    async subscribePush() {
      await wait(100, 200);
    },
    async unsubscribePush() {
      await wait(100, 200);
    },
    async testPush() {
      await wait(200, 400);
      requireAuth();
      const reg = await navigator.serviceWorker?.getRegistration();
      await reg?.showNotification('Notifications activées', {
        body: 'Vous serez prévenu à chaque envoi et à chaque argent reçu.',
        icon: '/icon-192.png',
        badge: '/badge-96.png',
        tag: 'test',
        lang: 'fr-FR',
        data: { url: '/' },
      });
      return { devices: reg ? 1 : 0 };
    },

    async quote(input) {
      await wait(200, 450);
      const s = requireAuth();
      const { amount, from, to } = input;
      if (input.recipientUsername) {
        const u = normUser(input.recipientUsername);
        if (s.username === u) fail(400, 'SELF_RECIPIENT');
        const d = DIRECTORY.find((x) => x.username === u);
        if (!d) fail(404, 'USER_NOT_FOUND');
        const m = d.wallets[to];
        if (!m) fail(422, 'RECIPIENT_NO_WALLET');
        return clone(makeQuote(s, amount, from, to, m, false, publicOf(d)));
      }
      return clone(makeQuote(s, amount, from, to, input.recipientMsisdn!));
    },

    async createTransfer({ quoteId, sourceMsisdn, pin }, key) {
      await wait(500, 900);
      if (!key) fail(400, 'IDEMPOTENCY_KEY_REQUIRED');
      const existing = idempotency.get(key);
      if (existing) return clone(existing);
      const s = requireAuth();
      checkPin(pin);
      const q = quotes.get(quoteId);
      if (!q) fail(410, 'QUOTE_EXPIRED');
      const t = startTransfer(s, q, sourceMsisdn, null);
      idempotency.set(key, t);
      return clone(t);
    },

    async listTransfers(cursor, limit = 20) {
      await wait(350, 800);
      requireAuth();
      const start = cursor ? parseInt(cursor, 10) : 0;
      const items = transfers.slice(start, start + limit).map(summary);
      return { items, nextCursor: start + limit < transfers.length ? String(start + limit) : null };
    },

    async getTransfer(id) {
      await wait(120, 260);
      requireAuth();
      const t = transfers.find((x) => x.id === id);
      if (!t) fail(404, 'NOT_FOUND');
      return clone(t);
    },

    async listMerchants() {
      await wait();
      return clone(requireAuth().merchants);
    },

    async createMerchant({ name, network, msisdn }) {
      await wait();
      const s = requireAuth();
      const n = normalizeMsisdn(msisdn);
      if (!n || name.trim().length < 2) fail(400, 'VALIDATION_ERROR');
      if (detectNetwork(n) !== network) fail(400, 'NETWORK_MISMATCH');
      const m: Merchant = { id: uuid(), name: name.trim(), network, msisdn: n, active: true };
      s.merchants.push(m);
      saveSession(s);
      return clone(m);
    },

    async merchantQr({ amount, ttl = 300, merchantId } = {}) {
      await wait();
      const s = requireAuth();
      const m = s.merchants.find((x) => (merchantId ? x.id === merchantId : x.active));
      if (!m) fail(404, 'MERCHANT_NOT_FOUND');
      const e = Math.floor(Date.now() / 1000) + ttl;
      const nonce = uuid().replace(/-/g, '').slice(0, 22);
      const qr = buildUnsignedQr({ m: m.id, ...(amount ? { a: amount } : {}), e, n: nonce });
      return { qr, merchant: { id: m.id, name: m.name }, amount: amount ?? null, expiresAt: new Date(e * 1000).toISOString(), nonce };
    },

    async merchantPay({ qr, amount, sourceMsisdn, pin }, key) {
      await wait(600, 1000);
      const existing = idempotency.get(key);
      if (existing) return clone(existing);
      const s = requireAuth();
      checkPin(pin);
      const p = parseMerchantQr(qr);
      if (!p) fail(400, 'QR_INVALID');
      if (p.expiresAt.getTime() < Date.now()) fail(400, 'QR_EXPIRED');
      if (p.amount !== undefined && amount !== undefined && amount !== p.amount) fail(400, 'AMOUNT_MISMATCH');
      const value = p.amount ?? amount;
      if (value === undefined) fail(400, 'AMOUNT_REQUIRED');
      const m = s.merchants.find((x) => x.id === p.merchantId);
      if (!m) fail(404, 'MERCHANT_NOT_FOUND');
      const nonce = qr.split('.')[1];
      if (usedNonces.has(nonce)) fail(409, 'QR_ALREADY_USED');
      const from = detectNetwork(sourceMsisdn);
      if (!from) fail(400, 'NETWORK_UNKNOWN');
      const q = makeQuote(s, value, from, m.network, m.msisdn, true);
      const t = startTransfer(s, q, sourceMsisdn, { id: m.id, name: m.name });
      usedNonces.add(nonce);
      idempotency.set(key, t);
      return clone(t);
    },
  };
}
