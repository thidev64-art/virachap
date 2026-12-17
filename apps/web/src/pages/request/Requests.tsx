import { useNavigate } from 'react-router';
import { api } from '../../api';
import { Page } from '../../app/Page';
import { Badge, Button, EmptyState, ListGroup, ListSection, ListItem, SkeletonRow } from '../../design-system';
import { HandCoins, LinkIcon, Plus } from '../../design-system/icons';
import { formatAmount, formatPhone, formatRelativeDate } from '../../lib/format';
import { useAsync } from '../../lib/hooks';
import { STATUS_LABEL, STATUS_TONE } from '../../lib/requests';
import s from './request.module.css';

/** Mes demandes « Payez-moi ». */
export function Requests() {
  const navigate = useNavigate();
  const list = useAsync(() => api.listRequests(), []);
  const items = list.data ?? [];
  const open = items.filter((r) => r.status === 'OPEN' || r.status === 'PENDING');
  const done = items.filter((r) => r.status !== 'OPEN' && r.status !== 'PENDING');

  const row = (r: (typeof items)[number]) => (
    <ListItem
      key={r.id}
      leading={
        <span className={s.rowIcon} aria-hidden>
          <LinkIcon />
        </span>
      }
      title={<span className="tabular">{formatAmount(r.amount)}</span>}
      subtitle={
        r.status === 'PAID' && r.payment
          ? `${r.note ? `${r.note} · ` : ''}payée par ${r.payment.payerName || formatPhone(r.payment.payerMsisdn)}`
          : `${r.note ? `${r.note} · ` : ''}${formatRelativeDate(r.createdAt)}`
      }
      trailing={<Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>}
      onClick={() => navigate(`/demander/${r.id}`)}
    />
  );

  return (
    <Page largeTitle="Demandes" back="/recevoir">
      <Button size="lg" block icon={<Plus />} onClick={() => navigate('/demander/nouvelle')} className={s.newBtn}>
        Nouvelle demande
      </Button>
      {list.loading ? (
        <ListGroup>
          {Array.from({ length: 4 }, (_, i) => (
            <SkeletonRow key={i} />
          ))}
        </ListGroup>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<HandCoins />}
          title="Demandez, ils paient"
          description="Créez un lien « Payez-moi » et envoyez-le sur WhatsApp. On vous paie depuis T-Money ou Flooz, même sans ViraChap."
        />
      ) : (
        <>
          {open.length > 0 && <ListSection header="En cours">{open.map(row)}</ListSection>}
          {done.length > 0 && <ListSection header="Terminées">{done.map(row)}</ListSection>}
        </>
      )}
    </Page>
  );
}
