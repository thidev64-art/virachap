import type { FastifyBaseLogger } from 'fastify';
import { maskMsisdn } from '../config/networks.js';

/** Résultat d'un envoi accepté par le fournisseur. */
export interface SmsSendResult {
  providerMessageId: string | null;
}

/**
 * Passerelle SMS (même logique modulaire que les agrégateurs de paiement).
 * `send` lève une SmsError si le fournisseur refuse ou ne répond pas.
 */
export interface SmsProvider {
  readonly name: string;
  /** Coût réel d'un segment (FCFA) ; 0 pour le mock. */
  readonly costPerSegment: number;
  send(to: string, text: string): Promise<SmsSendResult>;
}

/** @deprecated ancien nom, conservé pour compatibilité. */
export type SmsSender = SmsProvider;

export class SmsError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'SmsError';
  }
}

// ---------------------------------------------------------------------------
// GSM-7 : un SMS de 160 caractères maximum = 1 segment = 12 FCFA.
// Un seul caractère hors alphabet GSM-7 (é est permis, mais pas ê, œ, emoji…) fait passer en UCS-2 : 70 caractères.

const GSM7_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM7_EXTENDED = '^{}\\[~]|€\f';
const BASIC = new Set(GSM7_BASIC);
const EXTENDED = new Set(GSM7_EXTENDED);

/** Longueur en septets GSM-7, ou null si le texte n'est pas encodable en GSM-7. */
export function gsm7Length(text: string): number | null {
  let n = 0;
  for (const ch of text) {
    if (BASIC.has(ch)) n += 1;
    else if (EXTENDED.has(ch)) n += 2;
    else return null;
  }
  return n;
}

export const SMS_SINGLE_SEGMENT = 160;

/** Garde-fou : refuse tout message qui coûterait plus d'un segment. */
export function assertSingleSegment(text: string): void {
  const len = gsm7Length(text);
  if (len === null) throw new SmsError('SMS_NOT_GSM7', 'Message SMS hors alphabet GSM-7 (passerait en UCS-2, 70 caractères)');
  if (len > SMS_SINGLE_SEGMENT) throw new SmsError('SMS_TOO_LONG', `Message SMS de ${len} caractères (> ${SMS_SINGLE_SEGMENT}, plusieurs segments)`);
}

/** Texte du SMS OTP : court, ASCII, compatible avec l'auto-remplissage iOS / Android. */
export const otpMessage = (code: string) => `ViraChap : votre code est ${code}. Valable 5 min. Ne le partagez jamais.`;

// ---------------------------------------------------------------------------

/**
 * Mock (dev et tests) : n'envoie rien et ne consomme aucun crédit.
 * Le contenu (qui contient le code) n'est affiché qu'en dev, jamais en production.
 */
export class MockSmsProvider implements SmsProvider {
  readonly name = 'mock';
  readonly costPerSegment = 0;
  constructor(
    private readonly log: FastifyBaseLogger,
    private readonly revealContent: boolean,
  ) {}

  async send(to: string, text: string): Promise<SmsSendResult> {
    if (this.revealContent) this.log.info({ sms: { to: maskMsisdn(to) } }, `[DEV SMS] ${text}`);
    else this.log.warn({ sms: { to: maskMsisdn(to) } }, 'SMS not sent: mock SMS provider in use');
    return { providerMessageId: null };
  }
}

/** @deprecated ancien nom. */
export const ConsoleSmsSender = MockSmsProvider;

export interface SmsProOptions {
  apiKey: string;
  senderId: string;
  apiUrl: string;
  costPerSegment: number;
  timeoutMs?: number;
  /** Tests : remplace fetch. */
  fetch?: typeof fetch;
}

/**
 * SMSPro Africa — POST {apiUrl}, Authorization: Bearer <clé>, corps { sender, phone, content, type: "OTP" }.
 * Réponse attendue : { status: "sent", messageId } (on accepte aussi `id`). Format à confirmer au premier vrai envoi.
 */
export class SmsProProvider implements SmsProvider {
  readonly name = 'smspro';
  readonly costPerSegment: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: SmsProOptions) {
    this.costPerSegment = opts.costPerSegment;
    this.fetchImpl = opts.fetch ?? fetch;
  }

  async send(to: string, text: string): Promise<SmsSendResult> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.opts.apiUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.opts.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ sender: this.opts.senderId, phone: to, content: text, type: 'OTP' }),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
    } catch (err) {
      const timeout = (err as Error).name === 'TimeoutError' || (err as Error).name === 'AbortError';
      throw new SmsError(timeout ? 'SMSPRO_TIMEOUT' : 'SMSPRO_NETWORK', `SMSPro injoignable : ${(err as Error).message}`);
    }
    let body: Record<string, unknown> = {};
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    if (!res.ok) throw new SmsError(`SMSPRO_HTTP_${res.status}`, `SMSPro a refusé l'envoi (HTTP ${res.status})`);
    const data = (typeof body.data === 'object' && body.data ? body.data : {}) as Record<string, unknown>;
    const status = String(body.status ?? data.status ?? '').toLowerCase();
    if (body.success === false || body.error || ['error', 'failed', 'fail', 'rejected'].includes(status)) {
      throw new SmsError('SMSPRO_REJECTED', `SMSPro a refusé l'envoi (${status || 'erreur'})`);
    }
    const id = body.messageId ?? body.id ?? data.messageId ?? data.id;
    return { providerMessageId: id === undefined || id === null ? null : String(id) };
  }
}
