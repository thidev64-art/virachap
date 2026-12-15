import { useState, type CSSProperties, type ReactNode } from 'react';
import { Eye, EyeOff, Plus } from 'lucide-react';
import type { Wallet } from '../../api/types';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import { maskPhone } from '../../lib/format';
import { useElementSize } from '../../lib/hooks';
import { NETWORK_META } from '../../lib/network';
import { AmountDisplay } from './AmountDisplay';
import { NetworkBadge } from './Badge';
import { IconButton } from './IconButton';
import { Skeleton } from './Feedback';
import s from './WalletPocket.module.css';

/** Contour de la pochette : coins arrondis et creux au centre du bord supérieur. */
export function pocketPath(w: number, h: number, inset = 0): string {
  const r = Math.max(8, 30 - inset);
  const d = Math.max(6, 20 - inset * 0.6);
  const x0 = inset;
  const y0 = inset;
  const x1 = w - inset;
  const y1 = h - inset;
  return [
    `M${x0},${y0 + r}`,
    `Q${x0},${y0} ${x0 + r},${y0}`,
    `L${w * 0.3},${y0}`,
    `C${w * 0.4},${y0} ${w * 0.39},${y0 + d} ${w * 0.5},${y0 + d}`,
    `C${w * 0.61},${y0 + d} ${w * 0.6},${y0} ${w * 0.7},${y0}`,
    `L${x1 - r},${y0}`,
    `Q${x1},${y0} ${x1},${y0 + r}`,
    `L${x1},${y1 - r}`,
    `Q${x1},${y1} ${x1 - r},${y1}`,
    `L${x0 + r},${y1}`,
    `Q${x0},${y1} ${x0},${y1 - r}`,
    'Z',
  ].join(' ');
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

/** Héros « pochette » : les cartes réseau dépassent d'une poche surpiquée. */
export function WalletPocket({ wallets, total, totalLabel = 'Total', hidden, onToggleHidden, onWalletClick, onAdd, loading, footer }: WalletPocketProps) {
  const [fanned, setFanned] = useState(false);
  const [ref, { width, height }] = useElementSize<HTMLDivElement>();
  // Une carte par réseau en priorité (2 max), le reste est résumé dans le pied de la pochette.
  const cards = pickCards(wallets);

  return (
    <section className={cx(s.wrap, fanned && s.fanned)} aria-label="Mes portefeuilles">
      <div className={s.cards} onMouseEnter={() => setFanned(true)} onMouseLeave={() => setFanned(false)}>
        {loading ? (
          <Skeleton className={s.cardSkeleton} height={150} radius={26} />
        ) : cards.length === 0 ? (
          <button type="button" className={cx(s.card, s.addCard)} onClick={onAdd} style={{ '--i': 0 } as CSSProperties}>
            <Plus aria-hidden />
            Lier un numéro T-Money ou Flooz
          </button>
        ) : (
          cards.map((w, i) => (
            <button
              key={w.id}
              type="button"
              className={cx(s.card, w.network === 'TMONEY' ? s.tmoney : s.flooz)}
              style={{ '--i': i, '--n': cards.length } as CSSProperties}
              onClick={() => {
                haptic('light');
                if (!fanned && window.matchMedia('(hover: none)').matches) setFanned(true);
                else onWalletClick?.(w);
              }}
              onFocus={() => setFanned(true)}
              onBlur={() => setFanned(false)}
              aria-label={`${NETWORK_META[w.network].label} ${w.label}, ${maskPhone(w.msisdn)}`}
            >
              <span className={s.cardTop}>
                <NetworkBadge network={w.network} variant="outline" size="sm" />
                <span className={s.brand}>{NETWORK_META[w.network].brand}</span>
              </span>
              <span className={s.cardNumber}>{maskPhone(w.msisdn)}</span>
              <span className={s.cardLabel}>{w.label}</span>
              <span className={s.chip} aria-hidden />
            </button>
          ))
        )}
      </div>

      <div ref={ref} className={s.pocket} onClick={() => fanned && setFanned(false)}>
        {width > 0 && (
          <svg className={s.shape} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
            <defs>
              <linearGradient id="vc-pocket-fill" x1="0" y1="0" x2="0.4" y2="1">
                <stop offset="0" stopColor="var(--c-pocket-2)" />
                <stop offset="1" stopColor="var(--c-pocket)" />
              </linearGradient>
              <radialGradient id="vc-pocket-glow" cx="0.85" cy="0.1" r="0.7">
                <stop offset="0" stopColor="#D4FF3A" stopOpacity="0.22" />
                <stop offset="1" stopColor="#D4FF3A" stopOpacity="0" />
              </radialGradient>
            </defs>
            <path d={pocketPath(width, height)} fill="url(#vc-pocket-fill)" />
            <path d={pocketPath(width, height)} fill="url(#vc-pocket-glow)" />
            <path d={pocketPath(width, height, 10)} fill="none" className={s.stitch} />
          </svg>
        )}
        <div className={s.pocketContent}>
          <div className={s.totalRow}>
            <div>
              <p className={s.totalLabel}>{totalLabel}</p>
              {loading ? (
                <Skeleton width={160} height={36} style={{ opacity: 0.25, marginTop: 6 }} />
              ) : (
                <AmountDisplay amount={total} size="lg" tone="inverse" hidden={hidden} />
              )}
            </div>
            <IconButton
              variant="glass"
              label={hidden ? 'Afficher le montant' : 'Masquer le montant'}
              icon={hidden ? <EyeOff /> : <Eye />}
              aria-pressed={hidden}
              onClick={(e) => {
                e.stopPropagation();
                onToggleHidden();
              }}
            />
          </div>
          {footer && <div className={s.footer}>{footer}</div>}
        </div>
      </div>
    </section>
  );
}

function pickCards(wallets: Wallet[]): Wallet[] {
  const t = wallets.find((w) => w.network === 'TMONEY');
  const f = wallets.find((w) => w.network === 'FLOOZ');
  const picked = [t, f].filter((w): w is Wallet => !!w);
  for (const w of wallets) if (picked.length < 2 && !picked.includes(w)) picked.push(w);
  return picked;
}
