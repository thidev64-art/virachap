import { useState } from 'react';
import { errorMessage } from '../../api';
import {
  adminApi,
  ANNOUNCEMENT_TYPE_LABEL,
  PROMO_STATE_LABEL,
  type Announcement,
  type AnnouncementInput,
  type AnnouncementType,
  type BelowCost,
  type Promo,
  type PromoInput,
  type PromoScope,
} from '../../api/admin';
import { Sheet, Switch, useToast } from '../../design-system';
import { Pills } from './Pills';
import { Megaphone, Pencil, Plus, Ticket, Trash2 } from '../../design-system/icons';
import { cx } from '../../lib/cx';
import { formatAmount, formatNumber, parseAmount } from '../../lib/format';
import s from './admin.module.css';
import { useAdminLive } from './live';
import { BelowCostList, belowCostOf } from './Pricing';
import { formatDateTime, Header, Loading, Panel, Pill, useLoad } from './ui';

const TYPE_TONE: Record<AnnouncementType, 'warning' | 'success' | undefined> = { INFO: undefined, WARNING: 'warning', PROMO: 'success' };
const STATE_TONE: Record<Promo['state'], 'success' | 'warning' | 'danger' | undefined> = { ACTIVE: 'success', INACTIVE: undefined, EXPIRED: 'warning', EXHAUSTED: 'danger' };

/** Valeur d'un <input type="datetime-local"> (heure UTC affichée) ↔ ISO. */
const toLocalInput = (iso: string | null) => (iso ? iso.slice(0, 16) : '');
const fromLocalInput = (v: string) => (v ? `${v}:00.000Z` : null);

export function AdminGrowth() {
  return (
    <>
      <Header title="Annonces & promos" subtitle="Bandeaux affichés dans l’appli et codes de réduction sur les frais. Heures en UTC." />
      <div className={s.grid2Wide}>
        <Announcements />
        <Promos />
      </div>
    </>
  );
}

// ---------- Annonces ----------

function Announcements() {
  const live = useAdminLive();
  const toast = useToast();
  const { data, error, reload } = useLoad(() => adminApi.announcements(), [live.version]);
  const [edit, setEdit] = useState<Announcement | 'new' | null>(null);

  async function toggle(a: Announcement, isActive: boolean) {
    try {
      await adminApi.updateAnnouncement(a.id, { isActive });
      live.bump();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    }
  }
  async function remove(a: Announcement) {
    if (!window.confirm(`Supprimer l’annonce « ${a.title} » ?`)) return;
    try {
      await adminApi.deleteAnnouncement(a.id);
      toast.show('Annonce supprimée', 'success');
      live.bump();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    }
  }

  return (
    <Panel
      title="Annonces"
      hint="Bandeau en haut de l’appli, pendant la période choisie"
      action={
        <button type="button" className={cx(s.pillBtn, s.pillBtnDark, s.pillBtnSm)} onClick={() => setEdit('new')}>
          <Plus /> Nouvelle
        </button>
      }
    >
      {!data ? (
        <Loading error={error} onRetry={reload} />
      ) : data.items.length === 0 ? (
        <p className={s.empty}>Aucune annonce.</p>
      ) : (
        <div className={s.switchList}>
          {data.items.map((a) => (
            <div key={a.id} className={s.switchRow} style={{ alignItems: 'flex-start' }}>
              <span className={s.switchIcon}>
                <Megaphone />
              </span>
              <div className={s.switchText}>
                <strong>
                  {a.title} <Pill tone={TYPE_TONE[a.type]}>{ANNOUNCEMENT_TYPE_LABEL[a.type]}</Pill> {a.live && <Pill tone="success">En ligne</Pill>}
                </strong>
                <span>{a.message}</span>
                <span>{windowLabel(a.startsAt, a.endsAt)}</span>
              </div>
              <div className={s.actions} style={{ alignItems: 'center' }}>
                <button type="button" className={s.iconBtn} aria-label={`Modifier « ${a.title} »`} onClick={() => setEdit(a)}>
                  <Pencil />
                </button>
                <button type="button" className={s.iconBtn} aria-label={`Supprimer « ${a.title} »`} onClick={() => void remove(a)}>
                  <Trash2 />
                </button>
                <Switch label={`Activer « ${a.title} »`} checked={a.isActive} onChange={(v) => void toggle(a, v)} />
              </div>
            </div>
          ))}
        </div>
      )}
      <AnnouncementSheet key={edit === null ? 'none' : edit === 'new' ? 'new' : edit.id} target={edit} onClose={() => setEdit(null)} />
    </Panel>
  );
}

function windowLabel(start: string | null, end: string | null) {
  if (!start && !end) return 'Sans limite de durée';
  if (start && end) return `Du ${formatDateTime(start)} au ${formatDateTime(end)}`;
  return start ? `À partir du ${formatDateTime(start)}` : `Jusqu’au ${formatDateTime(end!)}`;
}

function AnnouncementSheet({ target, onClose }: { target: Announcement | 'new' | null; onClose: () => void }) {
  const live = useAdminLive();
  const toast = useToast();
  const base = target && target !== 'new' ? target : null;
  const [f, setF] = useState<AnnouncementInput>({
    title: base?.title ?? '',
    message: base?.message ?? '',
    type: base?.type ?? 'INFO',
    isActive: base?.isActive ?? true,
    startsAt: base?.startsAt ?? null,
    endsAt: base?.endsAt ?? null,
  });
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      if (base) await adminApi.updateAnnouncement(base.id, f);
      else await adminApi.addAnnouncement(f);
      toast.show(base ? 'Annonce modifiée' : 'Annonce créée', 'success');
      live.bump();
      onClose();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={target !== null} onClose={onClose} title={base ? 'Modifier l’annonce' : 'Nouvelle annonce'} locked={busy}>
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Pills<AnnouncementType>
          label="Type"
          value={f.type}
          onChange={(type) => setF({ ...f, type })}
          options={(['INFO', 'WARNING', 'PROMO'] as const).map((v) => ({ value: v, label: ANNOUNCEMENT_TYPE_LABEL[v] }))}
        />
        <label className={s.fieldLabel}>
          Titre
          <input className={s.field} required maxLength={80} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </label>
        <label className={s.fieldLabel}>
          Message
          <textarea className={s.field} required maxLength={500} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />
        </label>
        <div className={s.formRow}>
          <label className={s.fieldLabel}>
            Début (UTC) <span className={s.fieldHint}>facultatif</span>
            <input className={s.field} type="datetime-local" value={toLocalInput(f.startsAt)} onChange={(e) => setF({ ...f, startsAt: fromLocalInput(e.target.value) })} />
          </label>
          <label className={s.fieldLabel}>
            Fin (UTC) <span className={s.fieldHint}>facultatif</span>
            <input className={s.field} type="datetime-local" value={toLocalInput(f.endsAt)} onChange={(e) => setF({ ...f, endsAt: fromLocalInput(e.target.value) })} />
          </label>
        </div>
        <div className={s.switchRow} style={{ padding: '4px 0' }}>
          <span className={s.switchText}>
            <strong>Active</strong>
            <span>Désactivée, l’annonce reste enregistrée mais n’est pas affichée.</span>
          </span>
          <Switch label="Annonce active" checked={f.isActive} onChange={(isActive) => setF({ ...f, isActive })} />
        </div>
        <div className={s.btnRow}>
          <button type="submit" className={cx(s.pillBtn, s.pillBtnDark)} disabled={busy}>
            {busy ? 'Enregistrement…' : base ? 'Enregistrer' : 'Créer l’annonce'}
          </button>
          <button type="button" className={s.pillBtn} onClick={onClose}>
            Annuler
          </button>
        </div>
      </form>
    </Sheet>
  );
}

// ---------- Codes promo ----------

function Promos() {
  const live = useAdminLive();
  const toast = useToast();
  const { data, error, reload } = useLoad(() => adminApi.promos(), [live.version]);
  const [edit, setEdit] = useState<Promo | 'new' | null>(null);

  async function toggle(p: Promo, isActive: boolean) {
    try {
      await adminApi.updatePromo(p.id, { isActive });
      live.bump();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    }
  }
  async function remove(p: Promo) {
    const msg = p.usedCount > 0 ? `Le code ${p.code} a déjà servi : il sera désactivé (l’historique est conservé). Continuer ?` : `Supprimer le code ${p.code} ?`;
    if (!window.confirm(msg)) return;
    try {
      const r = await adminApi.deletePromo(p.id);
      toast.show(r.deleted ? 'Code supprimé' : 'Code désactivé', 'success');
      live.bump();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    }
  }

  return (
    <Panel
      title="Codes promo"
      hint="Réduction sur les frais · 1 utilisation par client"
      action={
        <button type="button" className={cx(s.pillBtn, s.pillBtnDark, s.pillBtnSm)} onClick={() => setEdit('new')}>
          <Plus /> Nouveau
        </button>
      }
    >
      {!data ? (
        <Loading error={error} onRetry={reload} />
      ) : data.items.length === 0 ? (
        <p className={s.empty}>Aucun code promo.</p>
      ) : (
        <div className={s.switchList}>
          {data.items.map((p) => (
            <div key={p.id} className={s.switchRow} style={{ alignItems: 'flex-start' }}>
              <span className={s.switchIcon}>
                <Ticket />
              </span>
              <div className={s.switchText}>
                <strong>
                  <span className={s.promoCode}>{p.code}</span> −{p.discountPercent} % <Pill tone={STATE_TONE[p.state]}>{PROMO_STATE_LABEL[p.state]}</Pill>{' '}
                  {p.belowCost.length > 0 && <Pill tone="warning">Sous le coût</Pill>}
                </strong>
                <span>
                  {p.appliesTo === 'ALL' ? 'Toutes opérations' : 'Envois internes uniquement'} · {formatNumber(p.usedCount)}
                  {p.maxUses !== null ? ` / ${formatNumber(p.maxUses)}` : ''} utilisation(s) · {formatAmount(p.totalDiscount)} offerts
                </span>
                <span>{p.expiresAt ? `Expire le ${formatDateTime(p.expiresAt)}` : 'Sans date d’expiration'}</span>
              </div>
              <div className={s.actions} style={{ alignItems: 'center' }}>
                <button type="button" className={s.iconBtn} aria-label={`Modifier ${p.code}`} onClick={() => setEdit(p)}>
                  <Pencil />
                </button>
                <button type="button" className={s.iconBtn} aria-label={`Supprimer ${p.code}`} onClick={() => void remove(p)}>
                  <Trash2 />
                </button>
                <Switch label={`Activer ${p.code}`} checked={p.isActive} onChange={(v) => void toggle(p, v)} />
              </div>
            </div>
          ))}
        </div>
      )}
      <PromoSheet key={edit === null ? 'none' : edit === 'new' ? 'new' : edit.id} target={edit} onClose={() => setEdit(null)} />
    </Panel>
  );
}

function PromoSheet({ target, onClose }: { target: Promo | 'new' | null; onClose: () => void }) {
  const live = useAdminLive();
  const toast = useToast();
  const base = target && target !== 'new' ? target : null;
  const [code, setCode] = useState(base?.code ?? '');
  const [percent, setPercent] = useState(String(base?.discountPercent ?? 20));
  const [scope, setScope] = useState<PromoScope>(base?.appliesTo ?? 'ALL');
  const [maxUses, setMaxUses] = useState(base?.maxUses ? String(base.maxUses) : '');
  const [expiresAt, setExpiresAt] = useState(toLocalInput(base?.expiresAt ?? null));
  const [isActive, setIsActive] = useState(base?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState<BelowCost[] | null>(null);

  async function submit(confirmBelowCost = false) {
    setBusy(true);
    const input: PromoInput = {
      code: code.trim().toUpperCase(),
      discountPercent: Math.min(100, Math.max(1, parseAmount(percent))),
      appliesTo: scope,
      maxUses: maxUses ? parseAmount(maxUses) : null,
      expiresAt: fromLocalInput(expiresAt),
      isActive,
      confirmBelowCost: confirmBelowCost || undefined,
    };
    try {
      if (base) {
        const { code: _code, ...rest } = input;
        void _code;
        await adminApi.updatePromo(base.id, rest);
      } else await adminApi.addPromo(input);
      toast.show(base ? 'Code modifié' : `Code ${input.code} créé`, 'success');
      live.bump();
      onClose();
    } catch (e) {
      const below = belowCostOf(e);
      if (below) setWarn(below);
      else toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={target !== null} onClose={onClose} title={base ? `Modifier ${base.code}` : 'Nouveau code promo'} locked={busy}>
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className={s.fieldLabel}>
          Code <span className={s.fieldHint}>lettres, chiffres, tiret · 3 à 32 caractères</span>
          <input
            className={cx(s.field, s.promoCode)}
            required
            disabled={!!base}
            pattern="[A-Za-z0-9_\-]{3,32}"
            maxLength={32}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s/g, ''))}
            placeholder="BIENVENUE"
          />
        </label>
        <div className={s.formRow}>
          <label className={s.fieldLabel}>
            Réduction sur les frais (%)
            <input className={s.field} required inputMode="numeric" value={percent} onChange={(e) => { setPercent(e.target.value.replace(/\D/g, '').slice(0, 3)); setWarn(null); }} />
          </label>
          <label className={s.fieldLabel}>
            Utilisations max <span className={s.fieldHint}>vide = illimité</span>
            <input className={s.field} inputMode="numeric" value={maxUses} onChange={(e) => setMaxUses(e.target.value.replace(/\D/g, ''))} />
          </label>
        </div>
        <div className={s.fieldLabel}>
          S’applique à
          <Pills<PromoScope>
            label="S’applique à"
            value={scope}
            onChange={(v) => {
              setScope(v);
              setWarn(null);
            }}
            options={[
              { value: 'ALL', label: 'Toutes opérations' },
              { value: 'INTERNAL_TRANSFER', label: 'Envois internes' },
            ]}
          />
        </div>
        <label className={s.fieldLabel}>
          Expiration (UTC) <span className={s.fieldHint}>facultatif</span>
          <input className={s.field} type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
        </label>
        <div className={s.switchRow} style={{ padding: '4px 0' }}>
          <span className={s.switchText}>
            <strong>Actif</strong>
            <span>Un code désactivé est refusé à la saisie.</span>
          </span>
          <Switch label="Code actif" checked={isActive} onChange={setIsActive} />
        </div>
        {warn && (
          <div className={s.warnBox} role="alert">
            <strong>Avec cette réduction, ViraChap perd de l’argent sur :</strong>
            <BelowCostList items={warn} />
          </div>
        )}
        <div className={s.btnRow}>
          {warn ? (
            <button type="button" className={cx(s.pillBtn, s.pillBtnDanger)} disabled={busy} onClick={() => void submit(true)}>
              {busy ? 'Enregistrement…' : 'Confirmer quand même'}
            </button>
          ) : (
            <button type="submit" className={cx(s.pillBtn, s.pillBtnDark)} disabled={busy}>
              {busy ? 'Enregistrement…' : base ? 'Enregistrer' : 'Créer le code'}
            </button>
          )}
          <button type="button" className={s.pillBtn} onClick={onClose}>
            Annuler
          </button>
        </div>
      </form>
    </Sheet>
  );
}
