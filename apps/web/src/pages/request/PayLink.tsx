import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, errorMessage, isTerminal, type PayAttempt, type PublicRequest } from '../../api';
import { AmountDisplay, Avatar, Button, Input, NetworkBadge, PhoneInput, Skeleton, Spinner, Wordmark } from '../../design-system';
import { CircleAlert, CircleCheck, ExternalLink, HandCoins, Lock, ShieldCheck } from '../../design-system/icons';
import { formatAmount } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { detectNetwork, NETWORK_META, normalizeMsisdn } from '../../lib/network';
import { useAuth } from '../../state/auth';
import s from './paylink.module.css';

type Saved = { id: string; token: string };
const storeKey = (code: string) => `vc.pay.${code}`;
const loadSaved = (code: string): Saved | null => {
  try {
    return JSON.parse(sessionStorage.getItem(storeKey(code)) ?? 'null') as Saved | null;
  } catch {
    return null;
  }
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className={s.page}>
      <header className={s.brand}>
        <Wordmark size="sm" />
      </header>
      <main className={s.main}>{children}</main>
      <footer className={s.footer}>
        <ShieldCheck aria-hidden /> Paiement sécurisé · T-Money et Flooz
      </footer>
    </div>
  );
}

/**
 * Lien « Payez-moi » : page publique, sans compte. Le payeur saisit son numéro,
 * l'opérateur lui fait confirmer le débit sur son téléphone, puis l'argent part chez le demandeur.
 */
export function PayLink() {
  const { code = '' } = useParams();
  const { me, status: authStatus } = useAuth();
  const [req, setReq] = useState<PublicRequest | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(() => loadSaved(code));
  const [attempt, setAttempt] = useState<PayAttempt | null>(null);
  const prefilled = useRef(false);

  useEffect(() => {
    api.getPublicRequest(code).then(setReq, (e) => setLoadError(errorMessage(e)));
  }, [code]);

  // Déjà connecté sur ViraChap : on propose son propre numéro.
  useEffect(() => {
    if (prefilled.current || authStatus !== 'authenticated' || !me?.wallets.length) return;
    prefilled.current = true;
    setPhone(me.wallets[0]!.msisdn.replace(/^\+228/, ''));
  }, [authStatus, me]);

  // Suivi de la tentative (survit à un rechargement et au retour de la page de l'opérateur).
  useEffect(() => {
    if (!saved) return;
    let alive = true;
    let timer: number | undefined;
    let prev: string | null = null;
    const tick = async () => {
      try {
        const a = await api.getPayAttempt(code, saved.id, saved.token);
        if (!alive) return;
        if (prev && prev !== a.status && a.status === 'COMPLETED') haptic('success');
        if (prev && prev !== a.status && a.status === 'FAILED') haptic('error');
        prev = a.status;
        setAttempt(a);
        if (!isTerminal(a.status)) timer = window.setTimeout(tick, 2000);
      } catch {
        if (alive) timer = window.setTimeout(tick, 4000);
      }
    };
    tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [code, saved]);

  const msisdn = normalizeMsisdn(phone);
  const network = detectNetwork(phone);

  const pay = async () => {
    if (!msisdn) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.payRequest(code, { msisdn, payerName: me ? null : name.trim() || null });
      const next = { id: r.attempt.id, token: r.token };
      sessionStorage.setItem(storeKey(code), JSON.stringify(next));
      setAttempt(r.attempt);
      setSaved(next);
      haptic('light');
    } catch (e) {
      setError(errorMessage(e));
      haptic('error');
    } finally {
      setBusy(false);
    }
  };

  const retry = () => {
    sessionStorage.removeItem(storeKey(code));
    setSaved(null);
    setAttempt(null);
    api.getPublicRequest(code).then(setReq, () => undefined);
  };

  if (loadError) {
    return (
      <Shell>
        <div className={s.state}>
          <span className={s.stateIconMuted}>
            <HandCoins aria-hidden />
          </span>
          <h1>Lien introuvable</h1>
          <p>{loadError} Vérifiez le lien reçu, ou demandez-en un nouveau.</p>
        </div>
      </Shell>
    );
  }

  if (!req) {
    return (
      <Shell>
        <div className={s.card}>
          <Skeleton circle height={72} />
          <Skeleton width={160} height={20} />
          <Skeleton width={220} height={48} />
        </div>
        <Skeleton width="100%" height={200} radius={26} />
      </Shell>
    );
  }

  const who = req.requester.displayName || (req.requester.username ? `@${req.requester.username}` : 'Un utilisateur ViraChap');
  const first = req.requester.displayName?.split(' ')[0] || who;

  // ---------- après le clic sur « Payer » ----------
  if (saved) {
    const a = attempt;
    if (a?.status === 'COMPLETED') {
      return (
        <Shell>
          <div className={s.state}>
            <span className={s.stateIconOk}>
              <CircleCheck aria-hidden />
            </span>
            <h1>Paiement envoyé</h1>
            <p>
              {first} a reçu <b>{formatAmount(a.amount)}</b>
              {req.note ? <> pour « {req.note} »</> : null}.
            </p>
            <p className={s.small}>Débit de {formatAmount(a.total)} sur votre {NETWORK_META[a.from].label}.</p>
          </div>
          {authStatus !== 'authenticated' && (
            <Link to="/bienvenue" className={s.promo}>
              <b>Envoyez entre T-Money et Flooz, sans passer par un agent.</b>
              <span>Découvrir ViraChap →</span>
            </Link>
          )}
        </Shell>
      );
    }
    if (a && (a.status === 'FAILED' || a.status === 'REFUNDED' || a.status === 'REFUNDING')) {
      return (
        <Shell>
          <div className={s.state}>
            <span className={s.stateIconErr}>
              <CircleAlert aria-hidden />
            </span>
            <h1>Paiement non abouti</h1>
            <p>
              {a.status === 'FAILED'
                ? 'Le débit n’a pas été confirmé. Aucun montant n’a été prélevé.'
                : 'L’argent n’a pas pu être remis : il est remboursé automatiquement sur votre compte.'}
            </p>
          </div>
          {a.status === 'FAILED' && (
            <Button size="lg" block onClick={retry}>
              Réessayer
            </Button>
          )}
        </Shell>
      );
    }
    return (
      <Shell>
        <div className={s.state}>
          <span className={s.waiting}>
            <Spinner size={56} />
          </span>
          <h1>Confirmez sur votre téléphone</h1>
          {a?.status === 'PENDING_COLLECTION' || !a ? (
            <p>
              {a ? NETWORK_META[a.from].label : 'Votre opérateur'} vous demande de valider le débit de <b>{a ? formatAmount(a.total) : '…'}</b>. Entrez votre code secret dans la fenêtre qui s’affiche.
            </p>
          ) : (
            <p>Débit confirmé. L’argent est en route vers {first}…</p>
          )}
        </div>
        {a?.paymentUrl && (
          <Button size="lg" block icon={<ExternalLink />} onClick={() => window.open(a.paymentUrl!, '_blank', 'noopener')}>
            Confirmer le paiement
          </Button>
        )}
        <p className={s.trust}>
          <Lock aria-hidden /> Ne communiquez jamais votre code secret, ni à ViraChap, ni à {first}.
        </p>
      </Shell>
    );
  }

  // ---------- demande non payable ----------
  if (req.status === 'PAID' || req.status === 'CANCELLED' || req.status === 'EXPIRED') {
    const text = { PAID: ['Déjà payée', 'Cette demande a déjà été réglée. Rien à faire.'], CANCELLED: ['Demande annulée', `${first} a annulé cette demande.`], EXPIRED: ['Lien expiré', `Demandez un nouveau lien à ${first}.`] }[req.status];
    return (
      <Shell>
        <div className={s.state}>
          <span className={req.status === 'PAID' ? s.stateIconOk : s.stateIconMuted}>{req.status === 'PAID' ? <CircleCheck aria-hidden /> : <HandCoins aria-hidden />}</span>
          <h1>{text[0]}</h1>
          <p>{text[1]}</p>
        </div>
      </Shell>
    );
  }

  // ---------- formulaire de paiement ----------
  return (
    <Shell>
      <section className={s.card}>
        <Avatar name={who} src={req.requester.avatarUrl} size={72} ring />
        <p className={s.who}>
          <b>{who}</b>
          <span>
            {req.requester.username && req.requester.displayName ? `@${req.requester.username} · ` : ''}
            {req.requester.phone}
          </span>
        </p>
        <p className={s.asks}>vous demande</p>
        <AmountDisplay amount={req.amount} size="xl" />
        {req.note && <p className={s.note}>« {req.note} »</p>}
        {req.status === 'PENDING' && <p className={s.busyNote}>Un paiement est en cours de confirmation sur ce lien.</p>}
      </section>

      <section className={s.form}>
        <PhoneInput
          label="Payer avec mon numéro"
          value={phone}
          onChange={(v) => {
            setPhone(v);
            setError(null);
          }}
          error={phone.length >= 8 && !network ? 'Ce numéro n’est ni T-Money ni Flooz' : undefined}
        />
        {authStatus !== 'authenticated' && (
          <Input label="Votre nom (facultatif)" placeholder={`Pour que ${first} sache qui a payé`} value={name} onChange={(e) => setName(e.target.value.slice(0, 40))} maxLength={40} autoComplete="name" />
        )}
        <dl className={s.sum}>
          <div>
            <dt>Montant</dt>
            <dd>{formatAmount(req.amount)}</dd>
          </div>
          <div>
            <dt>Frais</dt>
            <dd>{formatAmount(req.fee)}</dd>
          </div>
          <div className={s.sumTotal}>
            <dt>Total débité{network ? <> · <NetworkBadge network={network} size="sm" variant="soft" /></> : null}</dt>
            <dd>{formatAmount(req.total)}</dd>
          </div>
        </dl>
        {error && <p className={s.error}>{error}</p>}
        <Button size="lg" block loading={busy} disabled={!msisdn || !network} onClick={pay}>
          Payer {formatAmount(req.total)}
        </Button>
        <p className={s.trust}>
          <Lock aria-hidden /> Vous validez avec votre code secret {network ? NETWORK_META[network].label : 'T-Money ou Flooz'}, sur votre téléphone. Personne d’autre ne le voit.
        </p>
      </section>
    </Shell>
  );
}
