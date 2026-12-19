import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Lock } from '../../design-system/icons';
import { api, ApiError, errorMessage, type WalletOp, type WalletPreview } from '../../api';
import { Page } from '../../app/Page';
import { AmountDisplay, Button, NumericKeypad, PinPad, Sheet, Skeleton } from '../../design-system';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { useDebounced } from '../../lib/hooks';
import { uuid } from '../../lib/id';
import { applyAmountKey } from '../../lib/keypad';
import { ServiceNotice, useClosedReason } from '../../app/PlatformNotices';
import { feeLabel, usePricing } from '../../state/platform';
import s from '../send/send.module.css';
import w from './wallet.module.css';

const CHIPS = [1000, 2000, 5000, 10000];

export interface WalletAmountProps {
  op: WalletOp;
  title: string;
  back: string;
  /** Bloc au-dessus du montant (bénéficiaire, numéro débité…) */
  header?: ReactNode;
  /** Bloc sous le clavier (choix du numéro…) */
  below?: ReactNode;
  /** Solde disponible : l'opération débite le solde (envoi, retrait) */
  balance?: number | null;
  /** Condition supplémentaire pour continuer (bénéficiaire choisi…) */
  ready: boolean;
  cta: (amount: number) => string;
  /** Lignes propres à l'opération dans le récapitulatif (avant Montant) */
  recapRows?: ReactNode;
  recapHeroLabel: string;
  recapNote?: (p: WalletPreview) => ReactNode;
  /** Envoi et retrait : PIN demandé. Recharge : non (validation chez l'opérateur). */
  needsPin: boolean;
  pinSubtitle?: (p: WalletPreview) => string;
  onConfirm: (p: WalletPreview, pin: string | null, idempotencyKey: string) => Promise<void>;
}

/** Saisie du montant + frais en direct + récapitulatif transparent (+ PIN) pour les opérations du solde. */
export function WalletAmount(props: WalletAmountProps) {
  const { op, balance } = props;
  // Tarifs et plafonds en vigueur (réglés dans /admin → Tarifs & Plafonds).
  const pricing = usePricing();
  const min = op === 'recharge' ? pricing.limits.rechargeMin : op === 'internal' ? pricing.limits.internalMin : pricing.limits.withdrawalMin;
  const WALLET_MAX = pricing.limits.maxPerTransaction;
  const closed = useClosedReason(op);
  const [raw, setRaw] = useState('');
  const amount = parseInt(raw || '0', 10);
  const debounced = useDebounced(amount, 300);
  const [preview, setPreview] = useState<WalletPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [rejected, setRejected] = useState(0);
  const [sheet, setSheet] = useState<null | 'recap' | 'pin'>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(uuid());

  useEffect(() => {
    if (debounced < min || debounced > WALLET_MAX) {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    let alive = true;
    setLoading(true);
    api
      .walletPreview(op, debounced)
      .then((p) => alive && (setPreview(p), setPreviewError(null)))
      .catch((e) => alive && (setPreview(null), setPreviewError(errorMessage(e))))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [debounced, op, min, WALLET_MAX]);

  const fresh = preview && preview.amount === amount ? preview : null;
  const tooLow = amount > 0 && amount < min;
  const tooHigh = amount > WALLET_MAX;
  const short = fresh && balance != null && fresh.total > balance;
  const canContinue = !!fresh && !tooLow && !tooHigh && !short && !closed && props.ready;

  const onKey = (k: Parameters<typeof applyAmountKey>[1]) => {
    const r = applyAmountKey(raw, k, { maxDigits: 6 });
    if (!r.accepted && k !== 'back' && k !== 'clear') {
      haptic('warning');
      setRejected((n) => n + 1);
    }
    setRaw(r.value);
  };

  const submit = async (pin: string | null): Promise<boolean | void> => {
    if (!fresh) return false;
    setBusy(true);
    setError(null);
    try {
      await props.onConfirm(fresh, pin, key.current);
      haptic('success');
    } catch (e) {
      // Refus définitif : nouvelle clé. Coupure réseau : même clé, le rejeu est sans danger.
      if (e instanceof ApiError && e.status > 0) key.current = uuid();
      setError(errorMessage(e));
      if (e instanceof ApiError && e.code !== 'INVALID_PIN' && e.code !== 'PIN_LOCKED') setSheet('recap');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title={props.title} back={props.back} className={s.amountPage}>
      {props.header}

      <ServiceNotice service={op} />

      <div className={s.amountZone}>
        <div key={rejected} className={cx(s.amountWrap, rejected > 0 && s.reject)}>
          <AmountDisplay amount={amount} size="xl" cursor placeholder />
        </div>
        <div className={s.quote} aria-live="polite">
          {tooLow ? (
            <span className={s.quoteErr}>Minimum {formatAmount(min)}</span>
          ) : tooHigh ? (
            <span className={s.quoteErr}>Plafond : {formatAmount(WALLET_MAX)}</span>
          ) : previewError ? (
            <span className={s.quoteErr}>{previewError}</span>
          ) : amount === 0 ? (
            <span>Frais ViraChap : {feeLabel(pricing.fees[op])}</span>
          ) : loading || !fresh ? (
            <Skeleton width={220} height={14} />
          ) : short ? (
            <span className={s.quoteErr}>Solde insuffisant : il faut {formatAmount(fresh.total)} (frais compris)</span>
          ) : (
            <span>
              Frais <b>{formatAmount(fresh.fee)}</b> · Total <b>{formatAmount(fresh.total)}</b>
            </span>
          )}
        </div>
        {balance != null && <p className={w.available}>Solde disponible : <b>{formatAmount(balance)}</b></p>}
        <div className={s.chips}>
          {CHIPS.map((c) => (
            <button key={c} type="button" className={cx(s.chip, amount === c && s.chipOn)} onClick={() => { haptic('light'); setRaw(String(c)); }}>
              {formatNumber(c)}
            </button>
          ))}
        </div>
      </div>

      {props.below}

      <NumericKeypad onKey={onKey} className={s.keypad} captureKeyboard={!sheet} />

      <div className={s.cta}>
        <Button
          size="lg"
          block
          disabled={!canContinue}
          iconRight={<ArrowRight />}
          onClick={() => {
            setError(null);
            setSheet('recap');
          }}
        >
          {props.cta(amount)}
        </Button>
      </div>

      <Sheet open={!!sheet} onClose={() => !busy && setSheet(null)} locked={busy} title={sheet === 'pin' ? undefined : 'Récapitulatif'}>
        {sheet === 'recap' && fresh && (
          <>
            <div className={s.recapHero}>
              <span className={s.recapLabel}>{props.recapHeroLabel}</span>
              <AmountDisplay amount={fresh.receive} size="lg" />
            </div>
            <dl className={s.recap}>
              {props.recapRows}
              <div><dt>Montant</dt><dd>{formatAmount(fresh.amount)}</dd></div>
              <div><dt>Frais ViraChap</dt><dd>{formatAmount(fresh.fee)}</dd></div>
              <div className={s.recapTotal}><dt>Total</dt><dd>{formatAmount(fresh.total)}</dd></div>
              <div><dt>Montant reçu</dt><dd className={w.received}>{formatAmount(fresh.receive)}</dd></div>
            </dl>
            {props.recapNote && <p className={s.recapNote}>{props.recapNote(fresh)}</p>}
            {error && <p className={s.quoteErr}>{error}</p>}
            {props.needsPin ? (
              <Button size="lg" block icon={<Lock />} onClick={() => { setError(null); setSheet('pin'); }}>
                Confirmer avec mon PIN
              </Button>
            ) : (
              <Button size="lg" block loading={busy} onClick={() => void submit(null)}>
                Confirmer
              </Button>
            )}
          </>
        )}
        {sheet === 'pin' && fresh && (
          <PinPad title="Entrez votre PIN" subtitle={props.pinSubtitle?.(fresh)} onComplete={submit} error={error} busy={busy} />
        )}
      </Sheet>
    </Page>
  );
}
