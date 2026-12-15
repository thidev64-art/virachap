import { useEffect, useState } from 'react';
import { Share2, Store } from 'lucide-react';
import { api, errorMessage, type MerchantQr } from '../../api';
import { Page } from '../../app/Page';
import { AmountDisplay, Badge, Button, EmptyState, NumericKeypad, QrCode, Skeleton, useToast } from '../../design-system';
import { applyAmountKey } from '../../lib/keypad';
import { buildMerchantPayload } from '../../lib/merchant';
import { formatAmount } from '../../lib/format';
import s from './profile.module.css';

/** Mode marchand : QR à faire scanner, montant optionnel intégré. */
export function MerchantMode() {
  const toast = useToast();
  const [qr, setQr] = useState<MerchantQr | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    api.merchantQr().then(setQr, (e) => setError(errorMessage(e)));
  }, []);

  const value = parseInt(amount || '0', 10);
  const payload = qr ? (value > 0 ? buildMerchantPayload({ code: qr.merchantId, name: qr.name, amount: value }) : qr.payload) : '';

  return (
    <Page title={<>Mode marchand <Badge tone="ink">Bêta</Badge></>} back="/profil">
      {error ? (
        <EmptyState icon={<Store />} title="Indisponible" description={error} />
      ) : (
        <>
          <div className={s.merchantQr}>
            <div className={s.merchantHead}>
              <span className={s.merchantName}>{qr ? qr.name : <Skeleton width={140} height={18} />}</span>
              <span className={s.merchantCode}>{qr?.merchantId}</span>
            </div>
            <div className={s.qrBox}>{qr ? <QrCode value={payload} size={220} label={`QR marchand ${qr.name}${value ? `, ${value} francs CFA` : ''}`} /> : <Skeleton width={220} height={220} radius={16} />}</div>
            <button type="button" className={s.amountBtn} onClick={() => setEditing((e) => !e)} aria-expanded={editing}>
              {value > 0 ? <AmountDisplay amount={value} size="md" tone="inverse" /> : <span>Ajouter un montant</span>}
            </button>
          </div>
          {editing && (
            <div className={s.keypadWrap}>
              <NumericKeypad onKey={(k) => setAmount((a) => applyAmountKey(a, k, { maxDigits: 7, max: 500_000 }).value)} />
              <Button variant="secondary" block onClick={() => setEditing(false)}>
                {value ? `Valider ${formatAmount(value)}` : 'Sans montant'}
              </Button>
            </div>
          )}
          {!editing && (
            <Button
              size="lg"
              block
              icon={<Share2 />}
              className={s.shareBtn}
              disabled={!qr}
              onClick={async () => {
                const text = `Payez ${qr?.name} avec ViraChap — code ${qr?.merchantId}${value ? `, ${formatAmount(value)}` : ''}`;
                if (navigator.share) await navigator.share({ title: 'Payer avec ViraChap', text }).catch(() => {});
                else {
                  await navigator.clipboard?.writeText(text).catch(() => {});
                  toast.show('Code copié', 'success');
                }
              }}
            >
              Partager mon code
            </Button>
          )}
        </>
      )}
    </Page>
  );
}
