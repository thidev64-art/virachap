import type { Transfer, TransferStatus } from '../api/types';
import type { BadgeTone } from '../design-system/components/Badge';
import { NETWORK_META } from './network';

export const STATUS_META: Record<TransferStatus, { label: string; short: string; tone: BadgeTone }> = {
  PENDING_COLLECTION: { label: 'Débit en cours', short: 'En cours', tone: 'warning' },
  COLLECTED: { label: 'Fonds reçus', short: 'En cours', tone: 'warning' },
  PAYOUT_PENDING: { label: 'Envoi en cours', short: 'En cours', tone: 'warning' },
  COMPLETED: { label: 'Terminé', short: 'Terminé', tone: 'success' },
  FAILED: { label: 'Échec', short: 'Échec', tone: 'danger' },
  REFUNDING: { label: 'Remboursement en cours', short: 'Remboursement', tone: 'warning' },
  REFUNDED: { label: 'Remboursé', short: 'Remboursé', tone: 'neutral' },
};

export type StepState = 'done' | 'active' | 'pending' | 'error' | 'warning';
export interface TimelineStep {
  key: string;
  title: string;
  description: string;
  state: StepState;
  at?: string;
}

/** Construit les étapes affichées (Débit → Reçu → Envoi → Terminé, ou variante échec/remboursement). */
export function buildTimeline(t: Pick<Transfer, 'status' | 'from' | 'to'> & { events?: Transfer['events'] }): TimelineStep[] {
  const at = (s: TransferStatus) => (t.events ?? []).find((e) => e.status === s)?.at;
  const from = NETWORK_META[t.from].label;
  const to = NETWORK_META[t.to].label;

  if (t.status === 'FAILED') {
    return [
      { key: 'debit', title: 'Débit', description: `Demande envoyée sur ${from}`, state: 'done', at: at('PENDING_COLLECTION') },
      { key: 'failed', title: 'Échec du débit', description: "Aucun montant n'a été prélevé.", state: 'error', at: at('FAILED') },
    ];
  }

  const refunding = t.status === 'REFUNDING' || t.status === 'REFUNDED';
  const order: TransferStatus[] = ['PENDING_COLLECTION', 'COLLECTED', 'PAYOUT_PENDING', 'COMPLETED'];
  const k = refunding ? 2 : order.indexOf(t.status);
  const stateOf = (i: number): StepState => (k > i || (i === 3 && k === 3) ? 'done' : k === i ? 'active' : 'pending');

  const steps: TimelineStep[] = [
    { key: 'debit', title: 'Débit en cours', description: `Validez le débit sur votre téléphone (${from})`, state: stateOf(0), at: at('PENDING_COLLECTION') },
    { key: 'collected', title: 'Reçu', description: 'Fonds reçus par ViraChap', state: stateOf(1), at: at('COLLECTED') },
    { key: 'payout', title: 'Envoi en cours', description: `Crédit du compte ${to} du bénéficiaire`, state: stateOf(2), at: at('PAYOUT_PENDING') },
  ];

  if (steps[0].state === 'done') steps[0].title = 'Débit validé';

  if (refunding) {
    steps[1].state = 'done';
    steps[2] = { ...steps[2], title: 'Envoi échoué', description: `${to} n'a pas pu créditer le bénéficiaire`, state: 'error' };
    steps.push({
      key: 'refund',
      title: t.status === 'REFUNDED' ? 'Remboursé' : 'Remboursement en cours',
      description: `Montant recrédité sur votre compte ${from}`,
      state: t.status === 'REFUNDED' ? 'warning' : 'active',
      at: at(t.status),
    });
    return steps;
  }

  if (steps[2].state === 'done') steps[2].title = 'Envoyé';
  steps.push({ key: 'done', title: 'Terminé', description: 'Le bénéficiaire a été crédité', state: stateOf(3), at: at('COMPLETED') });
  return steps;
}
