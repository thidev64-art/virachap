import { useState } from 'react';
import { api, errorMessage, type RecipientCheck, type ReportReason } from '../../api';
import { Avatar, Button, Sheet, Skeleton } from '../../design-system';
import { CircleCheck, Flag, SealCheck, ShieldAlert, TriangleAlert } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { formatRelativeDate } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { memberSince, OPERATOR_MENUS, REASON_LABEL } from '../../lib/trust';
import s from './trust.module.css';

const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;

/** Ce que l'on sait du numéro, juste avant d'y envoyer de l'argent. */
export function TrustCard({ check, loading, compact }: { check: RecipientCheck | null; loading: boolean; compact?: boolean }) {
  if (loading) return <Skeleton height={compact ? 44 : 64} radius={16} />;
  if (!check || check.self) return null;

  const flagged = check.reports > 0 && (
    <div className={cx(s.card, s.danger)} role="alert">
      <ShieldAlert aria-hidden className={s.icon} />
      <div className={s.body}>
        <p className={s.title}>Numéro signalé par {plural(check.reports, 'utilisateur')}</p>
        <p className={s.text}>
          Motif le plus fréquent : {REASON_LABEL[check.reportReasons[0] ?? 'OTHER'].toLowerCase()}. N’envoyez rien si quelqu’un vous presse ou vous
          promet un gain.
        </p>
      </div>
    </div>
  );

  if (check.user) {
    const name = check.user.displayName || (check.user.username ? `@${check.user.username}` : 'Utilisateur ViraChap');
    return (
      <>
        {flagged}
        <div className={cx(s.card, s.verified)}>
          <Avatar name={name} src={check.user.avatarUrl} size={compact ? 36 : 44} />
          <div className={s.body}>
            <p className={s.title}>
              {name} <SealCheck aria-label="vérifié" className={s.seal} />
            </p>
            <p className={s.text}>
              Utilisateur ViraChap · numéro vérifié par SMS
              {!compact && <> · {memberSince(check.user.memberSince)}</>}
            </p>
            {!check.known && !compact && <p className={s.hint}>Premier envoi vers ce numéro. Le nom est choisi par la personne : assurez-vous que c’est bien elle.</p>}
          </div>
        </div>
      </>
    );
  }

  if (check.known) {
    return (
      <>
        {flagged}
        {!flagged && (
          <div className={cx(s.card, s.known)}>
            <CircleCheck aria-hidden className={s.icon} />
            <p className={s.text}>
              {check.sentCount > 0
                ? `Déjà payé ${check.sentCount} fois${check.lastSentAt ? ` · dernier envoi ${formatRelativeDate(check.lastSentAt).toLowerCase()}` : ''}`
                : 'Dans vos favoris'}
            </p>
          </div>
        )}
      </>
    );
  }

  return (
    flagged || (
      <div className={cx(s.card, s.fresh)}>
        <TriangleAlert aria-hidden className={s.icon} />
        <div className={s.body}>
          <p className={s.title}>Nouveau destinataire</p>
          {!compact && (
            <p className={s.text}>Vous n’avez jamais envoyé d’argent à ce numéro. Vérifiez-le chiffre par chiffre avec la personne : un envoi ne s’annule pas.</p>
          )}
        </div>
      </div>
    )
  );
}

type Motive = 'REFUND' | 'ASKED' | 'NORMAL';

/**
 * « Pourquoi envoyez-vous cet argent ? » : posé avant un premier envoi vers un numéro inconnu ou signalé.
 * Les deux arnaques les plus courantes ont leur réponse : le faux « je me suis trompé » et le faux agent.
 */
export function ScamCheckSheet({ open, check, onContinue, onClose }: { open: boolean; check: RecipientCheck | null; onContinue: () => void; onClose: () => void }) {
  const [motive, setMotive] = useState<Motive | null>(null);
  const close = () => {
    setMotive(null);
    onClose();
  };
  const go = () => {
    setMotive(null);
    onContinue();
  };

  return (
    <Sheet open={open} onClose={close} title={motive && motive !== 'NORMAL' ? undefined : 'Avant d’envoyer'}>
      {!motive && (
        <div className={s.sheet}>
          {check && check.reports > 0 && (
            <p className={s.sheetAlert}>
              <ShieldAlert aria-hidden /> Ce numéro a été signalé par {plural(check.reports, 'utilisateur')}.
            </p>
          )}
          <p className={s.question}>Pourquoi envoyez-vous cet argent ?</p>
          <div className={s.options}>
            <button type="button" className={s.option} onClick={() => (haptic('light'), setMotive('REFUND'))}>
              Quelqu’un dit m’avoir envoyé de l’argent par erreur et me demande de le renvoyer
            </button>
            <button type="button" className={s.option} onClick={() => (haptic('light'), setMotive('ASKED'))}>
              Un agent, le service client ou un « gain » me demande de payer
            </button>
            <button type="button" className={s.option} onClick={() => (haptic('light'), go())}>
              Je paie une personne que je connais, ou un achat
            </button>
          </div>
        </div>
      )}

      {motive === 'REFUND' && (
        <div className={s.sheet}>
          <div className={s.stopIcon}>
            <TriangleAlert aria-hidden />
          </div>
          <p className={s.stopTitle}>Vérifiez d’abord votre vrai solde</p>
          <p className={s.stopText}>
            C’est l’arnaque la plus courante : un faux SMS de dépôt, puis un appel pour « récupérer » l’argent. Un SMS peut être imité. Seul le
            solde affiché par votre opérateur fait foi.
          </p>
          <div className={s.codes}>
            {OPERATOR_MENUS.map((m) => (
              <a key={m.code} className={s.code} href={`tel:${encodeURIComponent(m.code)}`}>
                <span>{m.label}</span>
                <b>{m.code}</b>
              </a>
            ))}
          </div>
          <p className={s.stopText}>Si l’argent n’apparaît pas dans votre solde, ne renvoyez rien. Une vraie erreur se règle auprès de l’opérateur.</p>
          <Button size="lg" block onClick={close}>
            Ne pas envoyer
          </Button>
          <button type="button" className={s.continue} onClick={go}>
            J’ai vérifié mon solde, continuer
          </button>
        </div>
      )}

      {motive === 'ASKED' && (
        <div className={s.sheet}>
          <div className={s.stopIcon}>
            <ShieldAlert aria-hidden />
          </div>
          <p className={s.stopTitle}>C’est presque toujours une arnaque</p>
          <p className={s.stopText}>
            Moov, Yas et ViraChap ne vous demandent jamais d’envoyer de l’argent pour débloquer un compte, recevoir un gain ou un remboursement, et
            ne vous demandent jamais votre code PIN.
          </p>
          <p className={s.stopText}>Raccrochez et appelez vous-même le service client officiel de votre opérateur.</p>
          <Button size="lg" block onClick={close}>
            Ne pas envoyer
          </Button>
          <button type="button" className={s.continue} onClick={go}>
            Je comprends le risque, continuer
          </button>
        </div>
      )}
    </Sheet>
  );
}

/** Signaler (ou retirer son signalement) un numéro à qui l'on a déjà envoyé de l'argent. */
export function ReportNumber({ check, onChange }: { check: RecipientCheck; onChange: (c: RecipientCheck) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (check.self || (!check.canReport && !check.myReport)) return null;

  const run = async (fn: () => Promise<RecipientCheck>) => {
    setBusy(true);
    setError(null);
    try {
      onChange(await fn());
      haptic('success');
      setOpen(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className={cx(s.reportBtn, check.myReport && s.reported)} onClick={() => (setReason(check.myReport), setError(null), setOpen(true))}>
        <Flag aria-hidden />
        {check.myReport ? 'Vous avez signalé ce numéro' : 'Signaler ce numéro'}
      </button>
      <Sheet open={open} onClose={() => !busy && setOpen(false)} locked={busy} title={check.myReport ? 'Votre signalement' : 'Signaler ce numéro'}>
        <div className={s.sheet}>
          <p className={s.stopText}>
            Votre signalement reste anonyme. Les autres utilisateurs seront prévenus quand plusieurs personnes auront signalé ce numéro.
          </p>
          <div className={s.options} role="radiogroup">
            {(Object.keys(REASON_LABEL) as ReportReason[]).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={reason === r} className={cx(s.option, reason === r && s.optionOn)} onClick={() => setReason(r)}>
                {REASON_LABEL[r]}
              </button>
            ))}
          </div>
          {error && <p className={s.error}>{error}</p>}
          <Button size="lg" block variant="danger" loading={busy} disabled={!reason || reason === check.myReport} onClick={() => run(() => api.reportNumber(check.msisdn, reason!))}>
            {check.myReport ? 'Modifier le motif' : 'Signaler'}
          </Button>
          {check.myReport && (
            <button type="button" className={s.continue} disabled={busy} onClick={() => run(() => api.withdrawReport(check.msisdn))}>
              Retirer mon signalement
            </button>
          )}
        </div>
      </Sheet>
    </>
  );
}
