import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, errorMessage, type Favorite } from '../../api';
import { Page } from '../../app/Page';
import {
  Avatar,
  Button,
  EmptyState,
  IconButton,
  IconTile,
  Input,
  ListItem,
  ListSection,
  NetworkBadge,
  PhoneInput,
  SegmentedControl,
  Sheet,
  SkeletonRow,
  useToast,
} from '../../design-system';
import { Pencil, Plus, Star } from '../../design-system/icons';
import { formatPhone } from '../../lib/format';
import { useAsync } from '../../lib/hooks';
import { detectNetwork, normalizeMsisdn } from '../../lib/network';
import { useSendFlow } from '../../state/sendFlow';
import { draftForPhone, draftForUser } from '../send/recipient';
import { UserSearch } from './UserSearch';
import s from './favorites.module.css';

export const favoriteTitle = (f: Favorite) => f.name;
export const favoriteSubtitle = (f: Favorite) => (f.user ? `@${f.user.username}` : f.msisdn ? formatPhone(f.msisdn) : '');

/** Avatar d'un favori : photo du compte ViraChap, sinon initiales du nom donné. */
export function FavoriteAvatar({ f, size = 44, withNetwork }: { f: Favorite; size?: number; withNetwork?: boolean }) {
  return <Avatar name={f.name} src={f.user?.avatarUrl} size={size} network={withNetwork && !f.user ? f.network : null} />;
}

/** Démarrer un envoi vers un favori. */
export function useSendToFavorite() {
  const navigate = useNavigate();
  const { draft, update } = useSendFlow();
  return (f: Favorite) => {
    if (f.user) update({ ...draftForUser(f.user, draft.from), recipientName: f.name });
    else if (f.msisdn) update(draftForPhone(f.msisdn, f.network, f.name));
    navigate('/envoyer/montant');
  };
}

/** Ajouter un favori : un numéro (avec un nom) ou un utilisateur ViraChap (pseudo). */
export function AddFavoriteSheet({
  open,
  onClose,
  onAdded,
  initial,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: (f: Favorite) => void;
  initial?: { msisdn?: string; username?: string; name?: string };
}) {
  const toast = useToast();
  const [mode, setMode] = useState<'phone' | 'user'>(initial?.username ? 'user' : 'phone');
  const [phone, setPhone] = useState(initial?.msisdn ? formatPhone(initial.msisdn, { withCountry: false }).replace(/\s/g, '') : '');
  const [handle, setHandle] = useState(initial?.username ?? '');
  const [found, setFound] = useState<string | null>(null);
  const [name, setName] = useState(initial?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const msisdn = normalizeMsisdn(phone);
  const network = msisdn ? detectNetwork(msisdn) : null;
  const ready = mode === 'phone' ? !!msisdn && !!network && name.trim().length > 0 : found === handle && !!handle;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const f = await api.addFavorite(mode === 'phone' ? { msisdn: msisdn!, name: name.trim() } : { username: handle, ...(name.trim() ? { name: name.trim() } : {}) });
      toast.show(`${f.name} ajouté aux favoris`, 'success');
      onAdded(f);
      setPhone('');
      setHandle('');
      setName('');
      setFound(null);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Ajouter un favori" locked={busy}>
      <div className={s.sheetBody}>
        <SegmentedControl
          label="Type de favori"
          value={mode}
          onChange={(v) => {
            setMode(v);
            setError(null);
          }}
          options={[
            { value: 'phone', label: 'Numéro' },
            { value: 'user', label: 'Pseudo ViraChap' },
          ]}
        />
        {mode === 'phone' ? (
          <>
            <PhoneInput
              value={phone}
              onChange={(v) => {
                setPhone(v);
                setError(null);
              }}
              error={phone.length >= 8 && !network ? 'Préfixe non reconnu : ni T-Money ni Flooz.' : error}
            />
            <Input label="Nom" placeholder="Ex. Maman, Kossi boutique…" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          </>
        ) : (
          <>
            <UserSearch
              value={handle}
              onChange={(v) => {
                setHandle(v);
                setFound(null);
                setError(null);
              }}
              onPick={(u) => setFound(u.username)}
              selected
              label="Pseudo"
            />
            {error && <p className={s.error}>{error}</p>}
            <Input label="Nom (facultatif)" placeholder="Par défaut, son nom ViraChap" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          </>
        )}
        <Button size="lg" block loading={busy} disabled={!ready} icon={<Star />} onClick={submit}>
          Ajouter aux favoris
        </Button>
      </div>
    </Sheet>
  );
}

function EditFavoriteSheet({ fav, onClose, onChanged }: { fav: Favorite | null; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<null | 'save' | 'delete'>(null);
  const [lastId, setLastId] = useState<string | null>(null);
  if (fav && fav.id !== lastId) {
    setLastId(fav.id);
    setName(fav.name);
  }
  const run = async (kind: 'save' | 'delete') => {
    if (!fav) return;
    setBusy(kind);
    try {
      if (kind === 'save') await api.renameFavorite(fav.id, name.trim());
      else await api.removeFavorite(fav.id);
      toast.show(kind === 'save' ? 'Favori renommé' : 'Favori retiré', 'success');
      onChanged();
      onClose();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Sheet open={!!fav} onClose={onClose} title="Modifier le favori" locked={!!busy}>
      {fav && (
        <div className={s.sheetBody}>
          <div className={s.editHead}>
            <FavoriteAvatar f={fav} size={56} />
            <span className={s.userText}>
              <span className={s.userName}>{fav.name}</span>
              <span className={s.userHandle}>{favoriteSubtitle(fav)}</span>
            </span>
          </div>
          <Input label="Nom" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <Button size="lg" block loading={busy === 'save'} disabled={!name.trim() || name.trim() === fav.name || !!busy} onClick={() => run('save')}>
            Enregistrer
          </Button>
          <Button variant="danger" block loading={busy === 'delete'} disabled={!!busy} onClick={() => run('delete')}>
            Retirer des favoris
          </Button>
        </div>
      )}
    </Sheet>
  );
}

/** /favoris */
export function Favorites() {
  const favs = useAsync(() => api.listFavorites(), []);
  const sendTo = useSendToFavorite();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Favorite | null>(null);
  const list = favs.data ?? [];

  return (
    <Page
      title="Favoris"
      back="/"
      actions={<IconButton label="Ajouter un favori" icon={<Plus />} variant="glass" onClick={() => setAdding(true)} />}
    >
      {favs.loading && !favs.data ? (
        <ListSection>
          {Array.from({ length: 3 }, (_, i) => (
            <SkeletonRow key={i} />
          ))}
        </ListSection>
      ) : list.length === 0 ? (
        <EmptyState
          icon={<Star />}
          title="Aucun favori"
          description="Enregistrez les personnes à qui vous envoyez souvent de l’argent : un numéro ou un pseudo ViraChap. L’envoi se fait ensuite en deux touches."
          action={
            <Button icon={<Plus />} onClick={() => setAdding(true)}>
              Ajouter un favori
            </Button>
          }
        />
      ) : (
        <ListSection header="Envoyer à" footer="Touchez un favori pour lui envoyer de l’argent.">
          {list.map((f) => (
            <ListItem
              key={f.id}
              leading={<FavoriteAvatar f={f} size={44} />}
              title={f.name}
              subtitle={favoriteSubtitle(f)}
              trailing={
                <span className={s.rowEnd}>
                  {f.user ? (
                    <span className={s.vcTag}>ViraChap</span>
                  ) : (
                    f.network && <NetworkBadge network={f.network} size="sm" variant="soft" />
                  )}
                  <IconButton size="sm" variant="ghost" label={`Modifier ${f.name}`} icon={<Pencil />} onClick={() => setEditing(f)} />
                </span>
              }
              onClick={() => sendTo(f)}
            />
          ))}
          <ListItem leading={<IconTile tone="gray" icon={<Plus />} />} title={<span className={s.tint}>Ajouter un favori</span>} onClick={() => setAdding(true)} />
        </ListSection>
      )}

      <AddFavoriteSheet open={adding} onClose={() => setAdding(false)} onAdded={() => favs.reload()} />
      <EditFavoriteSheet fav={editing} onClose={() => setEditing(null)} onChanged={() => favs.reload()} />
    </Page>
  );
}

