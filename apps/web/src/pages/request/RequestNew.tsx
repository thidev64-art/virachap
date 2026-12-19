import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, errorMessage } from '../../api';
import { Page } from '../../app/Page';
import { AmountDisplay, Button, EmptyState, ListGroup, ListItem, NetworkLogo, NumericKeypad, Sheet } from '../../design-system';
import { Check, ChevronRight, LinkIcon, Wallet as WalletIcon } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber, maskPhone } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { applyAmountKey } from '../../lib/keypad';
import { NETWORK_META } from '../../lib/network';
import { usePricing } from '../../state/platform';
import { useAuth } from '../../state/auth';
import send from '../send/send.module.css';
import s from './request.module.css';

const CHIPS = [1000, 2500, 5000, 10000];

/** Nouvelle demande « Payez-moi » : montant, motif, numéro qui reçoit. */
export function RequestNew() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const wallets = me?.wallets ?? [];
  const [raw, setRaw] = useState('');
  const [note, setNote] = useState('');
  const [walletId, setWalletId] = useState(wallets[0]?.id ?? '');
  const [typing, setTyping] = useState(false);
  const [picker, setPicker] = useState(false);
  const [rejected, setRejected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wallet = wallets.find((w) => w.id === walletId) ?? wallets[0];
  const amount = parseInt(raw || '0', 10);
  const { limits } = usePricing();
  const LIMITS = { min: limits.minAmount, perTransaction: limits.maxPerTransaction };
  const tooLow = amount > 0 && amount < LIMITS.min;
  const tooHigh = amount > LIMITS.perTransaction;

  if (!wallet) {
    return (
      <Page title="Demander" back="/">
        <EmptyState
          icon={<WalletIcon />}
          title="Aucun numéro lié"
          description="Liez un numéro T-Money ou Flooz pour recevoir l’argent demandé."
          action={<Button onClick={() => navigate('/profil')}>Lier un numéro</Button>}
        />
      </Page>
    );
  }

  const onKey = (k: Parameters<typeof applyAmountKey>[1]) => {
    const r = applyAmountKey(raw, k, { maxDigits: 7 });
    if (!r.accepted && k !== 'back' && k !== 'clear') {
      haptic('warning');
      setRejected((n) => n + 1);
    }
    setError(null);
    setRaw(r.value);
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.createRequest({ amount, note: note.trim() || null, walletId: wallet.id });
      haptic('success');
      navigate(`/demander/${r.id}`, { replace: true, state: { fresh: true } });
    } catch (e) {
      setError(errorMessage(e));
      haptic('error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Demander" back="/demander" className={send.amountPage}>
      <div className={send.amountZone}>
        <div key={rejected} className={cx(send.amountWrap, rejected > 0 && send.reject)}>
          <AmountDisplay amount={amount} size="xl" cursor={!typing} placeholder />
        </div>
        <div className={send.quote} aria-live="polite">
          {error ? (
            <span className={send.quoteErr}>{error}</span>
          ) : tooLow ? (
            <span className={send.quoteErr}>Minimum {formatAmount(LIMITS.min)}</span>
          ) : tooHigh ? (
            <span className={send.quoteErr}>Maximum {formatAmount(LIMITS.perTransaction)}</span>
          ) : (
            <span>Les frais sont payés par celui qui paie</span>
          )}
        </div>
        <input
          className={s.noteInput}
          value={note}
          onChange={(e) => {
            setNote(e.target.value.slice(0, 60));
            setError(null);
          }}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          placeholder="Motif : pagne, loyer, cotisation…"
          aria-label="Motif (facultatif)"
          maxLength={60}
          enterKeyHint="done"
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <div className={send.chips}>
          {CHIPS.map((c) => (
            <button key={c} type="button" className={cx(send.chip, amount === c && send.chipOn)} onClick={() => { haptic('light'); setRaw(String(c)); }}>
              {formatNumber(c)}
            </button>
          ))}
        </div>
      </div>

      <button type="button" className={send.source} onClick={() => setPicker(true)} disabled={wallets.length < 2}>
        <NetworkLogo network={wallet.network} size={36} />
        <span className={send.sourceText}>
          <span className={send.sourceLabel}>Recevoir sur {NETWORK_META[wallet.network].label}</span>
          <span className={send.sourceNum}>
            {maskPhone(wallet.msisdn)} · {wallet.label}
          </span>
        </span>
        {wallets.length > 1 && (
          <span className={send.changeLink}>
            Changer <ChevronRight aria-hidden />
          </span>
        )}
      </button>

      <NumericKeypad onKey={onKey} className={send.keypad} captureKeyboard={!typing && !picker} />

      <div className={send.cta}>
        <Button size="lg" block disabled={!amount || tooLow || tooHigh} loading={busy} icon={<LinkIcon />} onClick={create}>
          {amount ? `Créer le lien · ${formatAmount(amount)}` : 'Créer le lien'}
        </Button>
      </div>

      <Sheet open={picker} onClose={() => setPicker(false)} title="Recevoir sur">
        <ListGroup>
          {wallets.map((w) => (
            <ListItem
              key={w.id}
              leading={<NetworkLogo network={w.network} size={32} />}
              title={w.label}
              subtitle={`${NETWORK_META[w.network].label} · ${maskPhone(w.msisdn)}`}
              trailing={w.id === wallet.id ? <Check className={s.check} aria-hidden /> : undefined}
              onClick={() => {
                setWalletId(w.id);
                setPicker(false);
              }}
            />
          ))}
        </ListGroup>
      </Sheet>
    </Page>
  );
}
