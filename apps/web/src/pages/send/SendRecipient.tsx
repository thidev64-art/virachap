import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowDownUp, ArrowRight, TriangleAlert, Zap } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { useInternalBalance } from '../../state/features';
import { feeShort, usePricing } from '../../state/platform';
import w from '../wallet/wallet.module.css';
import { api } from '../../api';
import { Page } from '../../app/Page';
import {
  Avatar,
  Button,
  ListItem,
  ListSection,
  NetworkBadge,
  NetworkLogo,
  NetworkSwitcher,
  PhoneInput,
  SegmentedControl,
  SkeletonRow,
} from '../../design-system';
import { formatPhone, formatRelativeDate, maskPhone } from '../../lib/format';
import { useAsync } from '../../lib/hooks';
import { NETWORK_META, PREFIXES_CONFIRMED, detectNetwork, normalizeMsisdn, otherNetwork, toLocalDigits, type Network } from '../../lib/network';
import { useAuth } from '../../state/auth';
import { useSendFlow } from '../../state/sendFlow';
import { FavoriteAvatar, favoriteSubtitle, useSendToFavorite } from '../favorites/Favorites';
import { UserSearch } from '../favorites/UserSearch';
import { draftForPhone, draftForUser } from './recipient';
import { TrustCard } from './Trust';
import { useRecipientCheck } from '../../lib/trust';
import { SourcePicker } from './SourcePicker';
import { useSource } from './useSource';
import s from './send.module.css';

export function SendRecipient() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const { draft, update } = useSendFlow();
  const [picker, setPicker] = useState(false);
  const contacts = useAsync(() => api.recentContacts(), []);
  const favorites = useAsync(() => api.listFavorites(), []);
  const sendToFavorite = useSendToFavorite();
  const [mode, setMode] = useState<'phone' | 'user'>(draft.recipientUsername ? 'user' : 'phone');
  const [handle, setHandle] = useState(draft.recipientUsername ?? '');
  const userReady = mode === 'user' && !!handle && draft.recipientUsername === handle;
  const from = draft.from;
  const to = otherNetwork(from);
  const { source, options } = useSource(from);
  const vcOn = useInternalBalance();
  const pricing = usePricing();

  const recipientMsisdn = mode === 'phone' ? normalizeMsisdn(draft.recipient) : null;
  const trust = useRecipientCheck(recipientMsisdn);
  const detected = detectNetwork(draft.recipient);
  const mismatch = mode === 'phone' && draft.recipient.length >= 2 && detected !== null && detected !== to;
  const unknown = mode === 'phone' && draft.recipient.length >= 2 && detected === null;

  const ownTargets = (me?.wallets ?? []).filter((w) => w.network === to);
  const filtered = useMemo(() => {
    const q = mode === 'phone' ? draft.recipient : '';
    return (contacts.data ?? []).filter((c) => !q || (!c.user && toLocalDigits(c.msisdn).includes(q)));
  }, [contacts.data, draft.recipient, mode]);

  const pick = (msisdn: string, name?: string | null, network?: Network) => {
    update(draftForPhone(msisdn, network, name));
    navigate('/envoyer/montant');
  };

  return (
    <Page
      title="Envoyer"
      back="/"
      footer={
        <Button size="lg" block disabled={!(recipientMsisdn || userReady) || !source} iconRight={<ArrowRight />} onClick={() => navigate('/envoyer/montant')}>
          Continuer
        </Button>
      }
    >
      {vcOn && (
        <div className={w.choice} role="group" aria-label="Type d’envoi">
          <button type="button" className={w.choiceItem} onClick={() => navigate('/portefeuille/envoyer')}>
            Vers un compte ViraChap
            <span className={w.choiceBadge}>
              <Zap aria-hidden /> Instantané • {feeShort(pricing.fees.internal)}
            </span>
          </button>
          <button type="button" className={cx(w.choiceItem, w.choiceOn)} aria-pressed>
            <span>
              <ArrowDownUp aria-hidden style={{ width: 14, height: 14, verticalAlign: -2 }} /> Transfert Direct
            </span>
            <small>T-Money ↔ Flooz (pont)</small>
          </button>
        </div>
      )}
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
        toDetail={
          userReady ? <span>@{handle}</span> : recipientMsisdn ? <span className="tabular">{formatPhone(recipientMsisdn, { withCountry: false })}</span> : undefined
        }
      />

      <SegmentedControl
        className={s.modeSwitch}
        label="Envoyer avec"
        size="sm"
        value={mode}
        onChange={(v) => {
          setMode(v);
          if (v === 'phone') update({ recipientUsername: null, recipientAvatar: null, recipientName: null });
          else update({ recipient: '', recipientName: null });
        }}
        options={[
          { value: 'phone', label: 'Numéro' },
          { value: 'user', label: 'Pseudo' },
        ]}
      />

      {mode === 'user' ? (
        <div className={s.field}>
          <UserSearch
            value={handle}
            onChange={(v) => {
              setHandle(v);
              update({ recipientUsername: null, recipientName: null, recipientAvatar: null });
            }}
            onPick={(u) => update(draftForUser(u, from))}
            selected={userReady}
          />
          {userReady && <p className={s.userHint}>Son numéro reste privé : l’argent arrive sur son compte {NETWORK_META[to].label}.</p>}
        </div>
      ) : (
      <div className={s.field}>
        <PhoneInput
          label="Numéro du bénéficiaire"
          value={draft.recipient}
          onChange={(v) => update({ recipient: v, recipientName: null, recipientUsername: null, recipientAvatar: null })}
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
        {recipientMsisdn && !mismatch && <TrustCard check={trust.check} loading={trust.loading} />}
        {unknown && (
          <div className={s.warn} role="status">
            <TriangleAlert aria-hidden />
            <p>Préfixe non reconnu. Vérifiez le numéro avant d’envoyer.</p>
          </div>
        )}
      </div>
      )}

      {(favorites.data?.length ?? 0) > 0 && (
        <ListSection header="Favoris" action={<Link to="/favoris" className={s.sectionLink}>Gérer</Link>}>
          {favorites.data!.map((f) => (
            <ListItem
              key={f.id}
              leading={<FavoriteAvatar f={f} size={40} />}
              title={f.name}
              subtitle={favoriteSubtitle(f)}
              trailing={f.network && !f.user ? <NetworkBadge network={f.network} size="sm" variant="soft" /> : undefined}
              onClick={() => sendToFavorite(f)}
            />
          ))}
        </ListSection>
      )}

      {ownTargets.length > 0 && (
        <ListSection header="Vers mes numéros">
            {ownTargets.map((w) => (
              <ListItem
                key={w.id}
                leading={<NetworkLogo network={w.network} size={36} />}
                title={w.label.startsWith('Mon ') ? w.label : `Mon ${NETWORK_META[w.network].label} · ${w.label}`}
                subtitle={formatPhone(w.msisdn)}
                trailing={<NetworkBadge network={w.network} size="sm" variant="soft" />}
                onClick={() => pick(w.msisdn, 'Moi', w.network)}
              />
            ))}
        </ListSection>
      )}

      <ListSection header="Récents">
        {contacts.loading
          ? Array.from({ length: 4 }, (_, i) => <SkeletonRow key={i} />)
          : filtered.length === 0
            ? <ListItem title="Aucun contact récent" subtitle="Saisissez un numéro ci-dessus." />
            : filtered.map((c) => (
                <ListItem
                  key={c.user ? `@${c.user.username}:${c.network}` : c.msisdn}
                  leading={<Avatar name={c.user ? c.user.displayName || c.user.username : c.msisdn} src={c.user?.avatarUrl} network={c.network} size={40} />}
                  title={c.user ? c.user.displayName || `@${c.user.username}` : formatPhone(c.msisdn)}
                  subtitle={`${c.count} envoi${c.count > 1 ? 's' : ''} · ${formatRelativeDate(c.lastAt)}`}
                  trailing={<NetworkBadge network={c.network} size="sm" variant="soft" />}
                  onClick={() => {
                    if (c.user) {
                      update(draftForUser({ ...c.user, networks: [c.network] }, from));
                      navigate('/envoyer/montant');
                    } else pick(c.msisdn, null, c.network);
                  }}
                />
              ))}
      </ListSection>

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
