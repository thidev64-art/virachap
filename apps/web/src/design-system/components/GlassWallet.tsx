import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { Wallet } from '../../api/types';
import { Eye, EyeOff, Plus, QrCode } from '../icons';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import { maskPhone } from '../../lib/format';
import { useElementSize } from '../../lib/hooks';
import { NETWORK_META } from '../../lib/network';
import { BrandMark } from './BrandMark';
import { NetworkLogo } from './NetworkLogo';
import wp from './WalletPocket.module.css';
import s from './GlassWallet.module.css';

/**
 * Teintes du cuir. « espresso » (défaut) : cuir café/caramel semi-mat.
 * body = poche (éclairé → ombre), back = corps, interior = tranche/doublure,
 * caramel = reflet chaud, edge = bordure teintée, grain = relief du grain.
 */
const LEATHER = {
  espresso: {
    body: ['#8a5636', '#6a3c24', '#55301d', '#341a10'],
    back: ['#55301e', '#432418', '#26130c'],
    light: '#ffe2c4',
    caramel: '#c98d5c',
    shade: '#24130f',
    thread: '#b58a62',
    interior: '#754b35',
    edge: '#1c0e0a',
    grain: 1.9,
  },
  violet: {
    body: ['#8456ec', '#6b3cdb', '#5528bd', '#40199a'],
    back: ['#5a2fc4', '#3a1690'],
    light: '#f1e8ff',
    shade: '#1c0650',
    thread: '#d9c9ff',
    caramel: '#d9c4ff',
    interior: '#9a7af0',
    edge: '#1c0650',
    grain: 0.8,
  },
  ink: {
    body: ['#4c4c54', '#36363c', '#26262b', '#18181b'],
    back: ['#2c2c31', '#141416'],
    light: '#ffffff',
    shade: '#000000',
    thread: '#c9c9d1',
    caramel: '#e5e5ea',
    interior: '#5a5a62',
    edge: '#000000',
    grain: 1,
  },
} as const;

export type WalletTone = keyof typeof LEATHER;

export interface GlassWalletProps {
  wallets: Wallet[];
  loading?: boolean;
  /** Montant affiché sur la poche (déjà formaté) */
  amount: ReactNode;
  currency?: string;
  label: string;
  hidden?: boolean;
  onToggleHidden?: () => void;
  primaryLabel?: string;
  /** Action principale ; reçoit la carte active (au premier plan). */
  onPrimary?: (active?: Wallet) => void;
  onSecondary?: () => void;
  secondaryLabel?: string;
  /** Appelé quand l'utilisateur choisit une autre carte (null = carte ViraChap). */
  onActiveChange?: (w: Wallet | null) => void;
  /** Carte « Solde ViraChap » rangée avec les cartes opérateur (active par défaut). */
  balanceCard?: { amount: ReactNode; loading?: boolean };
  tone?: WalletTone;
  className?: string;
}

/* Géométrie (px) calquée sur la référence : cartes qui dépassent peu, poche basse. */
const H = 250; // hauteur au repos
const POCKET_H = 168; // poche avant
const BACK_H = 164; // paroi arrière (s’arrête derrière la poche : ses coins bas ne dépassent jamais)
const MAX_CARDS = 3;

/** Poche avant : coins arrondis, bouche très légèrement creusée. */
function pocketPath(w: number, h: number, i = 0): string {
  const r = 30 - i;
  const rt = 22 - i * 0.6;
  const dip = 7;
  return [
    `M${i},${rt + i}`,
    `Q${i},${i} ${rt + i},${i}`,
    `C${w * 0.3},${i} ${w * 0.34},${i + dip} ${w / 2},${i + dip}`,
    `C${w * 0.66},${i + dip} ${w * 0.7},${i} ${w - rt - i},${i}`,
    `Q${w - i},${i} ${w - i},${rt + i}`,
    `L${w - i},${h - r - i}`,
    `Q${w - i},${h - i} ${w - r - i},${h - i}`,
    `L${r + i},${h - i}`,
    `Q${i},${h - i} ${i},${h - r - i}`,
    'Z',
  ].join(' ');
}
/** La bouche seule (bord haut de la poche). */
function mouthPath(w: number, i: number): string {
  const rt = 22 - i * 0.6;
  const dip = 7;
  return `M${i + 4},${rt * 0.55 + i} Q${i},${i} ${rt + i},${i} C${w * 0.3},${i} ${w * 0.34},${i + dip} ${w / 2},${i + dip} C${w * 0.66},${i + dip} ${w * 0.7},${i} ${w - rt - i},${i} Q${w - i},${i} ${w - i - 4},${rt * 0.55 + i}`;
}
function backPath(w: number, h: number, i = 0): string {
  const r = 26 - i;
  return `M${i},${h} L${i},${r + i} Q${i},${i} ${r + i},${i} L${w - r - i},${i} Q${w - i},${i} ${w - i},${r + i} L${w - i},${h}`;
}

/**
 * Éventail contenu : les cartes pivotent depuis le fond de la poche (origine en bas),
 * sortent juste assez pour être distinguées et restent insérées dans la poche.
 * Index = position depuis l'arrière ; la dernière est la carte active.
 */
const FAN: Record<number, { x: number; y: number; r: number; z: number }[]> = {
  1: [{ x: 0, y: -22, r: 0, z: 10 }],
  2: [
    { x: -6, y: -62, r: -6, z: -18 },
    { x: 12, y: -20, r: 3.5, z: 16 },
  ],
  3: [
    { x: -6, y: -62, r: -6, z: -26 },
    { x: 6, y: -50, r: 5.5, z: -14 },
    { x: 0, y: -18, r: 0, z: 18 },
  ],
};

/**
 * Portefeuille en cuir : les cartes T-Money / Flooz sont rangées dans la poche.
 * Toucher le portefeuille déploie les cartes en éventail ; toucher une carte la passe
 * au premier plan ; toucher à nouveau le portefeuille referme.
 */
export function GlassWallet({
  wallets,
  loading,
  amount,
  currency = 'FCFA',
  label,
  hidden,
  onToggleHidden,
  primaryLabel = 'Envoyer',
  onPrimary,
  onSecondary,
  secondaryLabel = 'Recevoir',
  onActiveChange,
  balanceCard,
  tone = 'espresso',
  className,
}: GlassWalletProps) {
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pocketRef, pocket] = useElementSize<HTMLDivElement>();
  const [backRef, back] = useElementSize<HTMLDivElement>();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const id = (k: string) => `gw-${k}-${uid}`;
  const c = LEATHER[tone];

  const hasVc = !!balanceCard;
  const cards = useMemo<Card[]>(() => [...(hasVc ? [VC_CARD] : []), ...pickCards(wallets, hasVc ? MAX_CARDS - 1 : MAX_CARDS)], [wallets, hasVc]);
  const active = cards.find((w) => w.id === activeId) ?? cards[0];
  const activeWallet = active && active !== VC_CARD ? (active as Wallet) : undefined;
  /* Ordre de profondeur : les autres derrière (dans leur ordre), l'active devant. */
  const slots = useMemo(() => {
    const others = cards.filter((w) => w !== active);
    return active ? [...others, active] : others;
  }, [cards, active]);
  const n = slots.length;
  const canOpen = !loading && n > 0;
  const extra = n >= 2 ? 66 : 26;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const toggle = () => {
    if (!canOpen) return;
    haptic('light');
    setOpen((o) => !o);
  };

  /*
   * Cuir pleine fleur : grain fin (relief éclairé), irrégularités larges,
   * variations de teinte caramel, rembourrage et reflet satiné chaud.
   */
  const [cr, cg, cb] = [1, 3, 5].map((i) => parseInt(c.caramel.slice(i, i + 2), 16) / 255);
  const leatherFilter = (k: string, puff: number) => (
    <filter id={id(k)} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.95" numOctaves="4" seed="9" result="fine" />
      <feTurbulence type="fractalNoise" baseFrequency="0.03 0.045" numOctaves="2" seed="3" result="broad" />
      <feComposite in="fine" in2="broad" operator="arithmetic" k1="0" k2="0.8" k3="0.3" k4="0" result="bump" />
      <feDiffuseLighting in="bump" surfaceScale={c.grain} diffuseConstant="1.12" lightingColor="#ffffff" result="relief">
        <feDistantLight azimuth="230" elevation="56" />
      </feDiffuseLighting>
      <feBlend in="SourceGraphic" in2="relief" mode="multiply" result="mult" />
      <feComposite in="mult" in2="SourceGraphic" operator="arithmetic" k1="0" k2="0.6" k3="0.4" k4="0" result="mix" />
      <feComposite in="mix" in2="SourceAlpha" operator="in" result="grained" />
      {/* nuances naturelles : zones plus caramel */}
      <feColorMatrix in="broad" type="matrix" values={`0 0 0 0 ${cr}  0 0 0 0 ${cg}  0 0 0 0 ${cb}  1.8 0 0 0 -0.85`} result="tint" />
      <feComposite in="tint" in2="SourceAlpha" operator="in" result="tintIn" />
      <feComponentTransfer in="tintIn" result="tintSoft">
        <feFuncA type="linear" slope="0.2" />
      </feComponentTransfer>
      {/* rembourrage + satiné */}
      <feGaussianBlur in="SourceAlpha" stdDeviation={puff} result="pad" />
      <feSpecularLighting in="pad" surfaceScale="5" specularConstant="0.6" specularExponent="15" lightingColor={c.light} result="spec">
        <feDistantLight azimuth="245" elevation="44" />
      </feSpecularLighting>
      <feComposite in="spec" in2="SourceAlpha" operator="in" result="specIn" />
      <feMerge result="base">
        <feMergeNode in="grained" />
        <feMergeNode in="tintSoft" />
      </feMerge>
      <feComposite in="base" in2="specIn" operator="arithmetic" k1="0" k2="1" k3="0.26" k4="0" />
    </filter>
  );

  return (
    <section
      className={cx(s.wallet, open && s.open, className)}
      style={{ height: open ? H + extra : H }}
      aria-label="Mon portefeuille"
    >
      {/* Paroi arrière (visible autour des cartes) */}
      <div ref={backRef} className={s.back} style={{ height: BACK_H }} onClick={toggle} aria-hidden>
        {back.width > 0 && (
          <svg width={back.width} height={back.height} viewBox={`0 0 ${back.width} ${back.height}`}>
            <defs>
              <linearGradient id={id('back')} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={c.back[0]} />
                <stop offset="0.55" stopColor={c.back[1]} />
                <stop offset="1" stopColor={c.back[c.back.length - 1]} />
              </linearGradient>
              <linearGradient id={id('backRim')} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={c.caramel} stopOpacity="0.55" />
                <stop offset="0.22" stopColor={c.caramel} stopOpacity="0" />
              </linearGradient>
              {leatherFilter('fb', 5)}
            </defs>
            <path d={`${backPath(back.width, back.height)} Z`} fill={`url(#${id('back')})`} filter={`url(#${id('fb')})`} />
            <path d={backPath(back.width, back.height, 0.6)} fill="none" stroke={c.edge} strokeOpacity="0.7" strokeWidth="1.4" />
            <path d={backPath(back.width, back.height, 1.6)} fill="none" stroke={`url(#${id('backRim')})`} strokeWidth="1.2" />
            <path d={backPath(back.width, back.height, 6)} className={s.stitchShadow} />
            <path d={backPath(back.width, back.height, 6)} className={s.stitch} stroke={c.thread} />
          </svg>
        )}
      </div>

      {/* Cartes (dessin WalletPocket) */}
      <div className={s.cards} style={{ height: H }}>
        {loading ? (
          <div className={cx(wp.card, s.card, s.ghost)} style={{ '--s': 0, '--n': 1 } as CSSProperties} aria-hidden />
        ) : n === 0 ? (
          <div className={cx(wp.card, wp.addCard, s.card)} style={{ '--s': 0, '--n': 1 } as CSSProperties}>
            <Plus aria-hidden />
            Aucun numéro lié
          </div>
        ) : (
          cards.map((w) => {
            const slot = slots.indexOf(w);
            const f = (FAN[n] ?? FAN[3])[slot];
            const isActive = w === active;
            const isVc = w === VC_CARD;
            const wl = w as Wallet;
            return (
              <button
                key={w.id}
                type="button"
                className={cx(wp.card, s.card, isVc ? s.vc : wl.network === 'TMONEY' ? wp.yas : wp.moov, isActive && s.active)}
                style={
                  {
                    '--s': slot,
                    '--n': n,
                    zIndex: slot + 1,
                    '--fx': `${f.x}px`,
                    '--fy': `${f.y}px`,
                    '--fr': `${f.r}deg`,
                    '--fz': `${f.z}px`,
                    '--gx': `${f.r * 9}%`,
                  } as CSSProperties
                }
                aria-pressed={isActive}
                aria-expanded={open}
                onClick={(e) => {
                  e.stopPropagation();
                  haptic('light');
                  if (!open) return setOpen(true);
                  if (isActive) return setOpen(false);
                  setActiveId(w.id);
                  onActiveChange?.(isVc ? null : wl);
                }}
                aria-label={isVc ? `Solde ViraChap${isActive ? ', carte active' : ''}` : `${NETWORK_META[wl.network].label} ${wl.label}, ${maskPhone(wl.msisdn)}${isActive ? ', carte active' : ''}`}
              >
                {isVc ? (
                  <span className={wp.cardFace}>
                    <span className={wp.cardTop}>
                      <span className={wp.cardBrand}>
                        <BrandMark size={30} />
                        <span>
                          <b>ViraChap</b>
                          <small>Solde instantané</small>
                        </span>
                      </span>
                      <span className={s.vcBadge}>VC</span>
                    </span>
                    <span className={cx(wp.cardNumber, s.vcAmount)}>{balanceCard?.loading ? '…' : balanceCard?.amount} <small>FCFA</small></span>
                    <span className={wp.cardLabel}>Mon solde</span>
                  </span>
                ) : (
                <span className={wp.cardFace}>
                  <span className={wp.cardTop}>
                    <span className={wp.cardBrand}>
                      <NetworkLogo network={wl.network} size={30} className={wp.cardLogo} />
                      <span>
                        <b>{NETWORK_META[wl.network].label}</b>
                        <small>{NETWORK_META[wl.network].brand}</small>
                      </span>
                    </span>
                    <span className={wp.chip} aria-hidden>
                      <i />
                    </span>
                  </span>
                  <span className={wp.cardNumber}>{maskPhone(wl.msisdn)}</span>
                  <span className={wp.cardLabel}>{wl.label}</span>
                </span>
                )}
                <span className={wp.gloss} aria-hidden />
                <span className={s.glint} aria-hidden />
              </button>
            );
          })
        )}
      </div>

      {/* Poche avant */}
      <div ref={pocketRef} className={s.pocket} style={{ height: POCKET_H }} onClick={toggle}>
        {pocket.width > 0 && (
          <svg className={s.shape} width={pocket.width} height={pocket.height} viewBox={`0 0 ${pocket.width} ${pocket.height}`} aria-hidden>
            <defs>
              <linearGradient id={id('body')} x1="0" y1="0" x2="0.35" y2="1">
                <stop offset="0" stopColor={c.body[0]} />
                <stop offset="0.35" stopColor={c.body[1]} />
                <stop offset="0.75" stopColor={c.body[2]} />
                <stop offset="1" stopColor={c.body[3]} />
              </linearGradient>
              <radialGradient id={id('key')} cx="0.28" cy="0.1" r="0.85" gradientTransform="translate(0.28 0.1) scale(1 0.7) translate(-0.28 -0.1)">
                <stop offset="0" stopColor={c.caramel} stopOpacity="0.34" />
                <stop offset="0.45" stopColor={c.caramel} stopOpacity="0.09" />
                <stop offset="1" stopColor={c.caramel} stopOpacity="0" />
              </radialGradient>
              <linearGradient id={id('streak')} x1="0" y1="0" x2="1" y2="0.6">
                <stop offset="0.38" stopColor={c.light} stopOpacity="0" />
                <stop offset="0.52" stopColor={c.light} stopOpacity="0.07" />
                <stop offset="0.66" stopColor={c.light} stopOpacity="0" />
              </linearGradient>
              <radialGradient id={id('vig')} cx="0.5" cy="0.42" r="0.72">
                <stop offset="0.7" stopColor={c.shade} stopOpacity="0" />
                <stop offset="1" stopColor={c.shade} stopOpacity="0.5" />
              </radialGradient>
              <linearGradient id={id('lipShade')} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={c.shade} stopOpacity="0" />
                <stop offset="0.08" stopColor={c.shade} stopOpacity="0.28" />
                <stop offset="0.2" stopColor={c.shade} stopOpacity="0" />
              </linearGradient>
              <linearGradient id={id('bounce')} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0.86" stopColor={c.light} stopOpacity="0" />
                <stop offset="0.97" stopColor={c.caramel} stopOpacity="0.2" />
                <stop offset="1" stopColor={c.light} stopOpacity="0" />
              </linearGradient>
              <filter id={id('crease')} x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="1.6" />
              </filter>
              <filter id={id('soft')} x="-5%" y="-50%" width="110%" height="200%">
                <feGaussianBlur stdDeviation="1.1" />
              </filter>
              {leatherFilter('fp', 7)}
            </defs>
            <path d={pocketPath(pocket.width, pocket.height)} fill={`url(#${id('body')})`} filter={`url(#${id('fp')})`} />
            <path d={pocketPath(pocket.width, pocket.height)} fill={`url(#${id('key')})`} />
            <path d={pocketPath(pocket.width, pocket.height)} fill={`url(#${id('streak')})`} />
            <path d={pocketPath(pocket.width, pocket.height)} fill={`url(#${id('lipShade')})`} />
            <path d={pocketPath(pocket.width, pocket.height)} fill={`url(#${id('bounce')})`} />
            <path d={pocketPath(pocket.width, pocket.height)} fill={`url(#${id('vig')})`} />
            {/* Plis du cuir là où la poche est cousue et tendue */}
            <g className={s.creases} filter={`url(#${id('crease')})`}>
              <path d={`M16,34 Q30,50 24,78`} stroke={c.shade} />
              <path d={`M${pocket.width - 16},34 Q${pocket.width - 30},50 ${pocket.width - 24},78`} stroke={c.shade} />
              <path d={`M${pocket.width * 0.36},19 Q${pocket.width * 0.5},25 ${pocket.width * 0.64},19`} stroke={c.shade} />
            </g>
            <g className={s.creasesHi} filter={`url(#${id('crease')})`}>
              <path d={`M19,33 Q33,49 27,77`} stroke={c.caramel} />
              <path d={`M${pocket.width - 13},33 Q${pocket.width - 27},49 ${pocket.width - 21},77`} stroke={c.caramel} />
            </g>
            {/* Bordure teintée (tranche) + couture */}
            <path d={pocketPath(pocket.width, pocket.height, 0.7)} className={s.edge} stroke={c.edge} />
            <path d={pocketPath(pocket.width, pocket.height, 7)} className={s.stitchShadow} />
            <path d={pocketPath(pocket.width, pocket.height, 7)} className={s.stitch} stroke={c.thread} />
            {/* Épaisseur du cuir à la bouche (tranche intérieure) puis bord roulé */}
            <path d={mouthPath(pocket.width, 0.8)} className={s.thickness} stroke={c.interior} />
            <path d={mouthPath(pocket.width, 1.6)} className={s.lip} filter={`url(#${id('soft')})`} />
            <path d={mouthPath(pocket.width, 1)} className={s.lipCore} />
          </svg>
        )}

        <div className={s.content}>
          <div>
            <p className={s.label}>{label}</p>
            <p className={s.amount}>
              <span className="tabular">{amount}</span>
              <small>{currency}</small>
            </p>
          </div>
          <div className={s.actions}>
            {onPrimary && (
              <button
                type="button"
                className={s.pill}
                onClick={(e) => {
                  e.stopPropagation();
                  haptic('tap');
                  onPrimary(activeWallet);
                }}
              >
                <Plus aria-hidden />
                {primaryLabel}
              </button>
            )}
            <span className={s.spacer} />
            {onSecondary && (
              <button
                type="button"
                className={s.round}
                aria-label={secondaryLabel}
                onClick={(e) => {
                  e.stopPropagation();
                  haptic('tap');
                  onSecondary();
                }}
              >
                <QrCode aria-hidden />
              </button>
            )}
            {onToggleHidden && (
              <button
                type="button"
                className={s.round}
                aria-label={hidden ? 'Afficher les montants' : 'Masquer les montants'}
                aria-pressed={hidden}
                onClick={(e) => {
                  e.stopPropagation();
                  haptic('light');
                  onToggleHidden();
                }}
              >
                {hidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

type Card = Wallet | typeof VC_CARD;
/** Carte du solde ViraChap (identifiant réservé, jamais celui d'un numéro). */
const VC_CARD = { id: '__virachap__' } as const;

/** T-Money puis Flooz d'abord, puis les autres moyens, au plus `max`. */
function pickCards(wallets: Wallet[], max: number): Wallet[] {
  const t = wallets.find((w) => w.network === 'TMONEY');
  const f = wallets.find((w) => w.network === 'FLOOZ');
  const picked = [t, f].filter((w): w is Wallet => !!w);
  for (const w of wallets) if (picked.length < max && !picked.includes(w)) picked.push(w);
  return picked.slice(0, max);
}
