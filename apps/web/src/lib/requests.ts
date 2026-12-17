import type { Me, PaymentRequest, RequestStatus } from '../api';
import { formatAmount } from './format';

/** Message prêt à envoyer sur WhatsApp / SMS. Court : il doit tenir dans l'aperçu de la conversation. */
export function shareMessage(r: Pick<PaymentRequest, 'amount' | 'note' | 'url'>, me: Me | null): string {
  const who = me?.displayName?.split(' ')[0] || (me?.username ? `@${me.username}` : null);
  const what = r.note ? `${formatAmount(r.amount)} pour « ${r.note} »` : formatAmount(r.amount);
  return `${who ? `${who} vous demande` : 'Demande de paiement :'} ${what}.\nPayez en un clic avec T-Money ou Flooz :\n${r.url}`;
}

export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

/** Feuille de partage du téléphone (WhatsApp, SMS, Messenger…), sinon copie. */
export async function shareRequest(text: string, url: string): Promise<'shared' | 'copied' | 'cancelled'> {
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'cancelled';
    }
  }
  await navigator.clipboard.writeText(url);
  return 'copied';
}

export const STATUS_LABEL: Record<RequestStatus, string> = {
  OPEN: 'En attente',
  PENDING: 'Paiement en cours',
  PAID: 'Payée',
  CANCELLED: 'Annulée',
  EXPIRED: 'Expirée',
};

export const STATUS_TONE: Record<RequestStatus, 'neutral' | 'success' | 'warning' | 'danger' | 'accent' | 'ink'> = {
  OPEN: 'accent',
  PENDING: 'warning',
  PAID: 'success',
  CANCELLED: 'neutral',
  EXPIRED: 'neutral',
};
