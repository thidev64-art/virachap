import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { Button, IconTile, ListItem, ListSection, Sheet, Spinner, Switch, useToast } from '../../design-system';
import { Bell, Plus, Share2 } from '../../design-system/icons';
import { disablePush, enablePush, isIos, markPushOffered, type PushState, usePushState } from '../../lib/push';
import s from './notifications.module.css';

/** Bannière façon iOS (aperçu, pas une vraie notification). */
export function NotificationBanner({ title, body, time = 'maintenant', className }: { title: string; body: string; time?: string; className?: string }) {
  return (
    <div className={`${s.banner} ${className ?? ''}`}>
      <img className={s.bannerIcon} src="/icon-192.png" alt="" width={38} height={38} />
      <div className={s.bannerText}>
        <p className={s.bannerTop}>
          <b>{title}</b>
          <span>{time}</span>
        </p>
        <p className={s.bannerBody}>{body}</p>
      </div>
    </div>
  );
}

/** Petit écran verrouillé avec deux notifications empilées. */
export function NotificationPreview() {
  return (
    <div className={s.preview} aria-hidden>
      <p className={s.clock}>9:41</p>
      <div className={s.stack}>
        <NotificationBanner title="Argent reçu" body="Kofi Mensah vous a envoyé 15 000 FCFA sur Flooz." />
        <NotificationBanner className={s.behind} title="Transfert réussi" body="Ama a reçu 5 000 FCFA sur T-Money." time="2 min" />
      </div>
    </div>
  );
}

/**
 * Proposition d'activation, au moment où elle a du sens (pendant un envoi).
 * Le vrai dialogue système ne s'ouvre qu'au toucher de « Activer ».
 */
export function PushPromptSheet({ open, onClose, onEnabled }: { open: boolean; onClose: () => void; onEnabled?: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const close = () => {
    markPushOffered();
    onClose();
  };
  const activate = async () => {
    setBusy(true);
    try {
      const st = await enablePush(api);
      markPushOffered();
      if (st === 'on') {
        toast.show('Notifications activées', 'success');
        onEnabled?.();
      } else if (st === 'denied') toast.show('Notifications refusées. Vous pourrez les autoriser dans Réglages.', 'info');
      onClose();
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={close} locked={busy}>
      <NotificationPreview />
      <h2 className={s.title}>Soyez prévenu dès que l’argent arrive</h2>
      <p className={s.lead}>Une notification à chaque transfert réussi, à chaque argent reçu, et si un envoi n’aboutit pas. Rien d’autre.</p>
      <Button size="lg" block loading={busy} onClick={activate}>
        Activer les notifications
      </Button>
      <Button variant="ghost" block onClick={close} disabled={busy}>
        Plus tard
      </Button>
    </Sheet>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className={s.step}>
      <span className={s.stepNum}>{n}</span>
      <span>{children}</span>
    </li>
  );
}

/** iPhone dans Safari : les notifications n'existent que pour l'appli ajoutée à l'écran d'accueil. */
export function InstallSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Installer ViraChap">
      <p className={s.lead}>Sur iPhone, les notifications fonctionnent une fois ViraChap ajoutée à l’écran d’accueil. Cela prend dix secondes.</p>
      <ol className={s.steps}>
        <Step n={1}>
          Dans Safari, touchez <span className={s.glyph}><Share2 aria-hidden /></span> <b>Partager</b> (dans le menu <b>⋯</b> sur iOS 26).
        </Step>
        <Step n={2}>
          Choisissez <span className={s.glyph}><Plus aria-hidden /></span> <b>Sur l’écran d’accueil</b>, puis <b>Ajouter</b>.
        </Step>
        <Step n={3}>Ouvrez ViraChap depuis l’écran d’accueil et activez les notifications dans Profil.</Step>
      </ol>
      <Button size="lg" block onClick={onClose}>
        J’ai compris
      </Button>
    </Sheet>
  );
}

function DeniedSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ios = isIos();
  return (
    <Sheet open={open} onClose={onClose} title="Notifications bloquées">
      <p className={s.lead}>Vous avez refusé les notifications pour ViraChap. Seul le système peut les réautoriser :</p>
      <ol className={s.steps}>
        {ios ? (
          <>
            <Step n={1}>Ouvrez <b>Réglages</b> › <b>Notifications</b>.</Step>
            <Step n={2}>Touchez <b>ViraChap</b>.</Step>
            <Step n={3}>Activez <b>Autoriser les notifications</b>.</Step>
          </>
        ) : (
          <>
            <Step n={1}>Appui long sur l’icône ViraChap › <b>Infos sur l’appli</b> (ou le cadenas de la barre d’adresse).</Step>
            <Step n={2}>Touchez <b>Notifications</b> (ou <b>Autorisations</b>).</Step>
            <Step n={3}>Autorisez-les, puis revenez ici.</Step>
          </>
        )}
      </ol>
      <Button size="lg" block onClick={onClose}>
        OK
      </Button>
    </Sheet>
  );
}

const SUBTITLE: Record<PushState, string> = {
  loading: '',
  unsupported: 'Non disponibles sur ce navigateur',
  'needs-install': 'Ajoutez d’abord ViraChap à l’écran d’accueil',
  denied: 'Bloquées dans les réglages',
  off: 'Transferts réussis, argent reçu, échecs',
  on: 'Activées sur cet appareil',
};

/** Section « Notifications » du profil. */
export function NotificationsSection() {
  const toast = useToast();
  const [state, setState] = usePushState();
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sheet, setSheet] = useState<'install' | 'denied' | null>(null);

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) {
        const st = await enablePush(api);
        setState(st);
        if (st === 'denied') setSheet('denied');
        else if (st === 'on') toast.show('Notifications activées', 'success');
      } else {
        await disablePush(api);
        setState('off');
      }
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      await api.testPush();
      toast.show('Notification envoyée', 'success');
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setTesting(false);
    }
  };

  const tappable = state === 'needs-install' || state === 'denied';
  const footer =
    state === 'on'
      ? 'Les notifications ne montrent jamais votre solde ni votre PIN.'
      : state === 'needs-install'
        ? 'Sur iPhone, les notifications web demandent iOS 16.4 ou plus récent.'
        : undefined;

  return (
    <ListSection header="Notifications" footer={footer}>
      <ListItem
        leading={<IconTile tone="red" icon={<Bell />} />}
        title="Notifications push"
        subtitle={SUBTITLE[state]}
        onClick={tappable ? () => setSheet(state === 'denied' ? 'denied' : 'install') : undefined}
        chevron={tappable}
        trailing={
          state === 'loading' ? (
            <Spinner size={18} />
          ) : state === 'on' || state === 'off' ? (
            busy ? <Spinner size={18} /> : <Switch label="Notifications push" checked={state === 'on'} onChange={toggle} />
          ) : undefined
        }
      />
      {state === 'on' && (
        <ListItem
          title={<span className={s.tint}>Envoyer une notification de test</span>}
          trailing={testing ? <Spinner size={18} /> : undefined}
          onClick={testing ? undefined : test}
        />
      )}
      <InstallSheet open={sheet === 'install'} onClose={() => setSheet(null)} />
      <DeniedSheet open={sheet === 'denied'} onClose={() => setSheet(null)} />
    </ListSection>
  );
}
