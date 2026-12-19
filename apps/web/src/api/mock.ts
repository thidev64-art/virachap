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
  type PaymentRequest,
  type PayAttempt,
  type RequestStatus,
  type RecipientCheck,
  type ReportReason,
  type WalletOp,
  type WalletPreview,
  type WalletRechargeResult,
  type WalletRecipient,
  type WalletTransferResult,
  type WalletTx,
  type WalletWithdrawResult,
} from './types';
import { WALLET_FEES, WALLET_MAX, walletFee } from '../lib/wallet';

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
/** Démo anti-arnaque : un numéro déjà signalé par d'autres utilisateurs. */
const MOCK_FLAGGED: Record<string, { reports: number; reasons: ReportReason[] }> = {
  '+22896000666': { reports: 14, reasons: ['FAKE_REFUND', 'IMPERSONATION'] },
};
const REPORTS_KEY = 'vc.mock.reports';
const loadReports = (): Record<string, ReportReason> => {
  try {
    return JSON.parse(localStorage.getItem(REPORTS_KEY) ?? '{}');
  } catch {
    return {};
  }
};
const USERNAME_RE = /^[a-z][a-z0-9_.]{2,19}$/;
const RESERVED = new Set(['admin', 'support', 'virachap', 'tmoney', 'flooz', 'moov', 'yas']);
const normUser = (u: string) => u.trim().replace(/^@+/, '').toLowerCase();
const maskMsisdn = (m: string) => `+228 •• •• ${m.slice(-4, -2)} ${m.slice(-2)}`;
const publicOf = (d: (typeof DIRECTORY)[number]): PublicProfile => ({ username: d.username, displayName: d.displayName, avatarUrl: d.avatarUrl });
const networksOf = (d: (typeof DIRECTORY)[number]) => (Object.keys(d.wallets) as Network[]).sort();

const wait = (min = 250, max = 700) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

// ---------- demandes « Payez-moi » (démo) ----------
interface MockRequest {
  id: string;
  code: string;
  amount: number;
  note: string | null;
  network: Network;
  payoutMsisdn: string;
  createdAt: string;
  expiresAt: string;
  cancelled: boolean;
  attempt: { id: string; msisdn: string; from: Network; payerName: string | null; createdAt: string } | null;
}
const REQUESTS_KEY = 'vc.mock.requests';
const MOCK_SETTLE_MS = 3500;
function loadRequests(): MockRequest[] {
  try {
    return JSON.parse(localStorage.getItem(REQUESTS_KEY) ?? '[]') as MockRequest[];
  } catch {
    return [];
  }
}
function saveRequests(rs: MockRequest[]) {
  localStorage.setItem(REQUESTS_KEY, JSON.stringify(rs.slice(0, 50)));
}
const attemptDone = (r: MockRequest) => !!r.attempt && Date.now() - new Date(r.attempt.createdAt).getTime() > MOCK_SETTLE_MS;
function attemptOf(r: MockRequest): PayAttempt {
  const a = r.attempt!;
  const fee = computeFee(r.amount);
  return {
    id: a.id,
    status: attemptDone(r) ? 'COMPLETED' : 'PENDING_COLLECTION',
    amount: r.amount,
    fee,
    total: r.amount + fee,
    from: a.from,
    to: r.network,
    payerMsisdn: a.msisdn,
    paymentUrl: null,
    failureReason: null,
    createdAt: a.createdAt,
  };
}
function requestView(r: MockRequest): PaymentRequest {
  const paid = attemptDone(r);
  const status: RequestStatus = paid ? 'PAID' : r.attempt ? 'PENDING' : r.cancelled ? 'CANCELLED' : new Date(r.expiresAt).getTime() < Date.now() ? 'EXPIRED' : 'OPEN';
  return {
    id: r.id,
    code: r.code,
    url: `${location.origin}/p/${r.code}`,
    amount: r.amount,
    note: r.note,
    status,
    network: r.network,
    payoutMsisdn: r.payoutMsisdn,
    expiresAt: r.expiresAt,
    createdAt: r.createdAt,
    paidAt: paid ? new Date(new Date(r.attempt!.createdAt).getTime() + MOCK_SETTLE_MS).toISOString() : null,
    payment: r.attempt
      ? { transferId: r.attempt.id, status: paid ? 'COMPLETED' : 'PENDING_COLLECTION', payerName: r.attempt.payerName, payerMsisdn: r.attempt.msisdn, payerNetwork: r.attempt.from }
      : null,
  };
}

function fail(status: number, code: string, details?: Record<string, unknown>): never {
  throw new ApiError(status, code, messageForCode(code, details), details);
}

/** Miroir de apps/api/src/config/fees.ts : 7 % du montant (arrondi au franc supérieur) + 50 FCFA fixes. */
export function computeFee(amount: number): number {
  return Math.ceil((amount * 700) / 10_000) + 50;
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
    // Paiement QR : même barème par défaut que le pont (7 % + 50 FCFA, payés par le client).
    if (usedToday() + amount + computeFee(amount) > LIMITS.daily) fail(422, 'DAILY_LIMIT_EXCEEDED');
    const recipient = normalizeMsisdn(recipientMsisdn);
    if (!recipient) fail(400, 'VALIDATION_ERROR');
    if (!merchant && detectNetwork(recipient) && detectNetwork(recipient) !== to) fail(400, 'NETWORK_MISMATCH');
    void s;
    const fee = computeFee(amount);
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

  // ----- Portefeuille ViraChap (démo : 2 500 FCFA offerts, recharges et retraits aboutis en ~3 s) -----
  let walletBalance = 2_500;
  const walletTxs: WalletTx[] = [];
  const walletKeys = new Map<string, unknown>();
  const walletRef = () => `VC-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${uuid().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
  const walletPreviewOf = (op: WalletOp, amount: number): WalletPreview => {
    if (!Number.isInteger(amount) || amount < WALLET_FEES[op].minAmount) fail(400, 'AMOUNT_TOO_LOW');
    if (amount > WALLET_MAX) fail(400, 'AMOUNT_TOO_HIGH');
    const fee = walletFee(op, amount);
    return { operation: op, amount, fee, total: amount + fee, receive: amount, currency: 'XOF' };
  };
  const newWalletTx = (p: Omit<WalletTx, 'id' | 'reference' | 'currency' | 'createdAt' | 'updatedAt' | 'externalProviderRef' | 'paymentUrl' | 'note'> & Partial<WalletTx>): WalletTx => {
    const now = new Date().toISOString();
    const t: WalletTx = { id: uuid(), reference: walletRef(), currency: 'XOF', createdAt: now, updatedAt: now, externalProviderRef: null, paymentUrl: null, note: null, ...p };
    walletTxs.unshift(t);
    return t;
  };
  const walletTransferOf = (type: 'RECHARGE' | 'WITHDRAWAL', p: WalletPreview, network: Network, msisdn: string, status: TransferStatus): Transfer => {
    const now = new Date().toISOString();
    const t: Transfer = {
      id: uuid(),
      type,
      status,
      amount: p.amount,
      fee: p.fee,
      total: p.total,
      receive: p.receive,
      currency: 'XOF',
      from: network,
      to: network,
      sourceMsisdn: msisdn,
      recipientMsisdn: msisdn,
      merchant: null,
      paymentUrl: null,
      failureReason: null,
      needsReview: false,
      createdAt: now,
      updatedAt: now,
      events: [{ status, from: null, note: null, at: now }],
    };
    transfers.unshift(t);
    return t;
  };

  function walletLookupLocal(query: string): WalletRecipient {
    const s = requireAuth();
    const q = query.trim();
    const msisdn = normalizeMsisdn(q.replace(/^@/, ''));
    if (msisdn && (msisdn === s.phone)) return { found: true, self: true, user: { username: s.username ?? 'moi', displayName: s.displayName ?? null, avatarUrl: null }, phone: maskMsisdn(s.phone) };
    const d = msisdn ? DIRECTORY.find((x) => Object.values(x.wallets).includes(msisdn)) : DIRECTORY.find((x) => x.username === normUser(q));
    if (!d) return { found: false };
    return { found: true, self: false, user: publicOf(d), phone: maskMsisdn(Object.values(d.wallets)[0] ?? '+22890000000') };
  }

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

    // Démo « Payez-moi » : les demandes sont gardées dans ce navigateur ; un paiement aboutit en ~3 s.
    async createRequest(input) {
      await wait(250, 500);
      const s = requireAuth();
      const w = s.wallets.find((x) => x.id === input.walletId);
      if (!w) fail(404, 'WALLET_NOT_FOUND');
      if (input.amount < 100) fail(400, 'AMOUNT_TOO_LOW');
      if (input.amount > LIMITS.perTransaction) fail(400, 'AMOUNT_TOO_HIGH');
      const note = (input.note ?? '').trim() || null;
      if (note && /(https?:|www\.|@|\d[\d\s.-]{6,}\d)/i.test(note)) fail(400, 'NOTE_INVALID');
      const code = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'[b % 57]).join('');
      const r: MockRequest = {
        id: uuid(),
        code,
        amount: input.amount,
        note,
        network: w.network,
        payoutMsisdn: w.msisdn,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString(),
        cancelled: false,
        attempt: null,
      };
      saveRequests([r, ...loadRequests()]);
      return requestView(r);
    },
    async listRequests() {
      await wait(200, 400);
      requireAuth();
      return loadRequests().map(requestView);
    },
    async getRequest(id) {
      await wait(100, 200);
      requireAuth();
      const r = loadRequests().find((x) => x.id === id);
      if (!r) fail(404, 'REQUEST_NOT_FOUND');
      return requestView(r);
    },
    async cancelRequest(id) {
      await wait(200, 300);
      requireAuth();
      const all = loadRequests();
      const r = all.find((x) => x.id === id);
      if (!r) fail(404, 'REQUEST_NOT_FOUND');
      if (requestView(r).status === 'PAID') fail(409, 'REQUEST_ALREADY_PAID');
      r.cancelled = true;
      saveRequests(all);
      return requestView(r);
    },
    async getPublicRequest(code) {
      await wait(200, 400);
      const r = loadRequests().find((x) => x.code === code);
      if (!r) fail(404, 'REQUEST_NOT_FOUND');
      const s = loadSession();
      const fee = computeFee(r.amount);
      return {
        code: r.code,
        url: `${location.origin}/p/${r.code}`,
        amount: r.amount,
        note: r.note,
        status: requestView(r).status,
        requester: { displayName: s?.displayName ?? null, username: s?.username ?? null, avatarUrl: s?.avatar ?? null, phone: `+228 •• •• ${r.payoutMsisdn.slice(-4, -2)} ${r.payoutMsisdn.slice(-2)}` },
        network: r.network,
        fee,
        total: r.amount + fee,
        currency: 'XOF',
        expiresAt: r.expiresAt,
      };
    },
    async payRequest(code, input) {
      await wait(400, 700);
      const all = loadRequests();
      const r = all.find((x) => x.code === code);
      if (!r) fail(404, 'REQUEST_NOT_FOUND');
      const msisdn = normalizeMsisdn(input.msisdn);
      if (!msisdn) fail(400, 'VALIDATION_ERROR');
      const from = detectNetwork(msisdn);
      if (!from) fail(400, 'UNKNOWN_NETWORK');
      const st = requestView(r).status;
      if (st === 'PAID') fail(409, 'REQUEST_ALREADY_PAID');
      if (st === 'CANCELLED') fail(410, 'REQUEST_CANCELLED');
      if (st === 'EXPIRED') fail(410, 'REQUEST_EXPIRED');
      if (msisdn === r.payoutMsisdn) fail(400, 'SELF_PAYMENT');
      if (!r.attempt || r.attempt.msisdn !== msisdn) {
        if (st === 'PENDING') fail(409, 'REQUEST_PAYMENT_IN_PROGRESS');
        r.attempt = { id: uuid(), msisdn, from, payerName: (input.payerName ?? '').trim() || null, createdAt: new Date().toISOString() };
        saveRequests(all);
      }
      return { attempt: attemptOf(r), token: 'mock-token-0000000000' };
    },
    async getPayAttempt(code, id) {
      await wait(150, 300);
      const r = loadRequests().find((x) => x.code === code);
      if (!r?.attempt || r.attempt.id !== id) fail(404, 'ATTEMPT_NOT_FOUND');
      return attemptOf(r);
    },

    async checkRecipient(msisdn) {
      await wait(200, 400);
      const s = requireAuth();
      const m = normalizeMsisdn(msisdn);
      if (!m) fail(400, 'VALIDATION_ERROR');
      const self = s.phone === m || s.wallets.some((w) => w.msisdn === m);
      const done = transfers.filter((t) => t.recipientMsisdn === m && t.status === 'COMPLETED');
      const tried = transfers.some((t) => t.recipientMsisdn === m);
      const d = DIRECTORY.find((x) => Object.values(x.wallets)[0] === m);
      const flagged = MOCK_FLAGGED[m];
      const mine = loadReports()[m] ?? null;
      return {
        msisdn: m,
        network: detectNetwork(m),
        self,
        known: self || done.length > 0,
        sentCount: done.length,
        lastSentAt: done[0]?.createdAt ?? null,
        user: d && !self ? { ...publicOf(d), memberSince: '2026-03-02T10:00:00.000Z' } : null,
        reports: flagged ? flagged.reports + (mine ? 1 : 0) : 0,
        reportReasons: flagged?.reasons ?? [],
        myReport: mine,
        canReport: !self && tried,
      } satisfies RecipientCheck;
    },
    async reportNumber(msisdn, reason) {
      const c = await this.checkRecipient(msisdn);
      if (c.self) fail(400, 'SELF_REPORT');
      if (!c.canReport) fail(400, 'REPORT_NOT_ALLOWED');
      localStorage.setItem(REPORTS_KEY, JSON.stringify({ ...loadReports(), [c.msisdn]: reason }));
      return this.checkRecipient(msisdn);
    },
    async withdrawReport(msisdn) {
      const all = loadReports();
      delete all[normalizeMsisdn(msisdn) ?? ''];
      localStorage.setItem(REPORTS_KEY, JSON.stringify(all));
      return this.checkRecipient(msisdn);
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

    async features() {
      return { internalBalance: true };
    },

    async platformStatus() {
      const on = { enabled: true, message: null };
      return {
        maintenance: { enabled: false, message: null },
        networks: { TMONEY: on, FLOOZ: on },
        services: { bridge: on, recharge: on, internal: on, withdrawal: on, merchantQr: on, wallet: on },
        internalBalanceEnabled: true,
      };
    },

    async pricing() {
      const rate = (op: keyof typeof WALLET_FEES) => ({ bps: WALLET_FEES[op].bps, fixedFee: WALLET_FEES[op].fixed, minFee: WALLET_FEES[op].minFee });
      return {
        currency: 'XOF' as const,
        fees: { bridge: { bps: 700, fixedFee: 50, minFee: 0 }, merchantQr: { bps: 700, fixedFee: 50, minFee: 0 }, recharge: rate('recharge'), internal: rate('internal'), withdrawal: rate('withdrawal') },
        limits: { minAmount: 200, maxPerTransaction: 500_000, maxPerDay: 2_000_000, rechargeMin: WALLET_FEES.recharge.minAmount, internalMin: WALLET_FEES.internal.minAmount, withdrawalMin: WALLET_FEES.withdrawal.minAmount },
      };
    },

    async activeAnnouncements() {
      return { items: [] };
    },

    async wallet() {
      await wait(150, 350);
      requireAuth();
      return { balance: walletBalance, currency: 'XOF', status: 'ACTIVE', transactions: clone(walletTxs.slice(0, 20)), nextCursor: null };
    },

    async walletTransactions() {
      await wait(150, 350);
      requireAuth();
      return { items: clone(walletTxs), nextCursor: null };
    },

    async walletTransaction(id) {
      await wait(100, 200);
      requireAuth();
      const t = walletTxs.find((x) => x.id === id);
      if (!t) fail(404, 'TRANSACTION_NOT_FOUND');
      return clone(t);
    },

    async walletLookup(query) {
      await wait(200, 400);
      return walletLookupLocal(query);
    },

    async walletPreview(op, amount) {
      await wait(120, 260);
      requireAuth();
      return walletPreviewOf(op, amount);
    },

    async walletRecharge({ amount, network, sourceMsisdn }, key) {
      await wait(500, 900);
      const prev = walletKeys.get(`r:${key}`);
      if (prev) return clone(prev as WalletRechargeResult);
      const s = requireAuth();
      const p = walletPreviewOf('recharge', amount);
      const source = normalizeMsisdn(sourceMsisdn);
      if (!source || !s.wallets.some((w) => w.msisdn === source)) fail(400, 'SOURCE_NOT_LINKED');
      const t = walletTransferOf('RECHARGE', p, network, source, 'PENDING_COLLECTION');
      t.paymentUrl = `${window.location.origin}/portefeuille/suivi/${t.id}`;
      const tx = newWalletTx({ type: 'RECHARGE', status: 'PENDING', direction: 'IN', amount: p.amount, fee: p.fee, total: p.total, network, msisdn: source, counterparty: null, transferId: t.id });
      setTimeout(() => {
        setStatus(t, 'COLLECTED');
        setStatus(t, 'COMPLETED', `Solde ViraChap crédité de ${p.amount} FCFA`);
        t.failureReason = null;
        walletBalance += p.amount;
        tx.status = 'COMPLETED';
        tx.updatedAt = new Date().toISOString();
      }, 3000);
      const r: WalletRechargeResult = { transaction: clone(tx), transfer: clone(t) };
      walletKeys.set(`r:${key}`, r);
      return clone(r);
    },

    async walletTransfer({ amount, recipient, pin, note }, key) {
      await wait(400, 700);
      const prev = walletKeys.get(`t:${key}`);
      if (prev) return clone(prev as WalletTransferResult);
      requireAuth();
      checkPin(pin);
      const found = walletLookupLocal(recipient);
      if (!found.found) fail(404, 'RECIPIENT_NOT_FOUND');
      if (found.self) fail(400, 'SELF_TRANSFER');
      const p = walletPreviewOf('internal', amount);
      if (walletBalance < p.total) fail(422, 'INSUFFICIENT_BALANCE', { balance: walletBalance, required: p.total });
      walletBalance -= p.total;
      const tx = newWalletTx({ type: 'INTERNAL_TRANSFER', status: 'COMPLETED', direction: 'OUT', amount: p.amount, fee: p.fee, total: p.total, network: null, msisdn: null, counterparty: found.user, transferId: null, note: note ?? null });
      const r: WalletTransferResult = { transaction: clone(tx), balance: walletBalance };
      walletKeys.set(`t:${key}`, r);
      return clone(r);
    },

    async walletWithdraw({ amount, network, msisdn, pin }, key) {
      await wait(500, 900);
      const prev = walletKeys.get(`w:${key}`);
      if (prev) return clone(prev as WalletWithdrawResult);
      requireAuth();
      checkPin(pin);
      const to = normalizeMsisdn(msisdn);
      if (!to) fail(400, 'VALIDATION_ERROR');
      if (detectNetwork(to) && detectNetwork(to) !== network) fail(400, 'NETWORK_MISMATCH');
      const p = walletPreviewOf('withdrawal', amount);
      if (walletBalance < p.total) fail(422, 'INSUFFICIENT_BALANCE', { balance: walletBalance, required: p.total });
      walletBalance -= p.total;
      const t = walletTransferOf('WITHDRAWAL', p, network, to, 'COLLECTED');
      const tx = newWalletTx({ type: 'WITHDRAWAL', status: 'PENDING', direction: 'OUT', amount: p.amount, fee: p.fee, total: p.total, network, msisdn: to, counterparty: null, transferId: t.id });
      setTimeout(() => setStatus(t, 'PAYOUT_PENDING'), 1000);
      setTimeout(() => {
        setStatus(t, 'COMPLETED');
        tx.status = 'COMPLETED';
        tx.updatedAt = new Date().toISOString();
      }, 3000);
      const r: WalletWithdrawResult = { transaction: clone(tx), transfer: clone(t), balance: walletBalance };
      walletKeys.set(`w:${key}`, r);
      return clone(r);
    },

    // Mode démo : personne n'est administrateur (le lien /admin n'apparaît pas).
    async adminRequest() {
      await wait(150, 300);
      return fail(403, 'ADMIN_ONLY');
    },
    async adminDownload() {
      return fail(403, 'ADMIN_ONLY');
    },
  };
}
