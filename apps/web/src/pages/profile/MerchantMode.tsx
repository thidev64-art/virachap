import { useCallback, useEffect, useState } from 'react';
import { Copy, RefreshCw, Store } from '../../design-system/icons';
import { api, ApiError, errorMessage, type Merchant, type MerchantQr, type Network } from '../../api';
import { Page } from '../../app/Page';
import { AmountDisplay, Badge, Button, Input, ListGroup, ListItem, NumericKeypad, QrCode, Skeleton, useToast, NetworkLogo } from '../../design-system';
import { applyAmountKey } from '../../lib/keypad';
import { formatAmount, formatPhone } from '../../lib/format';
import { pricingSnapshot } from '../../state/platform';
import { useAuth } from '../../state/auth';
import s from './profile.module.css';

const QR_TTL = 600;

function CreateMerchant({ onCreated }: { onCreated: (m: Merchant) => void }) {
  const { me } = useAuth();
  const wallets = me?.wallets ?? [];
  const [name, setName] = useState('');
  const [walletId, setWalletId] = useState(wallets[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wallet = wallets.find((w) => w.id === walletId);

  return (
    <form
      className={s.createMerchant}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!wallet) return;
        setBusy(true);
        setError(null);
        try {
          onCreated(await api.createMerchant({ name: name.trim(), network: wallet.network as Network, msisdn: wallet.msisdn }));
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className={s.merchantIntro}>
        <span className={s.ico}>
          <Store aria-hidden />
        </span>
        <p>Encaissez vos clients avec un QR code à usage unique. Les paiements arrivent sur le numéro choisi.</p>
      </div>
      <Input label="Nom de la boutique" placeholder="Ex. Boutique Chez Ama" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} error={error} />
      <p className={s.themeLabel}>Numéro qui reçoit les paiements</p>
      <ListGroup>
        {wallets.map((w) => (
          <ListItem
            key={w.id}
            leading={<NetworkLogo network={w.network} size={40} />}
            title={w.label}
            subtitle={formatPhone(w.msisdn)}
            trailing={<input type="radio" name="wallet" checked={w.id === walletId} onChange={() => setWalletId(w.id)} aria-label={w.label} className={s.radio} />}
            onClick={() => setWalletId(w.id)}
          />
        ))}
      </ListGroup>
      <Button type="submit" size="lg" block loading={busy} disabled={name.trim().length < 2 || !wallet}>
        Créer mon compte marchand
      </Button>
    </form>
  );
}

/** Mode marchand : QR signé et à usage unique, montant optionnel. */
export function MerchantMode() {
  const toast = useToast();
  const [merchants, setMerchants] = useState<Merchant[] | null>(null);
  const [qr, setQr] = useState<MerchantQr | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [editing, setEditing] = useState(false);
  const [now, setNow] = useState(Date.now());
  const value = parseInt(amount || '0', 10);
  const merchant = merchants?.find((m) => m.active) ?? merchants?.[0] ?? null;

  useEffect(() => {
    api.listMerchants().then(setMerchants, (e) => setError(errorMessage(e)));
  }, []);

  const generate = useCallback(async () => {
    if (!merchant) return;
    setQr(null);
    setError(null);
    try {
      setQr(await api.merchantQr({ merchantId: merchant.id, amount: value || undefined, ttl: QR_TTL }));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'MERCHANT_NOT_FOUND') setMerchants([]);
      else setError(errorMessage(e));
    }
  }, [merchant, value]);

  useEffect(() => {
    if (merchant && !editing) generate();
  }, [merchant, editing, generate]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const left = qr ? Math.max(0, Math.round((new Date(qr.expiresAt).getTime() - now) / 1000)) : 0;
  const expired = !!qr && left === 0;

  if (merchants === null && !error) {
    return (
      <Page title="Mode marchand" back="/profil">
        <Skeleton height={360} radius={32} />
      </Page>
    );
  }

  return (
    <Page title={<>Mode marchand <Badge tone="ink">Bêta</Badge></>} back="/profil">
      {!merchant ? (
        error ? <p className={s.note}>{error}</p> : <CreateMerchant onCreated={(m) => setMerchants([m])} />
      ) : (
        <>
          <div className={s.merchantQr}>
            <div className={s.merchantHead}>
              <span className={s.merchantName}>{merchant.name}</span>
              <span className={s.merchantCode}>
                {NETWORK_LABEL[merchant.network]} · {formatPhone(merchant.msisdn)}
              </span>
            </div>
            <div className={s.qrBox} style={expired ? { opacity: 0.25 } : undefined}>
              {qr ? <QrCode value={qr.qr} size={220} label={`QR marchand ${merchant.name}${qr.amount ? `, ${qr.amount} francs CFA` : ''}`} /> : <Skeleton width={220} height={220} radius={16} />}
            </div>
            {error && <p className={s.qrError}>{error}</p>}
            <p className={s.qrTimer} aria-live="polite">
              {!qr ? 'Génération…' : expired ? 'QR expiré' : `Usage unique · expire dans ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}
            </p>
            <button type="button" className={s.amountBtn} onClick={() => setEditing((e) => !e)} aria-expanded={editing}>
              {value > 0 ? <AmountDisplay amount={value} size="md" tone="inverse" /> : <span>Ajouter un montant</span>}
            </button>
          </div>
          {editing ? (
            <div className={s.keypadWrap}>
              <NumericKeypad onKey={(k) => setAmount((a) => applyAmountKey(a, k, { maxDigits: 7, max: pricingSnapshot().limits.maxPerTransaction }).value)} />
              <Button block onClick={() => setEditing(false)}>
                {value ? `Générer le QR de ${formatAmount(value)}` : 'Générer sans montant'}
              </Button>
            </div>
          ) : (
            <div className={s.merchantActions}>
              <Button variant="secondary" size="lg" icon={<RefreshCw />} onClick={generate}>
                Nouveau QR
              </Button>
              <Button
                size="lg"
                icon={<Copy />}
                disabled={!qr || expired}
                onClick={async () => {
                  if (!qr) return;
                  try {
                    await navigator.clipboard.writeText(qr.qr);
                    toast.show('Code copié : le client peut le coller dans « Payer »', 'success');
                  } catch {
                    toast.show('Copie impossible', 'error');
                  }
                }}
              >
                Copier le code
              </Button>
            </div>
          )}
        </>
      )}
    </Page>
  );
}

const NETWORK_LABEL: Record<Network, string> = { TMONEY: 'T-Money', FLOOZ: 'Flooz' };
