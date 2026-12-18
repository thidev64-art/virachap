import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Check, ChevronRight, Plus } from '../../design-system/icons';
import { api, type Wallet } from '../../api';
import { ListGroup, ListItem, NetworkLogo, Sheet } from '../../design-system';
import { formatAmount, formatPhone, maskPhone } from '../../lib/format';
import { NETWORK_META } from '../../lib/network';
import { useAuth } from '../../state/auth';
import { WalletAmount } from './WalletAmount';
import s from '../send/send.module.css';

/** Recharger le solde depuis un numéro T-Money ou Flooz lié (paiement validé chez l'opérateur). */
export function WalletRecharge() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const wallets = me?.wallets ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const source = wallets.find((x) => x.id === picked) ?? wallets[0] ?? null;

  return (
    <>
      <WalletAmount
        op="recharge"
        title="Recharger"
        back="/portefeuille"
        ready={!!source}
        cta={(a) => (a ? `Recharger ${formatAmount(a)}` : 'Recharger')}
        header={
          source ? (
            <button type="button" className={s.source} onClick={() => setPicker(true)}>
              <NetworkLogo network={source.network} size={36} />
              <span className={s.sourceText}>
                <span className={s.sourceLabel}>Payer avec {NETWORK_META[source.network].label}</span>
                <span className={s.sourceNum}>{maskPhone(source.msisdn)} · {source.label}</span>
              </span>
              <span className={s.changeLink}>
                Changer <ChevronRight aria-hidden />
              </span>
            </button>
          ) : (
            <Link to="/profil" className={s.source}>
              <Plus aria-hidden />
              <span className={s.sourceText}>
                <span className={s.sourceNum}>Liez d’abord un numéro T-Money ou Flooz</span>
              </span>
            </Link>
          )
        }
        recapHeroLabel="Ajouté à votre solde"
        recapRows={source && <div><dt>Payé avec</dt><dd className={s.ddLogo}><NetworkLogo network={source.network} size={18} /> {NETWORK_META[source.network].label} {maskPhone(source.msisdn)}</dd></div>}
        recapNote={(p) => `Vous validerez le paiement de ${formatAmount(p.total)} sur la page sécurisée de l’opérateur.`}
        needsPin={false}
        onConfirm={async (p, _pin, key) => {
          if (!source) return;
          const r = await api.walletRecharge({ amount: p.amount, network: source.network, sourceMsisdn: source.msisdn }, key);
          // Le suivi affiche « Confirmer le paiement » (page de l'opérateur), comme le transfert direct.
          navigate(`/portefeuille/suivi/${r.transfer.id}`, { replace: true });
        }}
      />
      <Sheet open={picker} onClose={() => setPicker(false)} title="Payer avec">
        <ListGroup>
          {wallets.map((x: Wallet) => (
            <ListItem
              key={x.id}
              leading={<NetworkLogo network={x.network} size={40} />}
              title={`${NETWORK_META[x.network].label} · ${x.label}`}
              subtitle={formatPhone(x.msisdn)}
              trailing={x.id === source?.id ? <Check aria-label="Sélectionné" /> : undefined}
              onClick={() => {
                setPicked(x.id);
                setPicker(false);
              }}
            />
          ))}
          <ListItem leading={<Plus aria-hidden />} title="Lier un autre numéro" onClick={() => navigate('/profil')} chevron />
        </ListGroup>
      </Sheet>
    </>
  );
}
