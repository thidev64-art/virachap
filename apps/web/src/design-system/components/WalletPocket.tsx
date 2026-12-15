import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { Eye, EyeOff, Plus } from '../icons';
import type { Wallet } from '../../api/types';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import { maskPhone } from '../../lib/format';
import { useElementSize } from '../../lib/hooks';
import { NETWORK_META } from '../../lib/network';
import { AmountDisplay } from './AmountDisplay';
import { NetworkLogo } from './NetworkLogo';
import { Skeleton } from './Feedback';
import s from './WalletPocket.module.css';

/**
 * Contour de la poche avant : coins arrondis, et une « bouche » en vague douce
 * (creux central large, épaules légèrement relevées) comme un porte-cartes en cuir.
 */
export function pocketPath(w: number, h: number, inset = 0): string {
  const r = Math.max(8, 30 - inset);
  const dip = Math.max(8, 26 - inset * 0.7); // profondeur du creux
  const x0 = inset;
  const y0 = inset;
  const x1 = w - inset;
  const y1 = h - inset;
  const shoulder = y0 + 2;
  return [
    `M${x0},${y0 + r}`,
    `Q${x0},${y0} ${x0 + r},${y0}`,
    `C${w * 0.2},${y0} ${w * 0.24},${shoulder} ${w * 0.3},${y0 + dip * 0.35}`,
    `C${w * 0.37},${y0 + dip} ${w * 0.43},${y0 + dip} ${w * 0.5},${y0 + dip}`,
    `C${w * 0.57},${y0 + dip} ${w * 0.63},${y0 + dip} ${w * 0.7},${y0 + dip * 0.35}`,
    `C${w * 0.76},${shoulder} ${w * 0.8},${y0} ${x1 - r},${y0}`,
    `Q${x1},${y0} ${x1},${y0 + r}`,
    `L${x1},${y1 - r}`,
    `Q${x1},${y1} ${x1 - r},${y1}`,
    `L${x0 + r},${y1}`,
    `Q${x0},${y1} ${x0},${y1 - r}`,
    'Z',
  ].join(' ');
}

/** Seulement le bord supérieur (la bouche), pour le liseré roulé et la couture. */
function mouthPath(w: number, inset: number): string {
  const full = pocketPath(w, 400, inset);
  // Garde le tracé jusqu'au coin supérieur droit (avant la descente du bord droit).
  return full.split(' L')[0];
}

/** Arrière du portefeuille (paroi intérieure) : rectangle arrondi. */
function backPath(w: number, h: number, inset = 0): string {
  const r = Math.max(10, 32 - inset);
  return `M${inset},${r + inset} Q${inset},${inset} ${r + inset},${inset} L${w - r - inset},${inset} Q${w - inset},${inset} ${w - inset},${r + inset} L${w - inset},${h - inset} L${inset},${h - inset} Z`;
}

export interface WalletPocketProps {
  wallets: Wallet[];
  total: number;
  totalLabel?: string;
  hidden: boolean;
  onToggleHidden: () => void;
  onWalletClick?: (w: Wallet) => void;
  onAdd?: () => void;
  loading?: boolean;
  footer?: ReactNode;
}

/** Héros « portefeuille en cuir » : les cartes opérateur dépassent de la poche surpiquée. */
export function WalletPocket({ wallets, total, totalLabel = 'Total envoyé ce mois', hidden, onToggleHidden, onWalletClick, onAdd, loading, footer }: WalletPocketProps) {
  const [lifted, setLifted] = useState<string | null>(null);
  const [ref, { width, height }] = useElementSize<HTMLDivElement>();
  const [backRef, back] = useElementSize<HTMLDivElement>();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const id = (k: string) => `vc-${k}-${uid}`;
  const cards = pickCards(wallets);

  return (
    <section className={s.wrap} aria-label="Mes portefeuilles">
      {/* Paroi arrière, plus sombre : donne de la profondeur à la poche */}
      <div ref={backRef} className={s.back} aria-hidden>
        {back.width > 0 && (
          <svg width={back.width} height={back.height} viewBox={`0 0 ${back.width} ${back.height}`}>
            <path d={backPath(back.width, back.height)} fill={`url(#${id('back')})`} filter={`url(#${id('grain')})`} />
            <path d={backPath(back.width, back.height, 8)} className={s.stitchShadow} />
            <path d={backPath(back.width, back.height, 8)} className={s.stitch} />
          </svg>
        )}
      </div>

      <div className={s.cards}>
        {loading ? (
          <Skeleton className={s.cardSkeleton} height={150} radius={18} />
        ) : cards.length === 0 ? (
          <button type="button" className={cx(s.card, s.addCard)} onClick={onAdd} style={{ '--i': 0, '--n': 1 } as CSSProperties}>
            <Plus aria-hidden />
            Lier un numéro T-Money ou Flooz
          </button>
        ) : (
          cards.map((w, i) => (
            <button
              key={w.id}
              type="button"
              className={cx(s.card, w.network === 'TMONEY' ? s.yas : s.moov, lifted === w.id && s.lifted)}
              style={{ '--i': i, '--n': cards.length } as CSSProperties}
              onPointerEnter={(e) => e.pointerType === 'mouse' && setLifted(w.id)}
              onPointerLeave={(e) => e.pointerType === 'mouse' && setLifted(null)}
              onFocus={() => setLifted(w.id)}
              onBlur={() => setLifted(null)}
              onClick={() => {
                haptic('light');
                // Tactile : 1er tap = la carte sort de la poche, 2e tap = ouvrir.
                if (lifted !== w.id && window.matchMedia('(hover: none)').matches) setLifted(w.id);
                else onWalletClick?.(w);
              }}
              aria-label={`${NETWORK_META[w.network].label} ${w.label}, ${maskPhone(w.msisdn)}`}
            >
              <span className={s.cardFace}>
                <span className={s.cardTop}>
                  <span className={s.cardBrand}>
                    <NetworkLogo network={w.network} size={30} className={s.cardLogo} />
                    <span>
                      <b>{NETWORK_META[w.network].label}</b>
                      <small>{NETWORK_META[w.network].brand}</small>
                    </span>
                  </span>
                  <span className={s.chip} aria-hidden>
                    <i />
                  </span>
                </span>
                <span className={s.cardNumber}>{maskPhone(w.msisdn)}</span>
                <span className={s.cardLabel}>{w.label}</span>
              </span>
              <span className={s.gloss} aria-hidden />
            </button>
          ))
        )}
      </div>

      {/* Poche avant en cuir */}
      <div ref={ref} className={s.pocket} onClick={() => lifted && setLifted(null)}>
        {width > 0 && (
          <svg className={s.shape} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
            <defs>
              <linearGradient id={id('leather')} x1="0" y1="0" x2="0.85" y2="1">
                <stop offset="0" stopColor="#a8693c" />
                <stop offset="0.45" stopColor="#8a5330" />
                <stop offset="1" stopColor="#5a3119" />
              </linearGradient>
              <linearGradient id={id('back')} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#4f2a14" />
                <stop offset="1" stopColor="#2c1608" />
              </linearGradient>
              <radialGradient id={id('sheen')} cx="0.22" cy="0.05" r="0.75">
                <stop offset="0" stopColor="#ffd9ad" stopOpacity="0.32" />
                <stop offset="0.55" stopColor="#ffd9ad" stopOpacity="0.06" />
                <stop offset="1" stopColor="#ffd9ad" stopOpacity="0" />
              </radialGradient>
              <radialGradient id={id('vignette')} cx="0.5" cy="0.45" r="0.75">
                <stop offset="0.6" stopColor="#1d0d04" stopOpacity="0" />
                <stop offset="1" stopColor="#1d0d04" stopOpacity="0.4" />
              </radialGradient>
              <linearGradient id={id('lip')} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#d79a63" stopOpacity="0.5" />
                <stop offset="0.5" stopColor="#f0bf8a" stopOpacity="0.85" />
                <stop offset="1" stopColor="#c4844f" stopOpacity="0.45" />
              </linearGradient>
              {/* Grain du cuir : bruit fractal → relief (éclairage diffus) multiplié à la teinte */}
              <filter id={id('grain')} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
                <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="4" seed="11" result="fine" />
                <feTurbulence type="fractalNoise" baseFrequency="0.045 0.06" numOctaves="2" seed="3" result="coarse" />
                <feComposite in="fine" in2="coarse" operator="arithmetic" k1="0" k2="0.75" k3="0.35" k4="0" result="bump" />
                <feDiffuseLighting in="bump" surfaceScale="1.6" diffuseConstant="1.05" lightingColor="#ffffff" result="lit">
                  <feDistantLight azimuth="225" elevation="58" />
                </feDiffuseLighting>
                <feComposite in="lit" in2="SourceAlpha" operator="in" result="litIn" />
                <feBlend in="SourceGraphic" in2="litIn" mode="multiply" result="leather" />
                {/* Rembourrage : reflet doux sur les bords bombés */}
                <feGaussianBlur in="SourceAlpha" stdDeviation="7" result="pad" />
                <feSpecularLighting in="pad" surfaceScale="5" specularConstant="0.55" specularExponent="16" lightingColor="#ffe2c2" result="spec">
                  <fePointLight x="-60" y="-120" z="160" />
                </feSpecularLighting>
                <feComposite in="spec" in2="SourceAlpha" operator="in" result="specIn" />
                <feComposite in="leather" in2="specIn" operator="arithmetic" k1="0" k2="1" k3="0.5" k4="0" />
              </filter>
            </defs>

            {/* Corps */}
            <path d={pocketPath(width, height)} fill={`url(#${id('leather')})`} filter={`url(#${id('grain')})`} />
            <path d={pocketPath(width, height)} fill={`url(#${id('sheen')})`} />
            <path d={pocketPath(width, height)} fill={`url(#${id('vignette')})`} />
            {/* Bord roulé (passepoil) */}
            <path d={pocketPath(width, height, 1.5)} className={s.piping} />
            <path d={mouthPath(width, 2.5)} stroke={`url(#${id('lip')})`} className={s.lip} />
            {/* Couture : trous d'aiguille (ombre) + fil */}
            <path d={pocketPath(width, height, 10)} className={s.stitchShadow} />
            <path d={pocketPath(width, height, 10)} className={s.stitch} />
          </svg>
        )}
        <div className={s.pocketContent}>
          <div>
            <p className={s.totalLabel}>{totalLabel}</p>
            {loading ? (
              <Skeleton width={170} height={38} style={{ opacity: 0.25, marginTop: 6 }} />
            ) : (
              <AmountDisplay amount={total} size="lg" tone="inverse" hidden={hidden} className={s.amount} />
            )}
          </div>
          <div className={s.bottomRow}>
            {footer ? <div className={s.footer}>{footer}</div> : <span />}
            <button
              type="button"
              className={s.eye}
              aria-label={hidden ? 'Afficher le montant' : 'Masquer le montant'}
              aria-pressed={hidden}
              onClick={(e) => {
                e.stopPropagation();
                haptic('light');
                onToggleHidden();
              }}
            >
              {hidden ? <EyeOff /> : <Eye />}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function pickCards(wallets: Wallet[]): Wallet[] {
  const t = wallets.find((w) => w.network === 'TMONEY');
  const f = wallets.find((w) => w.network === 'FLOOZ');
  const picked = [t, f].filter((w): w is Wallet => !!w);
  for (const w of wallets) if (picked.length < 3 && !picked.includes(w)) picked.push(w);
  return picked;
}
