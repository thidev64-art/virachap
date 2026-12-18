import { useState } from 'react';
import { useNavigate } from 'react-router';
import { TriangleAlert } from '../../design-system/icons';
import { api } from '../../api';
import { NetworkLogo, PhoneInput, SegmentedControl } from '../../design-system';
import { formatAmount, formatPhone } from '../../lib/format';
import { NETWORK_META, detectNetwork, normalizeMsisdn, toLocalDigits, type Network } from '../../lib/network';
import { useAuth } from '../../state/auth';
import { useWallet } from './useWallet';
import { WalletAmount } from './WalletAmount';
import s from '../send/send.module.css';
import w from './wallet.module.css';

/** Retirer du solde vers un numéro T-Money ou Flooz (3,5 % + 50 FCFA). */
export function WalletWithdraw() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const wallet = useWallet();
  const first = me?.wallets[0];
  const [network, setNetwork] = useState<Network>(first?.network ?? 'TMONEY');
  const [digits, setDigits] = useState(first ? toLocalDigits(first.msisdn) : '');
  const msisdn = normalizeMsisdn(digits);
  const detected = detectNetwork(digits);
  const mismatch = digits.length >= 2 && detected !== null && detected !== network;
  const mine = (me?.wallets ?? []).filter((x) => x.network === network);

  return (
    <WalletAmount
      op="withdrawal"
      title="Retirer"
      back="/portefeuille"
      balance={wallet.data?.balance ?? null}
      ready={!!msisdn && !mismatch}
      cta={(a) => (a ? `Retirer ${formatAmount(a)}` : 'Retirer')}
      header={
        <div className={w.form}>
          <SegmentedControl
            label="Retirer vers"
            size="sm"
            value={network}
            onChange={(n) => {
              setNetwork(n);
              const own = (me?.wallets ?? []).find((x) => x.network === n);
              setDigits(own ? toLocalDigits(own.msisdn) : '');
            }}
            options={[
              { value: 'TMONEY', label: 'T-Money' },
              { value: 'FLOOZ', label: 'Flooz' },
            ]}
          />
          <PhoneInput label={`Numéro ${NETWORK_META[network].label} à créditer`} value={digits} onChange={setDigits} />
          {mismatch && detected && (
            <div className={s.warn} role="alert">
              <TriangleAlert aria-hidden />
              <p>Ce numéro semble être un numéro {NETWORK_META[detected].label}.</p>
            </div>
          )}
          {mine.length > 1 && (
            <div className={w.quickNums}>
              {mine.map((x) => (
                <button key={x.id} type="button" className={s.chip} onClick={() => setDigits(toLocalDigits(x.msisdn))}>
                  {x.label}
                </button>
              ))}
            </div>
          )}
        </div>
      }
      recapHeroLabel="Vous recevrez"
      recapRows={msisdn && <div><dt>Crédité sur</dt><dd className={s.ddLogo}><NetworkLogo network={network} size={18} /> {formatPhone(msisdn)}</dd></div>}
      recapNote={(p) => `${formatAmount(p.total)} seront débités de votre solde ViraChap. Si le versement échoue, tout vous est rendu.`}
      needsPin
      pinSubtitle={(p) => `Retrait de ${formatAmount(p.amount)} vers ${NETWORK_META[network].label}`}
      onConfirm={async (p, pin, key) => {
        if (!msisdn || !pin) return;
        const r = await api.walletWithdraw({ amount: p.amount, network, msisdn, pin }, key);
        navigate(r.transfer ? `/portefeuille/suivi/${r.transfer.id}` : `/portefeuille?tx=${r.transaction.id}`, { replace: true });
      }}
    />
  );
}
