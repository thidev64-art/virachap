import type { FastifyBaseLogger } from 'fastify';
import { maskMsisdn } from '../config/networks.js';

export interface SmsSender {
  send(to: string, text: string): Promise<void>;
}

/**
 * Console "SMS" for dev. In production it never prints the message body (it may contain an OTP).
 * TODO: implement a real SMS gateway (e.g. local aggregator) behind this interface before launch.
 */
export class ConsoleSmsSender implements SmsSender {
  constructor(
    private readonly log: FastifyBaseLogger,
    private readonly revealContent: boolean,
  ) {}

  async send(to: string, text: string): Promise<void> {
    if (this.revealContent) this.log.info({ sms: { to: maskMsisdn(to) } }, `[DEV SMS] ${text}`);
    else this.log.warn({ sms: { to: maskMsisdn(to) } }, 'SMS not sent: console SMS sender in use');
  }
}
