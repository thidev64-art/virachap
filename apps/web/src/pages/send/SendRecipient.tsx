import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowRight, TriangleAlert, Wallet as WalletIcon } from 'lucide-react';
import { api } from '../../api';
import { Page } from '../../app/Page';
import {
  Avatar,
  Button,
  ListGroup,
  ListItem,
  NetworkBadge,
  NetworkSwitcher,
  PhoneInput,
  SectionHeader,
  SkeletonRow,
} from '../../design-system';
import { formatPhone, formatRelativeDate, maskPhone } from '../../lib/format';
import { useAsync } from '../../lib/hooks';
import { NETWORK_META, PREFIXES_CONFIRMED, detectNetwork, normalizeMsisdn, otherNetwork, toLocalDigits } from '../../lib/network';
import { useAuth } from '../../state/auth';
import { useSendFlow } from '../../state/sendFlow';
import { SourcePicker } from './SourcePicker';
import { useSource } from './useSource';
import s from './send.module.css';

export function SendRecipient() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const { draft, update } = useSendFlow();
  const [picker, setPicker] = useState(false);
  const contacts = useAsync(() => api.recentContacts(), []);
  const from = draft.from;
  const to = otherNetwork(from);
  const { source, options } = useSource(from);

  const recipientMsisdn = normalizeMsisdn(draft.recipient);
  const detected = detectNetwork(draft.recipient);
  const mismatch = draft.recipient.length >= 2 && detected !== null && detected !== to;
  const unknown = draft.recipient.length >= 2 && detected === null;

  const ownTargets = (me?.wallets ?? []).filter((w) => w.network === to);
  const filtered = useMemo(() => {
    const q = draft.recipient;
    return (contacts.data ?? []).filter((c) => !q || toLocalDigits(c.msisdn).includes(q));
  }, [contacts.data, draft.recipient]);

  const pick = (msisdn: string, name?: string | null, network?: string) => {
    update({
      recipient: toLocalDigits(msisdn),
      recipientName: name ?? null,
      ...(network === 'TMONEY' || network === 'FLOOZ' ? { from: otherNetwork(network) } : {}),
    });
    navigate('/envoyer/montant');
  };

  return (
    <Page
      title="Envoyer"
      back="/"
      footer={
        <Button size="lg" block disabled={!recipientMsisdn || !source} iconRight={<ArrowRight />} onClick={() => navigate('/envoyer/montant')}>
          Continuer
        </Button>
      }
    >
      <NetworkSwitcher
        from={from}
        onSwap={(f) => update({ from: f })}
        fromDetail={
          source ? (
            <button type="button" className={s.change} onClick={() => setPicker(true)}>
              <span className="tabular">{maskPhone(source.msisdn)}</span>
              {options.length > 1 && <span className={s.changeLink}>Changer</span>}
            </button>
          ) : (
            <Link to="/profil" className={s.change}>
              Lier un numéro
            </Link>
          )
        }
        toDetail={recipientMsisdn ? <span className="tabular">{formatPhone(recipientMsisdn, { withCountry: false })}</span> : undefined}
      />

      <div className={s.field}>
        <PhoneInput
          label="Numéro du bénéficiaire"
          value={draft.recipient}
          onChange={(v) => update({ recipient: v, recipientName: null })}
          hint={`Un numéro ${NETWORK_META[to].label} (${NETWORK_META[to].brand}).`}
        />
        {mismatch && detected && (
          <div className={s.warn} role="alert">
            <TriangleAlert aria-hidden />
            <div>
              <p>
                Ce numéro semble être un numéro <b>{NETWORK_META[detected].label}</b>
                {!PREFIXES_CONFIRMED && ' (détection indicative)'}.
              </p>
              <button type="button" className={s.warnAction} onClick={() => update({ from: otherNetwork(detected) })}>
                Envoyer vers {NETWORK_META[detected].label}
              </button>
            </div>
          </div>
        )}
        {unknown && (
          <div className={s.warn} role="status">
            <TriangleAlert aria-hidden />
            <p>Préfixe non reconnu. Vérifiez le numéro avant d’envoyer.</p>
          </div>
        )}
      </div>

      {ownTargets.length > 0 && (
        <>
          <SectionHeader title="Mes numéros" />
          <ListGroup>
            {ownTargets.map((w) => (
              <ListItem
                key={w.id}
                leading={
                  <span className={s.ownIcon}>
                    <WalletIcon aria-hidden />
                  </span>
                }
                title={`Mon ${NETWORK_META[w.network].label} · ${w.label}`}
                subtitle={formatPhone(w.msisdn)}
                trailing={<NetworkBadge network={w.network} size="sm" variant="soft" />}
                onClick={() => pick(w.msisdn, 'Moi', w.network)}
              />
            ))}
          </ListGroup>
        </>
      )}

      <SectionHeader title="Récents" />
      <ListGroup>
        {contacts.loading
          ? Array.from({ length: 4 }, (_, i) => <SkeletonRow key={i} />)
          : filtered.length === 0
            ? <ListItem title="Aucun contact récent" subtitle="Saisissez un numéro ci-dessus." />
            : filtered.map((c) => (
                <ListItem
                  key={c.msisdn}
                  leading={<Avatar name={c.msisdn} network={c.network} />}
                  title={formatPhone(c.msisdn)}
                  subtitle={`${c.count} envoi${c.count > 1 ? 's' : ''} · ${formatRelativeDate(c.lastAt)}`}
                  trailing={<NetworkBadge network={c.network} size="sm" variant="soft" />}
                  onClick={() => pick(c.msisdn, null, c.network)}
                />
              ))}
      </ListGroup>

      <SourcePicker
        open={picker}
        onClose={() => setPicker(false)}
        network={from}
        options={options}
        value={source?.msisdn}
        onPick={(w) => update({ sourceMsisdn: w.msisdn })}
      />
    </Page>
  );
}
