import { useMemo, useState } from 'react';
import { useAsync } from '../../lib/hooks';
import { LIMITS } from '../../lib/transfer';
import { useNavigate } from 'react-router';
import { KeyRound, LogOut, Monitor, Moon, Palette, Plus, Store, Sun, Trash2 } from '../../design-system/icons';
import { api, errorMessage, USE_MOCK, type Wallet } from '../../api';
import { Page } from '../../app/Page';
import {
  Avatar,
  Badge,
  Button,
  IconButton,
  Input,
  ListGroup,
  ListItem,
  NetworkLogo,
  PhoneInput,
  SectionHeader,
  SegmentedControl,
  Sheet,
  useToast,
} from '../../design-system';
import { formatAmount, formatPhone } from '../../lib/format';
import { detectNetwork, NETWORK_META, normalizeMsisdn, type Network } from '../../lib/network';
import { getThemePreference, setThemePreference, type ThemePreference } from '../../lib/theme';
import { useAuth, useMyNumbers } from '../../state/auth';
import s from './profile.module.css';

function AddWalletSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { reloadMe } = useAuth();
  const toast = useToast();
  const [phone, setPhone] = useState('');
  const [label, setLabel] = useState('');
  const [override, setOverride] = useState<Network | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const detected = detectNetwork(phone);
  const network = override ?? detected ?? 'TMONEY';
  const msisdn = normalizeMsisdn(phone);

  const submit = async () => {
    if (!msisdn) return;
    setBusy(true);
    setError(null);
    try {
      await api.addWallet({ network, msisdn, label: label.trim() || `Mon ${NETWORK_META[network].label}` });
      await reloadMe();
      toast.show('Numéro lié', 'success');
      setPhone('');
      setLabel('');
      setOverride(null);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Lier un numéro" locked={busy}>
      <PhoneInput value={phone} onChange={(v) => { setPhone(v); setOverride(null); setError(null); }} error={error} />
      <SegmentedControl
        label="Réseau"
        options={[
          { value: 'TMONEY', label: 'T-Money' },
          { value: 'FLOOZ', label: 'Flooz' },
        ]}
        value={network}
        onChange={(v) => setOverride(v as Network)}
      />
      {detected && override && override !== detected && (
        <p className={s.note}>Le préfixe correspond plutôt à {NETWORK_META[detected].label} (plages à confirmer).</p>
      )}
      <Input label="Nom (facultatif)" placeholder="Ex. Perso, Boutique…" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={24} />
      <Button size="lg" block loading={busy} disabled={!msisdn} onClick={submit}>
        Lier ce numéro
      </Button>
    </Sheet>
  );
}

export function Profile() {
  const { me, logout, reloadMe } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [theme, setTheme] = useState<ThemePreference>(getThemePreference());
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Wallet | null>(null);
  const [busy, setBusy] = useState(false);
  const mine = useMyNumbers();
  const recent = useAsync(() => api.listTransfers(null, 50), []);
  const usedToday = useMemo(() => {
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0); // journée Africa/Lome = UTC
    return (recent.data?.items ?? [])
      .filter((t) => mine.has(t.sourceMsisdn) && new Date(t.createdAt) >= start && t.status !== 'FAILED' && t.status !== 'REFUNDED')
      .reduce((sum, t) => sum + t.total, 0);
  }, [recent.data, mine]);
  const limits = { ...LIMITS, usedToday };
  const used = limits ? Math.min(100, (limits.usedToday / limits.daily) * 100) : 0;

  return (
    <Page largeTitle="Profil">
      <div className={s.identity}>
        <Avatar name={me?.phone ?? 'Moi'} size={64} ring />
        <div>
          <p className={s.name}>Mon compte</p>
          <p className={s.phone}>{me ? formatPhone(me.phone) : ''}</p>
        </div>
        {USE_MOCK && <Badge tone="accent">Démo</Badge>}
      </div>

      <SectionHeader title="Mes numéros" action={<Button size="sm" variant="pill" icon={<Plus />} onClick={() => setAdding(true)}>Ajouter</Button>} />
      <ListGroup>
        {(me?.wallets ?? []).map((w) => (
          <ListItem
            key={w.id}
            leading={<NetworkLogo network={w.network} size={40} />}
            title={w.label}
            subtitle={`${formatPhone(w.msisdn)} · ${NETWORK_META[w.network].brand}`}
            trailing={<IconButton size="sm" variant="ghost" label={`Retirer ${w.label}`} icon={<Trash2 />} onClick={() => setRemoving(w)} />}
          />
        ))}
        {(me?.wallets.length ?? 0) === 0 && <ListItem title="Aucun numéro lié" subtitle="Ajoutez un numéro T-Money ou Flooz." onClick={() => setAdding(true)} chevron />}
      </ListGroup>

      {limits && (
        <>
          <SectionHeader title="Plafonds" />
          <div className={s.limits}>
            <div className={s.limitRow}>
              <span>Utilisé aujourd’hui</span>
              <b className="tabular">
                {formatAmount(limits.usedToday)} / {formatAmount(limits.daily)}
              </b>
            </div>
            <div className={s.bar} role="progressbar" aria-valuenow={Math.round(used)} aria-valuemin={0} aria-valuemax={100} aria-label="Plafond journalier utilisé">
              <span style={{ width: `${used}%` }} />
            </div>
            <div className={s.limitRow}>
              <span>Par transaction</span>
              <b className="tabular">{formatAmount(limits.perTransaction)}</b>
            </div>
          </div>
        </>
      )}

      <SectionHeader title="Sécurité et apparence" />
      <ListGroup>
        <ListItem leading={<span className={s.ico}><KeyRound /></span>} title="Changer mon PIN" subtitle="4 chiffres, demandé à chaque envoi" onClick={() => navigate('/profil/pin')} chevron />
        <ListItem leading={<span className={s.ico}><Store /></span>} title="Mode marchand" subtitle="Encaisser avec un QR code" trailing={<Badge tone="ink">Bêta</Badge>} onClick={() => navigate('/profil/marchand')} chevron />
        <ListItem leading={<span className={s.ico}><Palette /></span>} title="Design system" subtitle="Guide de style vivant" onClick={() => navigate('/design')} chevron />
      </ListGroup>
      <div className={s.theme}>
        <p className={s.themeLabel}>Thème</p>
        <SegmentedControl
          label="Thème"
          value={theme}
          onChange={(v) => {
            setTheme(v);
            setThemePreference(v);
          }}
          options={[
            { value: 'system', label: <><Monitor aria-hidden /> Auto</> },
            { value: 'light', label: <><Sun aria-hidden /> Clair</> },
            { value: 'dark', label: <><Moon aria-hidden /> Sombre</> },
          ]}
        />
      </div>

      <Button variant="danger" size="lg" block icon={<LogOut />} className={s.logout} onClick={() => logout().then(() => navigate('/connexion', { replace: true }))}>
        Se déconnecter
      </Button>
      <p className={s.version}>ViraChap web · v0.1.0</p>

      <AddWalletSheet open={adding} onClose={() => setAdding(false)} />
      <Sheet open={!!removing} onClose={() => setRemoving(null)} title="Retirer ce numéro ?" locked={busy}>
        {removing && (
          <>
            <p className={s.note}>
              {NETWORK_META[removing.network].label} {formatPhone(removing.msisdn)} ne pourra plus être utilisé pour envoyer ou recevoir. Vous pourrez le lier à nouveau plus tard.
            </p>
            <Button
              variant="danger"
              size="lg"
              block
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.removeWallet(removing.id);
                  await reloadMe();
                  toast.show('Numéro retiré', 'success');
                  setRemoving(null);
                } catch (e) {
                  toast.show(errorMessage(e), 'error');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Retirer
            </Button>
            <Button variant="ghost" block onClick={() => setRemoving(null)}>
              Annuler
            </Button>
          </>
        )}
      </Sheet>
    </Page>
  );
}
