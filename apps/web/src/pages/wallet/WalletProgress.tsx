import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ExternalLink, RotateCcw, ShieldAlert, X } from '../../design-system/icons';
import { api, errorMessage, isTerminal, type Transfer, type TransferStatus } from '../../api';
import { Page } from '../../app/Page';
import { AmountDisplay, BrandMark, Button, EmptyState, Skeleton, StatusTimeline } from '../../design-system';
import { cx } from '../../lib/cx';
import { formatAmount, formatPhone } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { NETWORK_META } from '../../lib/network';
import type { TimelineStep } from '../../lib/status';
import s from '../send/send.module.css';

/** Étapes d'une recharge ou d'un retrait du solde ViraChap. */
export function walletTimeline(t: Transfer): TimelineStep[] {
  const at = (st: TransferStatus) => (t.events ?? []).find((e) => e.status === st)?.at;
  const net = NETWORK_META[t.to].label;
  if (t.type === 'RECHARGE') {
    if (t.status === 'FAILED') {
      return [
        { key: 'pay', title: 'Paiement', description: `Demande envoyée sur ${net}`, state: 'done', at: at('PENDING_COLLECTION') },
        { key: 'failed', title: 'Paiement non abouti', description: 'Aucun montant n’a été prélevé.', state: 'error', at: at('FAILED') },
      ];
    }
    const done = t.status === 'COMPLETED';
    return [
      { key: 'pay', title: done ? 'Paiement validé' : 'Paiement en attente', description: `Validez ${formatAmount(t.total)} sur ${net}`, state: done || t.status === 'COLLECTED' ? 'done' : 'active', at: at('PENDING_COLLECTION') },
      { key: 'credit', title: 'Solde crédité', description: `${formatAmount(t.amount)} ajoutés à votre solde ViraChap`, state: done ? 'done' : 'pending', at: at('COMPLETED') },
    ];
  }
  const refund = t.status === 'REFUNDING' || t.status === 'REFUNDED';
  const steps: TimelineStep[] = [
    { key: 'debit', title: 'Débité du solde', description: `${formatAmount(t.total)} réservés sur votre solde ViraChap`, state: 'done', at: at('COLLECTED') },
    {
      key: 'payout',
      title: refund ? 'Versement échoué' : t.status === 'COMPLETED' ? 'Versé' : 'Versement en cours',
      description: `Crédit de ${formatPhone(t.recipientMsisdn)} sur ${net}`,
      state: refund ? 'error' : t.status === 'COMPLETED' ? 'done' : 'active',
      at: at('PAYOUT_PENDING'),
    },
  ];
  if (refund) {
    steps.push({ key: 'refund', title: t.status === 'REFUNDED' ? 'Rendu sur votre solde' : 'Remboursement en cours', description: `${formatAmount(t.total)} recrédités, frais compris`, state: t.status === 'REFUNDED' ? 'warning' : 'active', at: at(t.status) });
  } else {
    steps.push({ key: 'done', title: 'Terminé', description: `${formatAmount(t.receive)} reçus sur ${net}`, state: t.status === 'COMPLETED' ? 'done' : 'pending', at: at('COMPLETED') });
  }
  return steps;
}

/** Suivi d'une recharge ou d'un retrait (transfert MoneyFusion associé). */
export function WalletProgress() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [t, setT] = useState<Transfer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const prev = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const next = await api.getTransfer(id);
        if (!alive) return;
        setT(next);
        if (prev.current && prev.current !== next.status) haptic(next.status === 'COMPLETED' ? 'success' : next.status === 'FAILED' || next.status === 'REFUNDING' ? 'error' : 'light');
        prev.current = next.status;
        if (!isTerminal(next.status)) timer = window.setTimeout(tick, 1500);
      } catch (e) {
        if (alive) setError(errorMessage(e));
      }
    };
    tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [id]);

  if (error) {
    return (
      <Page back="/portefeuille">
        <EmptyState icon={<X />} title="Opération introuvable" description={error} action={<Button onClick={() => navigate('/portefeuille')}>Mon portefeuille</Button>} />
      </Page>
    );
  }
  if (!t) {
    return (
      <Page back="/portefeuille">
        <div className={s.progress}>
          <Skeleton circle height={132} />
          <Skeleton width={200} height={28} />
          <Skeleton width="100%" height={200} radius={24} />
        </div>
      </Page>
    );
  }

  const recharge = t.type === 'RECHARGE';
  const done = t.status === 'COMPLETED';
  const failed = t.status === 'FAILED';
  const refund = t.status === 'REFUNDING' || t.status === 'REFUNDED';
  const terminal = isTerminal(t.status);
  const net = NETWORK_META[t.to].label;
  const title = recharge
    ? done ? 'Solde rechargé !' : failed ? 'Recharge non aboutie' : 'Validez le paiement'
    : done ? 'Retrait effectué !' : t.status === 'REFUNDED' ? 'Retrait annulé' : refund ? 'Remboursement en cours' : 'Retrait en cours…';
  const sub = recharge
    ? done ? `${formatAmount(t.amount)} ont été ajoutés à votre solde ViraChap.` : failed ? (t.failureReason ?? 'Le paiement n’a pas abouti. Aucun montant n’a été prélevé.') : `Confirmez le paiement de ${formatAmount(t.total)} sur votre téléphone ${net}.`
    : done ? `${formatAmount(t.receive)} ont été versés sur ${net} ${formatPhone(t.recipientMsisdn)}.` : refund ? `Le versement vers ${net} a échoué : ${formatAmount(t.total)} sont rendus sur votre solde.` : `Nous versons ${formatAmount(t.receive)} sur ${net}.`;

  return (
    <Page
      back={terminal ? '/portefeuille' : undefined}
      footer={
        terminal ? (
          <Button size="lg" block onClick={() => navigate('/portefeuille', { replace: true })}>
            Terminé
          </Button>
        ) : (
          <Button variant="ghost" block onClick={() => navigate('/portefeuille')}>
            Continuer en arrière-plan
          </Button>
        )
      }
    >
      <div className={cx(s.progress, done && s.success, failed && s.failure, refund && s.refund)} aria-live="polite">
        <div className={s.orb}>
          {!terminal && t.status !== 'REFUNDING' && <span className={s.orbRing} aria-hidden />}
          <span className={s.orbCore}>
            {done ? (
              <svg viewBox="0 0 24 24" aria-hidden>
                <path className={s.check} d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            ) : failed ? (
              <X aria-hidden />
            ) : refund ? (
              <RotateCcw aria-hidden />
            ) : (
              <BrandMark size={56} />
            )}
          </span>
        </div>
        <h1 className={s.progressTitle}>{title}</h1>
        <AmountDisplay amount={t.amount} size="md" />
        <p className={s.progressSub}>{sub}</p>
        {recharge && t.status === 'PENDING_COLLECTION' && t.paymentUrl && (
          <div className={s.confirmCard}>
            <p>
              <b>Confirmer le paiement</b>
              <span>Ouvrez la page sécurisée de l’opérateur pour valider {formatAmount(t.total)}. Votre solde est crédité dès la confirmation.</span>
            </p>
            <Button variant="accent" block icon={<ExternalLink />} onClick={() => window.open(t.paymentUrl!, '_blank', 'noopener')}>
              Confirmer le paiement
            </Button>
          </div>
        )}
        {t.needsReview && (
          <p className={s.review}>
            <ShieldAlert aria-hidden /> En vérification : notre équipe confirme l’opération auprès de l’opérateur. Votre argent est en sécurité.
          </p>
        )}
        <div className={s.timelineCard}>
          <StatusTimeline steps={walletTimeline(t)} />
        </div>
      </div>
    </Page>
  );
}
