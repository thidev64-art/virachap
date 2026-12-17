import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError, errorMessage, type UsernameAvailability } from '../../api';
import { Page } from '../../app/Page';
import { Avatar, Button, Input, useToast } from '../../design-system';
import { AtSign, Camera, Check, X } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { squareAvatar } from '../../lib/image';
import { useAuth } from '../../state/auth';
import s from './editProfile.module.css';

/** Saisie du pseudo : minuscules, sans espace ni « @ », caractères autorisés seulement. */
const cleanUsername = (v: string) =>
  v
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_.]/g, '')
    .slice(0, 20);

/** Vérifie la disponibilité du pseudo pendant la frappe (400 ms après la dernière touche). */
function useUsernameCheck(value: string, current: string | null) {
  const [state, setState] = useState<{ checking: boolean; result: UsernameAvailability | null }>({ checking: false, result: null });
  useEffect(() => {
    if (!value || value === current) {
      setState({ checking: false, result: null });
      return;
    }
    let alive = true;
    setState((s) => ({ ...s, checking: true }));
    const t = setTimeout(() => {
      api.usernameAvailable(value).then(
        (r) => alive && setState({ checking: false, result: r }),
        () => alive && setState({ checking: false, result: null }),
      );
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [value, current]);
  return state;
}

/**
 * Photo, nom et pseudo. Utilisé à l'inscription (après le PIN) et depuis Profil.
 * La photo est envoyée dès qu'elle est choisie ; nom et pseudo à l'enregistrement.
 */
export function ProfileEditor({ submitLabel, onDone, secondary }: { submitLabel: string; onDone: () => void; secondary?: React.ReactNode }) {
  const { me, reloadMe } = useAuth();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(me?.displayName ?? '');
  const [username, setUsername] = useState(me?.username ?? '');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const check = useUsernameCheck(username, me?.username ?? null);

  // Le profil arrive après le premier rendu (onboarding) : pré-remplir une fois.
  const filled = useRef(false);
  useEffect(() => {
    if (!me || filled.current) return;
    filled.current = true;
    setName(me.displayName ?? '');
    setUsername(me.username ?? '');
  }, [me]);

  const usernameChanged = username !== (me?.username ?? '');
  const usernameOk = !usernameChanged || (username.length >= 3 && check.result?.available === true && check.result.username === username);
  const nameChanged = name.trim() !== (me?.displayName ?? '');
  const canSave = !!username && usernameOk && !check.checking && !busy && !photoBusy;

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    try {
      await api.setAvatar(await squareAvatar(file));
      await reloadMe();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setPhotoBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removePhoto = async () => {
    setPhotoBusy(true);
    try {
      await api.removeAvatar();
      await reloadMe();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setPhotoBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    setNameError(null);
    try {
      if (usernameChanged || nameChanged) {
        await api.updateProfile({
          ...(usernameChanged ? { username } : {}),
          ...(nameChanged ? { displayName: name.trim() || null } : {}),
        });
        await reloadMe();
      }
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DISPLAY_NAME_RESERVED') setNameError(errorMessage(e));
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const status = !usernameChanged ? null : check.checking ? (
    <span className={s.spin} aria-label="Vérification" />
  ) : check.result?.available && check.result.username === username ? (
    <Check className={s.ok} aria-label="Disponible" />
  ) : check.result ? (
    <X className={s.ko} aria-label="Indisponible" />
  ) : null;

  const hint = !usernameChanged
    ? 'Vos proches pourront vous envoyer de l’argent avec ce pseudo, sans connaître votre numéro.'
    : check.result && check.result.username === username
      ? check.result.available
        ? `@${username} est disponible.`
        : (check.result.reason ?? 'Indisponible.')
      : '3 à 20 caractères : lettres, chiffres, « _ » ou « . ».';

  return (
    <div className={s.editor}>
      <div className={s.photoBlock}>
        <button type="button" className={s.photoBtn} onClick={() => fileRef.current?.click()} disabled={photoBusy} aria-label="Choisir une photo de profil">
          <Avatar name={name || (username ? `@${username}` : '')} src={me?.avatarUrl} size={104} />
          <span className={cx(s.camera, photoBusy && s.cameraBusy)} aria-hidden>
            {photoBusy ? <span className={s.spin} /> : <Camera />}
          </span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => pickPhoto(e.target.files?.[0])} />
        {me?.avatarUrl ? (
          <button type="button" className={s.photoLink} onClick={removePhoto} disabled={photoBusy}>
            Retirer la photo
          </button>
        ) : (
          <button type="button" className={s.photoLink} onClick={() => fileRef.current?.click()} disabled={photoBusy}>
            Ajouter une photo
          </button>
        )}
      </div>

      <Input label="Nom affiché" placeholder="Ex. Afi Mensah" value={name} maxLength={40} autoComplete="name" onChange={(e) => (setName(e.target.value), setNameError(null))} error={nameError ?? undefined} />
      <Input
        label="Pseudo"
        placeholder="votrepseudo"
        value={username}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        inputMode="text"
        leading={<AtSign className={s.at} aria-hidden />}
        trailing={status}
        onChange={(e) => {
          setUsername(cleanUsername(e.target.value));
          setError(null);
        }}
        hint={hint}
        error={error ?? (usernameChanged && check.result && check.result.username === username && !check.result.available ? check.result.reason : undefined)}
      />

      <div className={s.actions}>
        <Button size="lg" block loading={busy} disabled={!canSave} onClick={save}>
          {submitLabel}
        </Button>
        {secondary}
      </div>
    </div>
  );
}

/** /profil/modifier */
export function EditProfile() {
  const navigate = useNavigate();
  const toast = useToast();
  return (
    <Page title="Modifier le profil" back="/profil">
      <ProfileEditor
        submitLabel="Enregistrer"
        onDone={() => {
          toast.show('Profil enregistré', 'success');
          navigate('/profil');
        }}
      />
    </Page>
  );
}

/** /bienvenue/profil : juste après la création du PIN. */
export function SetupProfile() {
  const navigate = useNavigate();
  const done = () => navigate('/', { replace: true });
  return (
    <Page>
      <div className={s.setupHead}>
        <h1 className={s.setupTitle}>Votre profil</h1>
        <p className={s.setupSub}>Une photo et un pseudo : vos proches vous reconnaissent et vous envoient de l’argent sans votre numéro.</p>
      </div>
      <ProfileEditor
        submitLabel="Continuer"
        onDone={done}
        secondary={
          <Button variant="ghost" block onClick={done}>
            Plus tard
          </Button>
        }
      />
    </Page>
  );
}
