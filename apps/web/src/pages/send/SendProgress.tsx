import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ExternalLink, RotateCcw, Share2, ShieldAlert, Star, StarFill, X } from '../../design-system/icons';
import { api, errorMessage, isTerminal, type Transfer } from '../../api';
import { Page } from '../../app/Page';
import { AmountDisplay, Button, EmptyState, NetworkBadge, Skeleton, StatusTimeline, useToast } from '../../design-system';
import { counterpartyLabel, shortRef } from '../../lib/transfer';
import { useMyNumbers } from '../../state/auth';
import { cx } from '../../lib/cx';
import { formatAmount } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { NETWORK_META } from '../../lib/network';
import { buildTimeline } from '../../lib/status';
import { useSendFlow } from '../../state/sendFlow';
import { useAsync } from '../../lib/hooks';
import { AddFavoriteSheet } from '../favorites/Favorites';
import { PushPromptSheet } from '../profile/Notifications';
import { currentPushState, shouldOfferPush } from '../../lib/push';
import s from './send.module.css';

const BURST_COLORS = ['#D4FF3A', '#FFC21A', '#1E5BFF', '#0E0F0C', '#D4FF3A', '#FFC21A'];

function Burst() {
  return (
    <span className={s.burst} aria-hidden>
      {Array.from({ length: 18 }, (_, i) => {
        const angle = (i / 18) * Math.PI * 2;
        const dist = 90 + (i % 3) * 22;
        return (
          <i
            key={i}
            style={
              {
                background: BURST_COLORS[i % BURST_COLORS.length],
                '--dx': `${Math.cos(angle) * dist}px`,
                '--dy': `${Math.sin(angle) * dist}px`,
                '--r': `${(i % 2 ? 1 : -1) * (120 + i * 20)}deg`,
                animationDelay: `${120 + (i % 4) * 30}ms`,
              } as CSSProperties
            }
          />
        );
      })}
    </span>
  );
}

export function SendProgress() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { draft, reset } = useSendFlow();
  const favorites = useAsync(() => api.listFavorites(), []);
  const [addingFav, setAddingFav] = useState(false);
  const [t, setT] = useState<Transfer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const prev = useRef<string | null>(null);
  const mine = useMyNumbers();
  const [offerPush, setOfferPush] = useState(false);

  // Bon moment pour proposer les notifications : l'utilisateur attend que l'argent arrive.
  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      currentPushState().then((st) => alive && shouldOfferPush(st) && setOfferPush(true), () => undefined);
    }, 1500);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const next = await api.getTransfer(id);
        if (!alive) return;
        setT(next);
        if (prev.current && prev.current !== next.status) {
          haptic(next.status === 'COMPLETED' ? 'success' : next.status === 'FAILED' || next.status === 'REFUNDING' ? 'error' : 'light');
        }
        prev.current = next.status;
        if (!isTerminal(next.status)) timer = window.setTimeout(tick, 1000);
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
      <Page back="/">
        <EmptyState icon={<X />} title="Transfert introuvable" description={error} action={<Button onClick={() => navigate('/')}>Retour à l’accueil</Button>} />
      </Page>
    );
  }

  if (!t) {
    return (
      <Page back="/">
        <div className={s.progress}>
          <Skeleton circle height={132} />
          <Skeleton width={200} height={28} />
          <Skeleton width="100%" height={240} radius={24} />
        </div>
      </Page>
    );
  }

  const done = t.status === 'COMPLETED';
  const favKey = t.recipientUser ? `@${t.recipientUser.username}` : t.recipientMsisdn;
  const isFav = (favorites.data ?? []).some((f) => (f.user ? `@${f.user.username}` : f.msisdn) === favKey);
  const canFav = done && t.type === 'P2P' && !mine.has(t.recipientMsisdn) && favorites.data !== undefined;
  const failed = t.status === 'FAILED';
  const refund = t.status === 'REFUNDING' || t.status === 'REFUNDED';
  const terminal = isTerminal(t.status);
  const who = counterpartyLabel(t, mine);
  const merchant = t.type === 'MERCHANT';
  const from = NETWORK_META[t.from].label;
  const to = NETWORK_META[t.to].label;

  const title = done && merchant ? 'Paiement réussi !' : done
    ? 'Transfert réussi !'
    : failed
      ? 'Échec du transfert'
      : t.status === 'REFUNDED'
        ? 'Vous avez été remboursé'
        : t.status === 'REFUNDING'
          ? 'Remboursement en cours'
          : t.status === 'PENDING_COLLECTION'
            ? 'Validez le débit'
            : 'Envoi en cours…';

  const sub = done
    ? merchant ? `${who} a bien reçu votre paiement.` : `${who} a reçu ${formatAmount(t.receive)} sur ${to}.`
    : failed
      ? t.failureReason ?? "Le débit n'a pas abouti. Aucun montant n'a été prélevé."
      : refund
        ? t.failureReason ?? `L'envoi vers ${to} a échoué.`
        : t.status === 'PENDING_COLLECTION'
          ? `Confirmez le paiement de ${formatAmount(t.total)} sur votre téléphone ${from}.`
          : `Nous créditons ${who} sur ${to}.`;

  const share = async () => {
    const text = `ViraChap — ${formatAmount(t.amount)} envoyés à ${who} (${from} → ${to}). Réf. ${shortRef(t)}`;
    if (navigator.share) await navigator.share({ title: 'Reçu ViraChap', text }).catch(() => {});
    else {
      await navigator.clipboard?.writeText(text).catch(() => {});
      toast.show('Reçu copié', 'success');
    }
  };

  return (
    <Page
      back={terminal ? '/' : undefined}
      footer={
        terminal ? (
          <div className={s.actionsRow}>
            <Button variant="secondary" size="lg" icon={<Share2 />} onClick={share}>
              Reçu
            </Button>
            <Button size="lg" onClick={() => { reset(); navigate('/', { replace: true }); }}>
              Terminé
            </Button>
          </div>
        ) : (
          <Button variant="ghost" block onClick={() => navigate('/')}>
            Continuer en arrière-plan
          </Button>
        )
      }
    >
      <div className={cx(s.progress, done && s.success, failed && s.failure, refund && s.refund)} aria-live="polite">
        <div className={s.orb}>
          {!terminal && t.status !== 'REFUNDING' && <span className={s.orbRing} aria-hidden />}
          {done && <Burst />}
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
              <span className={s.orbFlow} aria-hidden>
                <NetworkBadge network={t.from} size="sm" />
                <i />
                <i />
                <i />
              </span>
            )}
          </span>
        </div>
        <h1 className={s.progressTitle}>{title}</h1>
        <AmountDisplay amount={t.amount} size="md" className={failed || refund ? 'tabular' : undefined} />
        <p className={s.progressSub}>{sub}</p>
        {canFav && (
          <button type="button" className={cx(s.favBtn, isFav && s.favBtnOn)} disabled={isFav} onClick={() => setAddingFav(true)}>
            {isFav ? <StarFill aria-hidden /> : <Star aria-hidden />}
            {isFav ? 'Dans vos favoris' : 'Ajouter aux favoris'}
          </button>
        )}
        {t.status === 'PENDING_COLLECTION' && t.paymentUrl && (
          <div className={s.confirmCard}>
            <p>
              <b>Confirmer le paiement</b>
              <span>Ouvrez la page sécurisée de l’opérateur pour valider le débit de {formatAmount(t.total)}. Nous suivons le statut automatiquement.</span>
            </p>
            <Button variant="accent" block icon={<ExternalLink />} onClick={() => window.open(t.paymentUrl!, '_blank', 'noopener')}>
              Confirmer le paiement
            </Button>
          </div>
        )}
        {t.needsReview && (
          <p className={s.review}>
            <ShieldAlert aria-hidden /> En vérification manuelle : notre équipe confirme l’opération auprès de l’opérateur. Rien à faire de votre côté.
          </p>
        )}
        <div className={s.timelineCard}>
          <StatusTimeline steps={buildTimeline(t)} />
        </div>
        <p className={s.recapNote}>Référence {shortRef(t)}</p>
      </div>
      {canFav && !isFav && (
        <AddFavoriteSheet
          open={addingFav}
          onClose={() => setAddingFav(false)}
          onAdded={() => favorites.reload()}
          initial={t.recipientUser ? { username: t.recipientUser.username } : { msisdn: t.recipientMsisdn, name: draft.recipientName ?? undefined }}
        />
      )}
      <PushPromptSheet open={offerPush} onClose={() => setOfferPush(false)} />
    </Page>
  );
}
