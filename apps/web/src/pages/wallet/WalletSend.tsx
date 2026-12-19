import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowRight, SealCheck, Zap } from '../../design-system/icons';
import { api, errorMessage, type PublicProfile, type WalletRecipient } from '../../api';
import { Page } from '../../app/Page';
import { Avatar, Button, Input, Skeleton, useToast } from '../../design-system';
import { formatAmount } from '../../lib/format';
import { useDebounced } from '../../lib/hooks';
import { feeLabel, usePricing } from '../../state/platform';
import { useWallet } from './useWallet';
import { WalletAmount } from './WalletAmount';
import s from '../send/send.module.css';
import w from './wallet.module.css';

type Found = { query: string; user: PublicProfile; phone: string };

/** Envoyer depuis le solde vers un autre compte ViraChap (numéro ou pseudo) : instantané, 1 %. */
export function WalletSend() {
  const pricing = usePricing();
  const navigate = useNavigate();
  const toast = useToast();
  const wallet = useWallet();
  const [params] = useSearchParams();
  const [query, setQuery] = useState(params.get('to') ?? '');
  const [chosen, setChosen] = useState<Found | null>(null);
  const q = useDebounced(query.trim(), 400);
  const [res, setRes] = useState<WalletRecipient | null>(null);
  const [looking, setLooking] = useState(false);
  const [lookErr, setLookErr] = useState<string | null>(null);

  useEffect(() => {
    setRes(null);
    setLookErr(null);
    // 8 chiffres (numéro) ou un pseudo d'au moins 3 caractères
    const digits = q.replace(/\D/g, '');
    const isPhone = /^[\d\s+]+$/.test(q);
    if (isPhone ? digits.length < 8 : q.replace(/^@/, '').length < 3) return;
    let alive = true;
    setLooking(true);
    api
      .walletLookup(q)
      .then((r) => alive && setRes(r))
      .catch((e) => alive && setLookErr(errorMessage(e)))
      .finally(() => alive && setLooking(false));
    return () => {
      alive = false;
    };
  }, [q]);

  if (chosen) {
    const name = chosen.user.displayName || `@${chosen.user.username}`;
    return (
      <WalletAmount
        op="internal"
        title="Envoyer"
        back="/portefeuille"
        balance={wallet.data?.balance ?? null}
        ready
        cta={(a) => (a ? `Envoyer ${formatAmount(a)}` : 'Envoyer')}
        header={
          <button type="button" className={s.recipient} onClick={() => setChosen(null)} aria-label="Modifier le bénéficiaire">
            <Avatar name={name} src={chosen.user.avatarUrl} size={48} />
            <span className={s.recipientText}>
              <span className={s.recipientName}>
                {name}
                <SealCheck aria-label="Compte ViraChap" className={s.seal} />
              </span>
              <span className={s.recipientNum}>@{chosen.user.username} · {chosen.phone}</span>
            </span>
            <span className={w.instant}>
              <Zap aria-hidden /> Instantané
            </span>
          </button>
        }
        recapHeroLabel={`${name} recevra`}
        recapRows={<div><dt>Bénéficiaire</dt><dd>{chosen.user.displayName ? `${chosen.user.displayName} · ` : ''}@{chosen.user.username}</dd></div>}
        recapNote={(p) => `${formatAmount(p.total)} seront débités de votre solde ViraChap. L’argent arrive immédiatement.`}
        needsPin
        pinSubtitle={(p) => `Envoi de ${formatAmount(p.amount)} à ${name}`}
        onConfirm={async (p, pin, key) => {
          if (!pin) return;
          await api.walletTransfer({ amount: p.amount, recipient: chosen.query, pin }, key);
          toast.show(`${formatAmount(p.amount)} envoyés à ${name}`, 'success');
          navigate('/portefeuille', { replace: true });
        }}
      />
    );
  }

  const found = res?.found ? res : null;
  return (
    <Page
      title="Envoyer"
      back="/portefeuille"
      footer={
        <Button
          size="lg"
          block
          disabled={!found || found.self}
          iconRight={<ArrowRight />}
          onClick={() => found && setChosen({ query: q, user: found.user, phone: found.phone })}
        >
          Continuer
        </Button>
      }
    >
      <div className={w.banner}>
        <Zap aria-hidden />
        <p>
          <b>Vers un compte ViraChap</b>
          <span>Instantané • {feeLabel(pricing.fees.internal, { withMin: true })} de frais, payé depuis votre solde.</span>
        </p>
      </div>

      <div className={s.field}>
        <Input
          label="Numéro ou pseudo du bénéficiaire"
          placeholder="90 12 34 56 ou @pseudo"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          hint="Le bénéficiaire doit avoir un compte ViraChap."
        />
        {looking ? (
          <Skeleton height={68} radius={18} />
        ) : lookErr ? (
          <p className={s.quoteErr}>{lookErr}</p>
        ) : res && !res.found ? (
          <div className={s.warn} role="status">
            <p>
              Aucun compte ViraChap trouvé. Pour envoyer vers un numéro T-Money ou Flooz, utilisez le{' '}
              <button type="button" className={w.inlineLink} onClick={() => navigate('/envoyer')}>
                Transfert Direct
              </button>
              .
            </p>
          </div>
        ) : found ? (
          <button
            type="button"
            className={s.recipient}
            disabled={found.self}
            onClick={() => !found.self && setChosen({ query: q, user: found.user, phone: found.phone })}
          >
            <Avatar name={found.user.displayName || found.user.username} src={found.user.avatarUrl} size={48} />
            <span className={s.recipientText}>
              <span className={s.recipientName}>
                {found.user.displayName || `@${found.user.username}`}
                <SealCheck aria-label="Compte ViraChap" className={s.seal} />
              </span>
              <span className={s.recipientNum}>{found.self ? 'C’est votre compte' : `@${found.user.username} · ${found.phone}`}</span>
            </span>
          </button>
        ) : null}
      </div>
    </Page>
  );
}
