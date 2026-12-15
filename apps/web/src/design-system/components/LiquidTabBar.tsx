import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import { useElementSize } from '../../lib/hooks';
import s from './LiquidTabBar.module.css';

export interface TabItem {
  key: string;
  to: string;
  label: string;
  icon: ReactNode;
  /** Onglet mis en avant (bouton central) */
  primary?: boolean;
}

const ACTIVE_GROW = 2.3;

/** Vrai si le navigateur applique les filtres SVG dans backdrop-filter (Chromium). */
function supportsRefraction(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaData = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData;
  return !!uaData?.brands?.some((b) => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand));
}

/** Carte de déplacement : rouge = X, bleu = Y, gris neutre au centre, bords réfractés. */
function displacementMap(w: number, h: number): string {
  const r = h / 2;
  const e = Math.round(h * 0.3);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs>
<linearGradient id="x" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#f00"/></linearGradient>
<linearGradient id="y" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#00f"/></linearGradient>
<filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${Math.round(h * 0.1)}"/></filter>
</defs>
<rect width="${w}" height="${h}" fill="#000"/>
<rect width="${w}" height="${h}" rx="${r}" fill="url(#x)"/>
<rect width="${w}" height="${h}" rx="${r}" fill="url(#y)" style="mix-blend-mode:screen"/>
<rect x="${e}" y="${e}" width="${Math.max(0, w - 2 * e)}" height="${Math.max(0, h - 2 * e)}" rx="${Math.max(0, r - e)}" fill="#808080" filter="url(#b)"/>
</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** Filtre SVG de réfraction « verre liquide » dimensionné au pixel près. */
function GlassFilter({ id, width, height }: { id: string; width: number; height: number }) {
  const href = useMemo(() => (width && height ? displacementMap(width, height) : ''), [width, height]);
  if (!href) return null;
  return (
    <svg className={s.filterDefs} aria-hidden focusable="false">
      <filter id={id} x="0" y="0" width={width} height={height} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
        <feImage href={href} x="0" y="0" width={width} height={height} result="map" preserveAspectRatio="none" />
        <feGaussianBlur in="SourceGraphic" stdDeviation="8" edgeMode="duplicate" result="frost" />
        <feDisplacementMap in="frost" in2="map" scale="-46" xChannelSelector="R" yChannelSelector="B" result="lens" />
        {/* légère aberration chromatique sur le bord : décale un peu plus le rouge */}
        <feDisplacementMap in="frost" in2="map" scale="-54" xChannelSelector="R" yChannelSelector="B" result="lensR" />
        <feColorMatrix in="lensR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red" />
        <feColorMatrix in="lens" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" result="gb" />
        <feBlend in="red" in2="gb" mode="screen" />
      </filter>
    </svg>
  );
}

export interface LiquidTabBarProps {
  items: TabItem[];
  activeKey: string | null;
  className?: string;
  /** Position statique (pour le style guide) */
  inline?: boolean;
}

/**
 * Barre d'onglets flottante façon « Liquid Glass » (iOS 26), identique sur Android.
 * - Chromium : réfraction via filtre SVG dans backdrop-filter.
 * - Safari/Firefox : flou + saturation classiques.
 * - La « lentille » active glisse avec un ressort ; l'onglet actif affiche son libellé.
 */
export function LiquidTabBar({ items, activeKey, className, inline }: LiquidTabBarProps) {
  const [refract, setRefract] = useState(false);
  const [ref, { width, height }] = useElementSize<HTMLElement>();
  const [bounce, setBounce] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const prevIdx = useRef(-1);
  const filterId = inline ? 'vc-liquid-glass-inline' : 'vc-liquid-glass';

  useEffect(() => setRefract(supportsRefraction()), []);


  const grows = items.map((it) => (it.key === activeKey && !it.primary ? ACTIVE_GROW : 1));
  const total = grows.reduce((a, b) => a + b, 0);
  const idx = items.findIndex((it) => it.key === activeKey);
  const left = idx >= 0 ? (grows.slice(0, idx).reduce((a, b) => a + b, 0) / total) * 100 : 0;
  const lensW = idx >= 0 ? (grows[idx] / total) * 100 : 0;

  // La goutte s'étire dans le sens du déplacement, puis se rétracte (ressort).
  useEffect(() => {
    if (prevIdx.current >= 0 && idx >= 0 && idx !== prevIdx.current) {
      setDir(idx > prevIdx.current ? 1 : -1);
      setBounce((b) => b + 1);
    }
    prevIdx.current = idx;
  }, [idx]);

  return (
    <>
      {refract && <GlassFilter id={filterId} width={width} height={height} />}
      <nav
        ref={ref}
        className={cx(s.bar, inline && s.inline, refract && width > 0 && s.refract, className)}
        aria-label="Navigation principale"
        style={refract ? ({ '--glass-filter': `url(#${filterId})` } as CSSProperties) : undefined}
      >
        <span className={s.glass} aria-hidden />
        <span className={s.tint} aria-hidden />
        <span className={s.edge} aria-hidden />
        <span className={s.sheen} aria-hidden />
        <ul className={s.list}>
          {idx >= 0 && (
            <span
              className={cx(s.lens, items[idx].primary && s.lensPrimary, bounce > 0 && (bounce % 2 ? s.wobbleA : s.wobbleB), dir < 0 && s.toLeft)}
              style={{ '--x': left / 100, '--w': lensW / 100 } as CSSProperties}
              aria-hidden
            />
          )}
          {items.map((it, i) => {
            const active = it.key === activeKey;
            return (
              <li key={it.key} className={s.item} style={{ flexGrow: grows[i] }}>
                <Link
                  to={it.to}
                  className={cx(s.tab, active && s.active, it.primary && s.primary)}
                  aria-current={active ? 'page' : undefined}
                  aria-label={it.label}
                  onClick={() => haptic(it.primary ? 'medium' : 'light')}
                >
                  <span className={s.icon} aria-hidden>
                    {it.icon}
                  </span>
                  {!it.primary && (
                    <span className={s.label} aria-hidden>
                      <span>{it.label}</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
