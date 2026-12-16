import { useState, type ReactNode } from 'react';
import { ArrowUpRight, Bell, Inbox, KeyRound, Plus, QrCode as QrIcon, Send } from '../../design-system/icons';
import type { Transfer, Wallet } from '../../api';
import { Page } from '../../app/Page';
import { TABS } from '../../app/AppShell';
import {
  AmountDisplay,
  Avatar,
  Badge,
  BrandMark,
  Button,
  Card,
  EmptyState,
  IconButton,
  Input,
  LiquidTabBar,
  GlassWallet,
  IconTile,
  ListGroup,
  ListItem,
  ListSection,
  Switch,
  NetworkBadge,
  NetworkSwitcher,
  NumericKeypad,
  OtpInput,
  PhoneInput,
  PinPad,
  QrCode,
  SegmentedControl,
  Sheet,
  Skeleton,
  SkeletonRow,
  StatusTimeline,
  TransactionRow,
  WalletPocket,
  Wordmark,
  colorTokens,
  radiusTokens,
  shadowTokens,
  spacingTokens,
  typeScale,
  useToast,
} from '../../design-system';
import { applyAmountKey } from '../../lib/keypad';
import type { Network } from '../../lib/network';
import { buildTimeline } from '../../lib/status';
import { InstallSheet, NotificationPreview, PushPromptSheet } from '../profile/Notifications';
import s from './design.module.css';

const WALLETS: Wallet[] = [
  { id: 'w1', network: 'TMONEY', msisdn: '+22890112233', label: 'Principal' },
  { id: 'w2', network: 'FLOOZ', msisdn: '+22897445566', label: 'Perso' },
];

const now = new Date().toISOString();
const MINE = new Set(['+22890112233', '+22897445566']);
const SAMPLE: Transfer[] = [
  { id: 'a1b2c3d4-0001', type: 'P2P', status: 'COMPLETED', amount: 15000, fee: 150, total: 15150, receive: 15000, currency: 'XOF', from: 'TMONEY', to: 'FLOOZ', sourceMsisdn: '+22890112233', recipientMsisdn: '+22898123456', merchant: null, paymentUrl: null, failureReason: null, needsReview: false, createdAt: now, updatedAt: now },
  { id: 'a1b2c3d4-0002', type: 'P2P', status: 'COMPLETED', amount: 25000, fee: 0, total: 25000, receive: 25000, currency: 'XOF', from: 'FLOOZ', to: 'TMONEY', sourceMsisdn: '+22897001122', recipientMsisdn: '+22890112233', merchant: null, paymentUrl: null, failureReason: null, needsReview: false, createdAt: now, updatedAt: now },
  { id: 'a1b2c3d4-0003', type: 'P2P', status: 'PAYOUT_PENDING', amount: 5000, fee: 50, total: 5050, receive: 5000, currency: 'XOF', from: 'FLOOZ', to: 'TMONEY', sourceMsisdn: '+22897445566', recipientMsisdn: '+22891234567', merchant: null, paymentUrl: null, failureReason: null, needsReview: false, createdAt: now, updatedAt: now },
  { id: 'a1b2c3d4-0004', type: 'MERCHANT', status: 'REFUNDED', amount: 3500, fee: 0, total: 3500, receive: 3500, currency: 'XOF', from: 'TMONEY', to: 'FLOOZ', sourceMsisdn: '+22890112233', recipientMsisdn: '+22896000101', merchant: { id: 'm1', name: 'Boutique Chez Ama' }, paymentUrl: null, failureReason: null, needsReview: false, createdAt: now, updatedAt: now },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={s.section}>
      <h2 className={s.h2}>{title}</h2>
      {children}
    </section>
  );
}

export function DesignSystem() {
  const toast = useToast();
  const [hidden, setHidden] = useState(false);
  const [from, setFrom] = useState<Network>('TMONEY');
  const [amount, setAmount] = useState('12500');
  const [phone, setPhone] = useState('97');
  const [otp, setOtp] = useState('12');
  const [seg, setSeg] = useState<'a' | 'b' | 'c'>('a');
  const [sheet, setSheet] = useState(false);
  const [pushSheet, setPushSheet] = useState<'prompt' | 'install' | null>(null);
  const [tab, setTab] = useState('home');
  const [loading, setLoading] = useState(false);
  const [notif, setNotif] = useState(true);

  return (
    <Page title="Design system" back="/profil">
      <p className={s.intro}>
        Guide de style vivant de <b>ViraChap</b> : tokens et composants utilisés par l’application. Basculez le thème depuis le profil pour voir le mode sombre.
      </p>

      <Section title="Marque et logo">
        <div className={s.row}>
          <BrandMark size={72} elevated />
          <BrandMark size={48} elevated />
          <BrandMark size={32} />
          <BrandMark size={48} variant="vector" />
        </div>
        <div className={s.row}>
          <Wordmark size="lg" />
          <Wordmark size="md" />
          <Wordmark size="sm" />
        </div>
      </Section>

      <Section title="Couleurs">
        {Object.entries(colorTokens).map(([group, vars]) => (
          <div key={group} className={s.swatchGroup}>
            <p className={s.caption}>{group}</p>
            <div className={s.swatches}>
              {vars.map((v) => (
                <div key={v} className={s.swatch}>
                  <span style={{ background: `var(${v})` }} />
                  <code>{v.replace('--c-', '')}</code>
                </div>
              ))}
            </div>
          </div>
        ))}
      </Section>

      <Section title="Typographie">
        {typeScale.map(([v, label]) => (
          <p key={v} style={{ fontSize: `var(${v})`, fontWeight: 800, letterSpacing: '-0.03em', lineHeight: 1.1 }}>
            {label}
          </p>
        ))}
        <p className={s.caption}>Plus Jakarta Sans · chiffres tabulaires pour les montants</p>
      </Section>

      <Section title="Espacements, rayons, ombres">
        <div className={s.scale}>
          {spacingTokens.map((v) => (
            <span key={v} title={v} style={{ width: `var(${v})`, height: `var(${v})` }} />
          ))}
        </div>
        <div className={s.radii}>
          {radiusTokens.map((v) => (
            <span key={v} style={{ borderRadius: `var(${v})` }}>
              {v.replace('--r-', '')}
            </span>
          ))}
        </div>
        <div className={s.radii}>
          {shadowTokens.map((v) => (
            <span key={v} style={{ boxShadow: `var(${v})`, borderRadius: 18 }}>
              {v.replace('--', '')}
            </span>
          ))}
        </div>
      </Section>

      <Section title="Boutons">
        <div className={s.row}>
          <Button>Primaire</Button>
          <Button variant="secondary">Secondaire</Button>
          <Button variant="ghost">Fantôme</Button>
          <Button variant="pill">Pilule</Button>
          <Button variant="accent">Accent</Button>
          <Button variant="danger">Danger</Button>
        </div>
        <div className={s.row}>
          <Button size="sm" icon={<Plus />}>
            Petit
          </Button>
          <Button size="lg" icon={<ArrowUpRight />}>
            Grand
          </Button>
          <Button loading={loading} onClick={() => { setLoading(true); setTimeout(() => setLoading(false), 1500); }}>
            Chargement
          </Button>
          <Button disabled>Désactivé</Button>
        </div>
        <div className={s.row}>
          <IconButton label="Envoyer" icon={<Send />} variant="ink" />
          <IconButton label="Notifications" icon={<Bell />} />
          <IconButton label="QR" icon={<QrIcon />} variant="accent" />
          <IconButton label="Ajouter" icon={<Plus />} variant="ghost" />
          <IconButton label="Recevoir" icon={<QrIcon />} showLabel />
        </div>
      </Section>

      <Section title="Badges et avatars">
        <div className={s.row}>
          <Badge>Neutre</Badge>
          <Badge tone="success">Terminé</Badge>
          <Badge tone="warning">En cours</Badge>
          <Badge tone="danger">Échec</Badge>
          <Badge tone="accent">Nouveau</Badge>
          <Badge tone="ink">Bêta</Badge>
        </div>
        <div className={s.row}>
          <NetworkBadge network="TMONEY" />
          <NetworkBadge network="FLOOZ" />
          <NetworkBadge network="TMONEY" variant="soft" withBrand />
          <NetworkBadge network="FLOOZ" variant="soft" size="sm" />
        </div>
        <div className={s.row}>
          <Avatar name="Afi Mensah" network="FLOOZ" />
          <Avatar name="Yao Kodjo" network="TMONEY" />
          <Avatar name="Ama Lawson" size={56} ring />
          <Avatar name="+228 90 00 00 00" />
          <Skeleton circle height={44} />
        </div>
      </Section>

      <Section title="GlassWallet (accueil)">
        <GlassWallet wallets={WALLETS} label="Envoyé en décembre" amount={hidden ? '••••' : '125 000'} hidden={hidden} onToggleHidden={() => setHidden(!hidden)} onPrimary={() => undefined} onSecondary={() => undefined} />
      </Section>

      <Section title="WalletPocket">
        <WalletPocket
          wallets={WALLETS}
          total={245000}
          totalLabel="Transféré ce mois"
          hidden={hidden}
          onToggleHidden={() => setHidden(!hidden)}
          onWalletClick={(w) => toast.show(`Carte ${w.label}`)}
        />
      </Section>

      <Section title="NetworkSwitcher">
        <NetworkSwitcher from={from} onSwap={setFrom} fromDetail={<span>•• •• 22 33</span>} toDetail={<span>98 12 34 56</span>} />
      </Section>

      <Section title="Montants et clavier">
        <Card className={s.center}>
          <AmountDisplay amount={parseInt(amount || '0', 10)} size="xl" cursor placeholder />
        </Card>
        <div className={s.row}>
          <AmountDisplay amount={25000} size="lg" />
          <AmountDisplay amount={25000} size="md" hidden />
          <AmountDisplay amount={1500} size="sm" />
        </div>
        <NumericKeypad onKey={(k) => setAmount((a) => applyAmountKey(a, k, { maxDigits: 7 }).value)} captureKeyboard={false} />
      </Section>

      <Section title="Champs">
        <PhoneInput value={phone} onChange={setPhone} hint="La détection du réseau s’affiche à droite." />
        <Input label="Code marchand" placeholder="M-4821" />
        <Input label="Avec erreur" defaultValue="abc" error="Format invalide." />
        <OtpInput value={otp} onChange={setOtp} autoFocus={false} />
      </Section>

      <Section title="PinPad">
        <Card>
          <PinPad onComplete={(p) => (p === '1234' ? toast.show('PIN correct', 'success') : false)} subtitle="Essayez 1234 (autre code = erreur)" />
        </Card>
      </Section>

      <Section title="Contrôle segmenté">
        <SegmentedControl label="Démo" value={seg} onChange={setSeg} options={[{ value: 'a', label: 'Tous' }, { value: 'b', label: 'Envoyés' }, { value: 'c', label: 'Reçus' }]} />
      </Section>

      <Section title="Cellules iOS (ListSection, IconTile, Switch)">
        <ListSection header="Réglages" footer="Note de bas de section, comme dans les Réglages iOS.">
          <ListItem leading={<IconTile tone="red" icon={<Bell />} />} title="Notifications" trailing={<Switch label="Notifications" checked={notif} onChange={setNotif} />} />
          <ListItem leading={<IconTile tone="blue" icon={<KeyRound />} />} title="Code PIN" trailing="4 chiffres" chevron onClick={() => undefined} />
          <ListItem title="Se déconnecter" centered danger onClick={() => undefined} />
        </ListSection>
      </Section>

      <Section title="Listes et transactions">
        <ListGroup>
          {SAMPLE.map((t) => (
            <TransactionRow key={t.id} transfer={t} mine={MINE} onClick={() => toast.show(t.id)} />
          ))}
          <ListItem title="Élément simple" subtitle="Avec chevron" onClick={() => {}} chevron />
          <SkeletonRow />
        </ListGroup>
      </Section>

      <Section title="Chronologie de statut">
        <Card>
          <StatusTimeline steps={buildTimeline({ status: 'PAYOUT_PENDING', events: [], from: 'TMONEY', to: 'FLOOZ' })} />
        </Card>
        <Card>
          <StatusTimeline compact steps={buildTimeline({ status: 'REFUNDED', events: [], from: 'FLOOZ', to: 'TMONEY' })} />
        </Card>
      </Section>

      <Section title="QR code">
        <Card className={s.center}>
          <QrCode value="virachap://pay?m=M-4821" size={180} label="QR de démonstration" />
        </Card>
      </Section>

      <Section title="Notifications push">
        <NotificationPreview />
        <div className={s.row}>
          <Button variant="secondary" onClick={() => setPushSheet('prompt')}>Proposition d’activation</Button>
          <Button variant="secondary" onClick={() => setPushSheet('install')}>Installer sur iPhone</Button>
        </div>
        <PushPromptSheet open={pushSheet === 'prompt'} onClose={() => setPushSheet(null)} />
        <InstallSheet open={pushSheet === 'install'} onClose={() => setPushSheet(null)} />
      </Section>

      <Section title="Retours">
        <div className={s.row}>
          <Button variant="secondary" onClick={() => toast.show('Information')}>
            Toast
          </Button>
          <Button variant="secondary" onClick={() => toast.show('Transfert réussi', 'success')}>
            Succès
          </Button>
          <Button variant="secondary" onClick={() => toast.show('PIN incorrect', 'error')}>
            Erreur
          </Button>
          <Button onClick={() => setSheet(true)}>Ouvrir une feuille</Button>
        </div>
        <Card variant="sunken" padding="none">
          <EmptyState icon={<Inbox />} title="État vide" description="Message d’accompagnement et action." action={<Button size="sm">Action</Button>} />
        </Card>
        <div className={s.stack}>
          <Skeleton height={18} width="70%" />
          <Skeleton height={14} width="40%" />
        </div>
      </Section>

      <Section title="Cartes">
        <div className={s.cards}>
          <Card>Surface</Card>
          <Card variant="ink">Encre</Card>
          <Card variant="accent">Lime</Card>
          <Card variant="outline">Contour</Card>
        </div>
      </Section>

      <Section title="Barre d’onglets Liquid Glass">
        <div className={s.glassStage}>
          <div className={s.glassBg} aria-hidden>
            <span />
            <span />
            <span />
            <b>Le contenu défile sous le verre</b>
          </div>
          <LiquidTabBar inline items={TABS.map((t) => ({ ...t, to: '#' }))} activeKey={tab} />
        </div>
        <SegmentedControl
          label="Onglet actif"
          size="sm"
          value={tab}
          onChange={setTab}
          options={TABS.map((t) => ({ value: t.key, label: t.label }))}
        />
      </Section>

      <Sheet open={sheet} onClose={() => setSheet(false)} title="Feuille">
        <p>Glissez la poignée vers le bas, touchez le fond ou appuyez sur Échap pour fermer.</p>
        <Button block onClick={() => setSheet(false)}>
          Fermer
        </Button>
      </Sheet>
    </Page>
  );
}
