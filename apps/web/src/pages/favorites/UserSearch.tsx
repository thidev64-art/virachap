import { useEffect, useState } from 'react';
import { api, ApiError, errorMessage, type UserLookup } from '../../api';
import { Avatar, Input, NetworkBadge } from '../../design-system';
import { AtSign, Check } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import s from './favorites.module.css';

export const cleanHandle = (v: string) =>
  v
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_.]/g, '')
    .slice(0, 20);

/** Recherche d'un utilisateur par pseudo, 350 ms après la dernière frappe. */
export function useUserLookup(handle: string) {
  const [state, setState] = useState<{ loading: boolean; user: UserLookup | null; error: string | null }>({ loading: false, user: null, error: null });
  useEffect(() => {
    if (handle.length < 3) {
      setState({ loading: false, user: null, error: null });
      return;
    }
    let alive = true;
    setState({ loading: true, user: null, error: null });
    const t = setTimeout(() => {
      api.lookupUser(handle).then(
        (user) => alive && setState({ loading: false, user, error: null }),
        (e) =>
          alive &&
          setState({
            loading: false,
            user: null,
            error: e instanceof ApiError && e.code === 'USER_NOT_FOUND' ? `Aucun utilisateur @${handle}` : errorMessage(e),
          }),
      );
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [handle]);
  return state;
}

/** Carte d'un utilisateur trouvé (photo, nom, @pseudo, réseaux où il reçoit). */
export function UserCard({ user, selected, onClick }: { user: UserLookup; selected?: boolean; onClick?: () => void }) {
  const content = (
    <>
      <Avatar name={user.displayName || `@${user.username}`} src={user.avatarUrl} size={48} />
      <span className={s.userText}>
        <span className={s.userName}>{user.displayName || `@${user.username}`}</span>
        <span className={s.userHandle}>@{user.username}</span>
      </span>
      <span className={s.userNets}>
        {user.networks.map((n) => (
          <NetworkBadge key={n} network={n} size="sm" variant="soft" />
        ))}
      </span>
      {selected && <Check className={s.userCheck} aria-hidden />}
    </>
  );
  return onClick ? (
    <button type="button" className={cx(s.userCard, selected && s.userCardOn)} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={cx(s.userCard, selected && s.userCardOn)}>{content}</div>
  );
}

/** Champ « @pseudo » + résultat. */
export function UserSearch({
  value,
  onChange,
  onPick,
  selected,
  label = 'Pseudo du destinataire',
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onPick?: (u: UserLookup) => void;
  selected?: boolean;
  label?: string;
  autoFocus?: boolean;
}) {
  const { loading, user, error } = useUserLookup(value);
  useEffect(() => {
    if (user && !user.isMe) onPick?.(user);
    // onPick est volontairement hors dépendances : on ne notifie qu'à chaque nouveau résultat.
  }, [user]);
  return (
    <div className={s.search}>
      <Input
        label={label}
        placeholder="pseudo"
        value={value}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        leading={<AtSign className={s.at} aria-hidden />}
        onChange={(e) => onChange(cleanHandle(e.target.value))}
        hint={value.length > 0 && value.length < 3 ? 'Au moins 3 caractères' : undefined}
        error={error ?? (user?.isMe ? 'C’est votre propre pseudo.' : undefined)}
      />
      {loading && <div className={s.userSkeleton} aria-label="Recherche" />}
      {user && !user.isMe && <UserCard user={user} selected={selected} />}
      {user && !user.isMe && user.networks.length === 0 && <p className={s.note}>Cet utilisateur n’a encore lié aucun numéro.</p>}
    </div>
  );
}
