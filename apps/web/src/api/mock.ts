/**
 * API simulée en mémoire, mêmes types que l'API réelle.
 * - Code OTP de démo : 123456
 * - Transfert : PENDING_COLLECTION → COLLECTED → PAYOUT_PENDING → COMPLETED en ~5 s
 * - Montant se terminant par 13 (ex. 5 013) : échec du payout → REFUNDING → REFUNDED
 * - Montant se terminant par 66 (ex. 2 066) : échec du débit → FAILED
 */
import { detectNetwork, normalizeMsisdn, type Network } from '../lib/network';
import { uuid } from '../lib/id';
import {
  ApiError,

  type ApiClient,
  type Contact,
  type Me,
  type Quote,
  type Transfer,
  type TransferStatus,
  type Wallet,
} from './types';

export const MOCK_OTP = '123456';
const SESSION_KEY = 'vc.mock.session';
const PAGE_SIZE = 8;
const LIMITS = { perTransaction: 500_000, daily: 1_500_000 };

interface Session {
  phone: string;
  pin: string | null;
  displayName: string;
  wallets: Wallet[];
  loggedIn: boolean;
}

const wait = (min = 250, max = 700) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

export function computeFee(amount: number): number {
  return Math.max(50, Math.ceil((amount * 0.01) / 5) * 5);
}

const CONTACTS: Contact[] = [
  { msisdn: '+22898123456', network: 'FLOOZ', name: 'Afi Mensah' },
  { msisdn: '+22891234567', network: 'TMONEY', name: 'Yao Kodjo' },
  { msisdn: '+22899887766', network: 'FLOOZ', name: 'Ama Lawson' },
  { msisdn: '+22870556677', network: 'TMONEY', name: 'Koffi Adjo' },
  { msisdn: '+22879001122', network: 'FLOOZ', name: 'Esso Bawa' },
  { msisdn: '+22892443311', network: 'TMONEY', name: 'Mawuli Dogbe' },
];

const MERCHANTS: Record<string, string> = {
  'M-4821': 'Boutique Chez Ama',
  'M-1007': 'Pharmacie du Grand Marché',
  'M-2210': 'Café Kpalimé',
};

function ref(): string {
  return 'VC' + Math.random().toString(36).slice(2, 8).toUpperCase() + Date.now().toString(36).slice(-3).toUpperCase();
}

function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

function saveSession(s: Session | null) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
}

function seedTransfers(ownT: string, ownF: string): Transfer[] {
  const now = Date.now();
  const day = 86_400_000;
  type Seed = [daysAgo: number, kind: 'OUT' | 'IN' | 'MERCHANT', amount: number, contact: number, status?: TransferStatus];
  const seeds: Seed[] = [
    [0.1, 'OUT', 10_000, 0],
    [0.4, 'IN', 25_000, 1],
    [1.2, 'MERCHANT', 3_500, -1],
    [2.5, 'OUT', 5_013, 2, 'REFUNDED'],
    [4, 'OUT', 15_000, 3],
    [7, 'IN', 7_500, 4],
    [12, 'OUT', 50_000, 0],
    [18, 'MERCHANT', 12_000, -2],
    [26, 'OUT', 2_066, 5, 'FAILED'],
    [33, 'OUT', 20_000, 1],
    [38, 'IN', 100_000, 2],
    [45, 'OUT', 8_000, 4],
    [52, 'MERCHANT', 4_200, -3],
    [61, 'OUT', 30_000, 3],
    [70, 'IN', 12_500, 0],
    [84, 'OUT', 6_000, 5],
  ];
  const merchants = Object.entries(MERCHANTS);
  return seeds.map(([daysAgo, kind, amount, ci, status = 'COMPLETED'], i) => {
    const created = new Date(now - daysAgo * day);
    const c = ci >= 0 ? CONTACTS[ci] : null;
    const m = ci < 0 ? merchants[(-ci - 1) % merchants.length] : null;
    const isIn = kind === 'IN';
    const to: Network = isIn ? (c!.network === 'TMONEY' ? 'FLOOZ' : 'TMONEY') : c ? c.network : 'TMONEY';
    const from: Network = isIn ? (c ? c.network : 'FLOOZ') : to === 'TMONEY' ? 'FLOOZ' : 'TMONEY';
    const fee = kind === 'MERCHANT' || isIn ? 0 : computeFee(amount);
    const events = buildEvents(status, created.getTime());
    return {
      id: `seed-${i}`,
      reference: `VC${(9_100_000 + i * 7919).toString(36).toUpperCase()}`,
      status,
      kind: kind === 'MERCHANT' ? 'MERCHANT' : 'TRANSFER',
      direction: isIn ? 'IN' : 'OUT',
      amount,
      fee,
      total: amount + fee,
      receive: amount,
      from: kind === 'MERCHANT' ? 'TMONEY' : from,
      to: kind === 'MERCHANT' ? 'TMONEY' : to,
      sourceMsisdn: isIn ? c!.msisdn : kind === 'MERCHANT' || from === 'TMONEY' ? ownT : ownF,
      recipientMsisdn: isIn ? (to === 'TMONEY' ? ownT : ownF) : c ? c.msisdn : '+22890000000',
      counterpartyName: c?.name ?? m?.[1] ?? null,
      failureReason:
        status === 'FAILED'
          ? "Débit refusé par l'opérateur (solde insuffisant ou opération annulée)."
          : status === 'REFUNDED'
            ? "Le réseau de destination n'a pas pu créditer le bénéficiaire. Vous avez été remboursé."
            : null,
      createdAt: created.toISOString(),
      updatedAt: events[events.length - 1].at,
      events,
    } satisfies Transfer;
  });
}

function buildEvents(final: TransferStatus, start: number) {
  const path: TransferStatus[] =
    final === 'FAILED'
      ? ['PENDING_COLLECTION', 'FAILED']
      : final === 'REFUNDED'
        ? ['PENDING_COLLECTION', 'COLLECTED', 'PAYOUT_PENDING', 'REFUNDING', 'REFUNDED']
        : ['PENDING_COLLECTION', 'COLLECTED', 'PAYOUT_PENDING', 'COMPLETED'];
  return path.map((status, i) => ({ status, at: new Date(start + i * 1800).toISOString() }));
}

export function createMockApi(): ApiClient {
  let session = loadSession();
  let authed = false;
  let pinAttempts = 0;
  const transfers: Transfer[] = [];
  let seededFor: string | null = null;
  const idempotency = new Map<string, Transfer>();
  const quotes = new Map<string, Quote & { from: Network; to: Network; recipientMsisdn: string }>();

  function ensureSeed() {
    if (!session || seededFor === session.phone) return;
    const t = session.wallets.find((w) => w.network === 'TMONEY')?.msisdn ?? '+22890112233';
    const f = session.wallets.find((w) => w.network === 'FLOOZ')?.msisdn ?? '+22897445566';
    transfers.splice(0, transfers.length, ...seedTransfers(t, f));
    seededFor = session.phone;
  }

  function requireAuth(): Session {
    if (!authed || !session) throw new ApiError(401, 'UNAUTHORIZED', 'Session expirée. Reconnectez-vous.');
    ensureSeed();
    return session;
  }

  function checkPin(pin: string) {
    const s = requireAuth();
    if (pinAttempts >= 5) throw new ApiError(423, 'PIN_LOCKED', 'PIN bloqué après 5 essais. Réessayez plus tard.');
    if (pin !== s.pin) {
      pinAttempts++;
      const left = 5 - pinAttempts;
      throw new ApiError(403, 'INVALID_PIN', left > 0 ? `PIN incorrect. Il vous reste ${left} essai${left > 1 ? 's' : ''}.` : 'PIN bloqué.');
    }
    pinAttempts = 0;
  }

  function usedToday(): number {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return transfers
      .filter((t) => t.direction === 'OUT' && new Date(t.createdAt) >= start && t.status !== 'FAILED' && t.status !== 'REFUNDED')
      .reduce((s, t) => s + t.amount, 0);
  }

  function setStatus(t: Transfer, status: TransferStatus, reason?: string) {
    const at = new Date().toISOString();
    t.status = status;
    t.updatedAt = at;
    t.events = [...t.events, { status, at }];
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

  const clone = <T,>(v: T): T => structuredClone(v);

  return {
    isMock: true,

    async requestOtp(phone) {
      await wait(500, 900);
      if (!normalizeMsisdn(phone)) throw new ApiError(400, 'INVALID_PHONE', 'Numéro invalide.');
      return { sent: true };
    },

    async verifyOtp(phone, code) {
      await wait(500, 900);
      const msisdn = normalizeMsisdn(phone);
      if (!msisdn) throw new ApiError(400, 'INVALID_PHONE', 'Numéro invalide.');
      if (code !== MOCK_OTP) throw new ApiError(400, 'INVALID_OTP', 'Code incorrect. (Démo : 123456)');
      if (!session || session.phone !== msisdn) {
        const net = detectNetwork(msisdn) ?? 'TMONEY';
        const other = net === 'TMONEY' ? { network: 'FLOOZ' as const, msisdn: '+22897445566' } : { network: 'TMONEY' as const, msisdn: '+22890112233' };
        session = {
          phone: msisdn,
          pin: null,
          displayName: 'Kossi Agbéko',
          wallets: [
            { id: uuid(), network: net, msisdn, label: 'Principal' },
            { id: uuid(), network: other.network, msisdn: other.msisdn, label: 'Secondaire' },
          ],
          loggedIn: true,
        };
      }
      session.loggedIn = true;
      saveSession(session);
      authed = true;
      return {
        accessToken: 'mock-' + uuid(),
        user: { id: 'u_' + session.phone.slice(-6), phone: session.phone, displayName: session.displayName, hasPin: !!session.pin },
        needsPin: !session.pin,
      };
    },

    async setPin(pin, currentPin) {
      await wait();
      const s = requireAuth();
      if (!/^\d{4}$/.test(pin)) throw new ApiError(400, 'INVALID_PIN_FORMAT', 'Le PIN doit contenir 4 chiffres.');
      if (s.pin && currentPin === undefined) throw new ApiError(400, 'CURRENT_PIN_REQUIRED', 'PIN actuel requis.');
      if (s.pin && currentPin !== undefined) checkPin(currentPin);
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

    async me(): Promise<Me> {
      await wait();
      const s = requireAuth();
      return {
        id: 'u_' + s.phone.slice(-6),
        phone: s.phone,
        displayName: s.displayName,
        hasPin: !!s.pin,
        wallets: clone(s.wallets),
        limits: { ...LIMITS, usedToday: usedToday() },
      };
    },

    async addWallet({ network, msisdn, label }) {
      await wait();
      const s = requireAuth();
      const n = normalizeMsisdn(msisdn);
      if (!n) throw new ApiError(400, 'INVALID_PHONE', 'Numéro invalide.');
      if (s.wallets.some((w) => w.msisdn === n && w.network === network))
        throw new ApiError(409, 'WALLET_EXISTS', 'Ce numéro est déjà lié.');
      const w: Wallet = { id: uuid(), network, msisdn: n, label: label || 'Mon numéro' };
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
      return clone(CONTACTS);
    },

    async quote({ amount, from, to, recipientMsisdn }) {
      await wait(200, 450);
      requireAuth();
      if (!Number.isInteger(amount) || amount < 100) throw new ApiError(400, 'AMOUNT_TOO_LOW', 'Montant minimum : 100 FCFA.');
      if (amount > LIMITS.perTransaction) throw new ApiError(400, 'LIMIT_EXCEEDED', 'Plafond par transaction dépassé.');
      const fee = computeFee(amount);
      const q: Quote = {
        quoteId: 'q_' + uuid(),
        amount,
        fee,
        total: amount + fee,
        receive: amount,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      };
      quotes.set(q.quoteId, { ...q, from, to, recipientMsisdn });
      return clone(q);
    },

    async createTransfer({ quoteId, sourceMsisdn, pin }, key) {
      await wait(500, 900);
      const existing = idempotency.get(key);
      if (existing) return clone(existing);
      checkPin(pin);
      const q = quotes.get(quoteId);
      if (!q || new Date(q.expiresAt).getTime() < Date.now())
        throw new ApiError(410, 'QUOTE_EXPIRED', 'Le devis a expiré. Veuillez recommencer.');
      if (usedToday() + q.amount > LIMITS.daily) throw new ApiError(400, 'DAILY_LIMIT', 'Plafond journalier atteint.');
      const now = new Date().toISOString();
      const contact = CONTACTS.find((c) => c.msisdn === q.recipientMsisdn);
      const t: Transfer = {
        id: 't_' + uuid(),
        reference: ref(),
        status: 'PENDING_COLLECTION',
        kind: 'TRANSFER',
        direction: 'OUT',
        amount: q.amount,
        fee: q.fee,
        total: q.total,
        receive: q.receive,
        from: q.from,
        to: q.to,
        sourceMsisdn,
        recipientMsisdn: q.recipientMsisdn,
        counterpartyName: contact?.name ?? null,
        failureReason: null,
        createdAt: now,
        updatedAt: now,
        events: [{ status: 'PENDING_COLLECTION', at: now }],
      };
      quotes.delete(quoteId);
      transfers.unshift(t);
      idempotency.set(key, t);
      simulate(t);
      return clone(t);
    },

    async listTransfers(cursor) {
      await wait(350, 800);
      requireAuth();
      const start = cursor ? parseInt(cursor, 10) : 0;
      const items = transfers.slice(start, start + PAGE_SIZE);
      const next = start + PAGE_SIZE < transfers.length ? String(start + PAGE_SIZE) : null;
      return { items: clone(items), nextCursor: next };
    },

    async getTransfer(id) {
      await wait(120, 260);
      requireAuth();
      const t = transfers.find((x) => x.id === id);
      if (!t) throw new ApiError(404, 'NOT_FOUND', 'Transfert introuvable.');
      return clone(t);
    },

    async merchantQr() {
      await wait();
      const s = requireAuth();
      const id = 'M-' + s.phone.slice(-4);
      const name = `${s.displayName.split(' ')[0]} Shop`;
      return { merchantId: id, name, payload: `virachap://pay?m=${id}&n=${encodeURIComponent(name)}` };
    },

    async merchantPay({ merchantCode, amount, sourceMsisdn, pin }, key) {
      await wait(600, 1000);
      const existing = idempotency.get(key);
      if (existing) return clone(existing);
      checkPin(pin);
      if (!/^M-\d{4}$/.test(merchantCode)) throw new ApiError(404, 'MERCHANT_NOT_FOUND', 'Code marchand inconnu.');
      const now = new Date().toISOString();
      const net = detectNetwork(sourceMsisdn) ?? 'TMONEY';
      const t: Transfer = {
        id: 't_' + uuid(),
        reference: ref(),
        status: 'COMPLETED',
        kind: 'MERCHANT',
        direction: 'OUT',
        amount,
        fee: 0,
        total: amount,
        receive: amount,
        from: net,
        to: net,
        sourceMsisdn,
        recipientMsisdn: merchantCode,
        counterpartyName: MERCHANTS[merchantCode] ?? `Marchand ${merchantCode}`,
        failureReason: null,
        createdAt: now,
        updatedAt: now,
        events: buildEvents('COMPLETED', Date.now() - 3000),
      };
      transfers.unshift(t);
      idempotency.set(key, t);
      return clone(t);
    },
  };
}

