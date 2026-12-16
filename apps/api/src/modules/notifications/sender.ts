import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import type { Env } from '../../config/env.js';

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/**
 * Clés VAPID : variables d'environnement (obligatoires en production) ;
 * en dev, une paire est générée une fois et gardée dans .data/vapid.json (sinon les abonnements
 * deviendraient invalides à chaque redémarrage) ; en test, une paire éphémère.
 */
export function resolveVapid(env: Env): VapidKeys {
  const subject = env.VAPID_SUBJECT ?? 'mailto:dev@virachap.invalid';
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject };
  if (env.isTest) return { ...generateVAPIDKeys(), subject };
  const file = path.resolve('.data/vapid.json');
  if (existsSync(file)) {
    const k = JSON.parse(readFileSync(file, 'utf8')) as { publicKey: string; privateKey: string };
    return { ...k, subject };
  }
  const k = generateVAPIDKeys();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(k, null, 2), { mode: 0o600 });
  return { ...k, subject };
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushOptions {
  /** Durée de conservation par le service push si l'appareil est hors ligne (s). */
  ttl: number;
  urgency: 'very-low' | 'low' | 'normal' | 'high';
  /** Remplace une notification encore en attente portant le même sujet (≤ 32 caractères base64url). */
  topic?: string;
}

/** 201/200 = remis au service push ; 404/410 = abonnement mort (à supprimer). */
export interface PushSender {
  send(target: PushTarget, payload: string, opts: PushOptions): Promise<{ statusCode: number }>;
}

export class WebPushSender implements PushSender {
  constructor(private readonly vapid: VapidKeys) {}

  async send(target: PushTarget, payload: string, opts: PushOptions) {
    try {
      const r = await sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, payload, {
        TTL: opts.ttl,
        urgency: opts.urgency,
        ...(opts.topic ? { topic: opts.topic } : {}),
        vapidDetails: { subject: this.vapid.subject, publicKey: this.vapid.publicKey, privateKey: this.vapid.privateKey },
        timeout: 10_000,
      });
      return { statusCode: r.statusCode };
    } catch (err) {
      const statusCode = (err as { statusCode?: number }).statusCode;
      if (typeof statusCode === 'number') return { statusCode };
      throw err;
    }
  }
}

/** Tests : enregistre les envois au lieu de contacter Apple/Google. */
export class FakePushSender implements PushSender {
  readonly sent: Array<{ target: PushTarget; payload: Record<string, unknown>; opts: PushOptions }> = [];
  /** Code de réponse forcé par endpoint (ex. 410 pour simuler un abonnement expiré). */
  readonly responses = new Map<string, number>();

  async send(target: PushTarget, payload: string, opts: PushOptions) {
    this.sent.push({ target, payload: JSON.parse(payload) as Record<string, unknown>, opts });
    return { statusCode: this.responses.get(target.endpoint) ?? 201 };
  }
}

/**
 * Seuls les services push officiels sont acceptés comme endpoint : sinon un client pourrait faire
 * envoyer des requêtes par notre serveur vers n'importe quelle adresse (SSRF).
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

export function isAllowedEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}
