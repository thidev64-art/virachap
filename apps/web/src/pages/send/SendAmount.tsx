import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { ArrowRight, ChevronRight, Lock, SealCheck } from '../../design-system/icons';
import { api, ApiError, errorMessage, type Quote } from '../../api';
import { Page } from '../../app/Page';
import { AmountDisplay, Avatar, Button, NetworkBadge, NetworkLogo, NumericKeypad, PinPad, Sheet, Skeleton } from '../../design-system';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber, formatPhone, maskPhone } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { useDebounced } from '../../lib/hooks';
import { uuid } from '../../lib/id';
import { applyAmountKey } from '../../lib/keypad';
import { NETWORK_META, normalizeMsisdn, otherNetwork } from '../../lib/network';
import { ServiceNotice, useClosedReason } from '../../app/PlatformNotices';
import { usePricing } from '../../state/platform';
import { useSendFlow } from '../../state/sendFlow';
import { SourcePicker } from './SourcePicker';
import { useSource } from './useSource';
import { ScamCheckSheet, TrustCard } from './Trust';
import { markScamCheckDone, needsScamCheck, scamCheckDone, useRecipientCheck } from '../../lib/trust';
import s from './send.module.css';

const CHIPS = [1000, 5000, 10000, 25000];

export function SendAmount() {
  const navigate = useNavigate();

  const { draft, update } = useSendFlow();
  const from = draft.from;
  const to = otherNetwork(from);
  const { source, options } = useSource(from);
  const recipient = normalizeMsisdn(draft.recipient);
  const username = draft.recipientUsername || null;
  /** Destinataire du devis : pseudo (le serveur choisit son numéro) ou numéro saisi. */
  const target = username ? { recipientUsername: username } : recipient ? { recipientMsisdn: recipient } : null;
  const targetKey = username ? `@${username}` : recipient;
  // Plafonds en vigueur (réglés dans /admin → Tarifs & Plafonds).
  const { limits } = usePricing();
  const MIN = limits.minAmount;
  const max = limits.maxPerTransaction;
  // Opérateur ou transfert coupé depuis /admin : message affiché avant de lancer l'envoi.
  const closed = useClosedReason('bridge', [from, to]);
  const [requote, setRequote] = useState(0);
  const trust = useRecipientCheck(username ? null : recipient);
  const [scamCheck, setScamCheck] = useState(false);

  const amount = parseInt(draft.amount || '0', 10);
  const debounced = useDebounced(amount, 350);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [rejected, setRejected] = useState(0);
  const [picker, setPicker] = useState(false);
  const [sheet, setSheet] = useState<null | 'recap' | 'pin'>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const idemKey = useRef<string>(uuid());

  useEffect(() => {
    if (!target || debounced < MIN || debounced > max) {
      setQuote(null);
      setQuoteError(null);
      return;
    }
    let alive = true;
    setQuoting(true);
    api
      .quote({ amount: debounced, from, to, ...target })
      .then((q) => alive && (setQuote(q), setQuoteError(null)))
      .catch((e) => alive && (setQuote(null), setQuoteError(errorMessage(e))))
      .finally(() => alive && setQuoting(false));
    return () => {
      alive = false;
    };
  }, [debounced, from, to, targetKey, max, requote]);

  if (!target) return <Navigate to="/envoyer" replace />;

  const fresh = quote && quote.amount === amount && new Date(quote.expiresAt).getTime() > Date.now() + 10_000;
  const tooLow = amount > 0 && amount < MIN;
  const tooHigh = amount > max;
  const canContinue = !!fresh && !!source && !tooLow && !tooHigh && !closed;
  const name = draft.recipientName || trust.check?.user?.displayName || null;

  const onKey = (k: Parameters<typeof applyAmountKey>[1]) => {
    const r = applyAmountKey(draft.amount, k, { maxDigits: 7 });
    if (!r.accepted && k !== 'back' && k !== 'clear') {
      haptic('warning');
      setRejected((n) => n + 1);
    }
    update({ amount: r.value });
  };

  const openRecap = () => {
    if (recipient && !username && needsScamCheck(trust.check) && !scamCheckDone(recipient)) {
      setScamCheck(true);
      return;
    }
    idemKey.current = uuid();
    setPinError(null);
    setSheet('recap');
  };

  const confirm = async (pin: string): Promise<boolean | void> => {
    if (!quote || !source) return false;
    setBusy(true);
    setPinError(null);
    try {
      let q = quote;
      if (new Date(q.expiresAt).getTime() < Date.now() + 5_000) {
        q = await api.quote({ amount, from, to, ...target });
        setQuote(q);
      }
      const t = await api.createTransfer({ quoteId: q.quoteId, sourceMsisdn: source.msisdn, pin }, idemKey.current);
      haptic('success');
      setSheet(null);
      update({ amount: '' });
      navigate(`/envoyer/suivi/${t.id}`, { replace: true });
    } catch (e) {
      // Erreur définitive (4xx) : nouvelle clé pour la prochaine tentative. Erreur réseau : même clé (rejeu sûr).
      if (e instanceof ApiError && e.status > 0) idemKey.current = uuid();
      if (e instanceof ApiError && (e.code === 'QUOTE_EXPIRED' || e.code === 'QUOTE_ALREADY_USED')) {
        setSheet('recap');
        setQuote(null);
        setRequote((n) => n + 1);
      }
      setPinError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Montant" back="/envoyer" className={s.amountPage}>
      <button type="button" className={s.recipient} onClick={() => navigate('/envoyer')} aria-label="Modifier le bénéficiaire">
        <Avatar name={name || draft.recipient} src={draft.recipientAvatar || trust.check?.user?.avatarUrl} size={48} network={to} />
        <span className={s.recipientText}>
          <span className={s.recipientName}>
            {name || 'Bénéficiaire'}
            {!username && trust.check?.user && <SealCheck aria-label="Utilisateur ViraChap vérifié" className={s.seal} />}
          </span>
          <span className={s.recipientNum}>{username ? `@${username}` : formatPhone(recipient!)}</span>
        </span>
        <NetworkBadge network={to} size="sm" />
      </button>
      {!username && (trust.loading || (trust.check && !trust.check.self && (trust.check.reports > 0 || (!trust.check.known && !trust.check.user)))) ? (
        <div className={s.trust}>
          <TrustCard check={trust.check} loading={trust.loading} compact />
        </div>
      ) : null}

      <ServiceNotice service="bridge" networks={[from, to]} />

      <div className={s.amountZone}>
        <div key={rejected} className={cx(s.amountWrap, rejected > 0 && s.reject)}>
          <AmountDisplay amount={amount} size="xl" cursor placeholder />
        </div>
        <div className={s.quote} aria-live="polite">
          {tooLow ? (
            <span className={s.quoteErr}>Minimum {formatAmount(MIN)}</span>
          ) : tooHigh ? (
            <span className={s.quoteErr}>Plafond : {formatAmount(max)}</span>
          ) : quoteError ? (
            <span className={s.quoteErr}>{quoteError}</span>
          ) : amount === 0 ? (
            <span>Frais affichés avant confirmation</span>
          ) : quoting || !fresh ? (
            <Skeleton width={220} height={14} />
          ) : (
            <span>
              Frais <b>{formatAmount(quote!.fee)}</b> · Il recevra <b className={s.receive}>{formatAmount(quote!.receive)}</b>
            </span>
          )}
        </div>
        <div className={s.chips}>
          {CHIPS.filter((c) => c <= max).map((c) => (
            <button key={c} type="button" className={cx(s.chip, amount === c && s.chipOn)} onClick={() => { haptic('light'); update({ amount: String(c) }); }}>
              {formatNumber(c)}
            </button>
          ))}
        </div>
      </div>

      <button type="button" className={s.source} onClick={() => setPicker(true)} disabled={!source && options.length === 0}>
        <NetworkLogo network={from} size={36} />
        <span className={s.sourceText}>
          <span className={s.sourceLabel}>Depuis {NETWORK_META[from].label}</span>
          <span className={s.sourceNum}>{source ? `${maskPhone(source.msisdn)} · ${source.label}` : 'Aucun numéro lié'}</span>
        </span>
        <span className={s.changeLink}>
          Changer <ChevronRight aria-hidden />
        </span>
      </button>

      <NumericKeypad onKey={onKey} className={s.keypad} captureKeyboard={!sheet} />

      <div className={s.cta}>
        <Button size="lg" block disabled={!canContinue} iconRight={<ArrowRight />} onClick={openRecap}>
          {amount ? `Envoyer ${formatAmount(amount)}` : 'Envoyer'}
        </Button>
      </div>

      <SourcePicker open={picker} onClose={() => setPicker(false)} network={from} options={options} value={source?.msisdn} onPick={(w) => update({ sourceMsisdn: w.msisdn })} />

      <ScamCheckSheet
        open={scamCheck}
        check={trust.check}
        onClose={() => setScamCheck(false)}
        onContinue={() => {
          markScamCheckDone(recipient!);
          setScamCheck(false);
          window.setTimeout(openRecap, 320);
        }}
      />

      <Sheet open={!!sheet} onClose={() => !busy && setSheet(null)} locked={busy} title={sheet === 'pin' ? undefined : 'Récapitulatif'}>
        {sheet === 'recap' && quote && source && (
          <>
            <div className={s.recapHero}>
              <span className={s.recapLabel}>Il recevra</span>
              <AmountDisplay amount={quote.receive} size="lg" />
              <span className={s.recapRoute}>
                <NetworkBadge network={from} size="sm" variant="soft" /> → <NetworkBadge network={to} size="sm" variant="soft" />
              </span>
            </div>
            <dl className={s.recap}>
              <div><dt>Bénéficiaire</dt><dd>{username ? (name && name !== `@${username}` ? `${name} · @${username}` : `@${username}`) : `${name ? `${name} · ` : ''}${formatPhone(recipient!)}`}</dd></div>
              <div><dt>Depuis</dt><dd className={s.ddLogo}><NetworkLogo network={from} size={18} /> {NETWORK_META[from].label} {maskPhone(source.msisdn)}</dd></div>
              <div><dt>Montant</dt><dd>{formatAmount(quote.amount)}</dd></div>
              <div><dt>Frais</dt><dd>{formatAmount(quote.fee)}</dd></div>
              <div className={s.recapTotal}><dt>Total débité</dt><dd>{formatAmount(quote.total)}</dd></div>
            </dl>
            <p className={s.recapNote}>
              Vous devrez valider le débit de {formatAmount(quote.total)} sur votre téléphone {NETWORK_META[from].label}.
            </p>
            {pinError && <p className={s.quoteErr}>{pinError}</p>}
            <Button size="lg" block icon={<Lock />} onClick={() => { setPinError(null); setSheet('pin'); }}>
              Confirmer avec mon PIN
            </Button>
          </>
        )}
        {sheet === 'recap' && !quote && <Skeleton height={240} radius={24} />}
        {sheet === 'pin' && (
          <PinPad
            title="Entrez votre PIN"
            subtitle={quote ? `Envoi de ${formatAmount(quote.amount)} vers ${NETWORK_META[to].label}` : undefined}
            onComplete={confirm}
            error={pinError}
            busy={busy}
          />
        )}
      </Sheet>
    </Page>
  );
}
