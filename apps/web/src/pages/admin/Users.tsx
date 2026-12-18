import { useEffect, useState } from 'react';
import { errorMessage } from '../../api';
import { adminApi, type AdminUser } from '../../api/admin';
import { Button, Input, Sheet, useToast } from '../../design-system';
import { Snowflake } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { useDebounced } from '../../lib/hooks';
import { formatAmount, formatNumber, formatPhone } from '../../lib/format';
import s from './admin.module.css';
import { useAdminLive } from './live';
import { formatDate, Header, Loading, Money, Pager, Panel, Pill, useLoad } from './ui';

export type FreezeTarget = Pick<AdminUser, 'id' | 'phone' | 'displayName' | 'balance' | 'status'>;

export function AdminUsers() {
  const live = useAdminLive();
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 350);
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<FreezeTarget | null>(null);
  useEffect(() => setPage(1), [query]);
  const { data, error, reload, loading } = useLoad(() => adminApi.users(query, page), [query, page, live.version]);

  return (
    <>
      <Header title="Utilisateurs" subtitle="Soldes ViraChap, activité, gel du portefeuille en cas de fraude ou d’erreur." />
      <Panel>
        <div className={s.toolbar} style={{ marginBottom: 14 }}>
          <input className={s.search} type="search" placeholder="Téléphone, nom ou @pseudo" aria-label="Rechercher un utilisateur" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {!data ? (
          <Loading error={error} onRetry={reload} />
        ) : data.users.length === 0 ? (
          <p className={s.empty}>Aucun utilisateur trouvé.</p>
        ) : (
          <>
            <div className={s.tableWrap} style={{ opacity: loading ? 0.6 : 1 }}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Utilisateur</th>
                    <th>Inscription</th>
                    <th className={s.right}>Solde ViraChap</th>
                    <th className={s.right}>Transactions</th>
                    <th className={s.right}>Volume</th>
                    <th>Statut</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.users.map((u) => (
                    <tr
                      key={u.id}
                      className={cx(s.clickRow, u.status === 'frozen' && s.rowDanger)}
                      tabIndex={0}
                      onClick={() => live.openDrawer({ kind: 'user', user: u })}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          live.openDrawer({ kind: 'user', user: u });
                        }
                      }}
                    >
                      <td>
                        <strong>{u.displayName ?? '—'}</strong> {u.role === 'ADMIN' && <Pill>Admin</Pill>}
                        <div className={cx(s.muted, s.num)}>
                          {formatPhone(u.phone)}
                          {u.username && ` · @${u.username}`}
                        </div>
                      </td>
                      <td className={s.num}>{formatDate(u.createdAt)}</td>
                      <td className={s.right}>
                        <Money value={u.balance} />
                      </td>
                      <td className={cx(s.right, s.num)}>{formatNumber(u.txCount)}</td>
                      <td className={s.right}>
                        <Money value={u.volume} />
                      </td>
                      <td>{u.status === 'frozen' ? <Pill tone="danger" icon={<Snowflake />}>Gelé</Pill> : <Pill tone="success">Actif</Pill>}</td>
                      <td className={s.actions}>
                        <Button size="sm" variant={u.status === 'frozen' ? 'secondary' : 'ghost'} onClick={(e) => {
                            e.stopPropagation();
                            setTarget(u);
                          }}
                        >
                          {u.status === 'frozen' ? 'Dégeler' : 'Geler'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} total={data.total} limit={data.limit} onPage={setPage} />
          </>
        )}
      </Panel>
      <FreezeSheet key={target?.id ?? 'none'} user={target} onClose={() => setTarget(null)} onDone={live.bump} />
    </>
  );
}

export function FreezeSheet({ user, onClose, onDone }: { user: FreezeTarget | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const freezing = user?.status !== 'frozen';

  async function submit() {
    if (!user) return;
    setBusy(true);
    try {
      await adminApi.setUserStatus(user.id, freezing ? 'frozen' : 'active', reason.trim() || undefined);
      toast.show(freezing ? 'Portefeuille gelé' : 'Portefeuille dégelé', 'success');
      onClose();
      onDone();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={!!user} onClose={onClose} title={freezing ? 'Geler ce portefeuille ?' : 'Dégeler ce portefeuille ?'} locked={busy}>
      {user && (
        <form
          className={s.form}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p style={{ margin: 0 }}>
            {user.displayName ?? formatPhone(user.phone)} — solde {formatAmount(user.balance)}.{' '}
            {freezing
              ? 'Gelé : plus de recharge, d’envoi ni de retrait, et le compte ne peut plus recevoir d’envoi interne. Les opérations déjà en cours se terminent. Le Pont Direct n’est pas concerné.'
              : 'Le portefeuille redevient utilisable normalement.'}
          </p>
          <Input label="Motif (inscrit au journal d’audit)" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder={freezing ? 'Ex. fraude signalée' : 'Ex. vérification terminée'} />
          <Button type="submit" block variant={freezing ? 'danger' : 'primary'} loading={busy}>
            {freezing ? 'Geler' : 'Dégeler'}
          </Button>
          <Button type="button" variant="ghost" block onClick={onClose} disabled={busy}>
            Annuler
          </Button>
        </form>
      )}
    </Sheet>
  );
}
