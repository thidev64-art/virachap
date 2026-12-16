import { useId } from 'react';
import brandIcon from '../../assets/brand/virachap-icon.png';
import { cx } from '../../lib/cx';
import s from './BrandMark.module.css';

export interface BrandMarkProps {
  size?: number;
  /** '3d' utilise le rendu studio Liquid Glass (3C), 'vector' le tracé SVG pur. */
  variant?: '3d' | 'vector';
  /** Ajoute une ombre portée douce sous l'icône. */
  elevated?: boolean;
  className?: string;
}

/** Icône officielle ViraChap — Sculpted Jewel Liquid Glass. */
export function BrandMark({ size = 32, variant = '3d', elevated, className }: BrandMarkProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const id = (k: string) => `vc-bm-${k}-${uid}`;

  if (variant === '3d') {
    return (
      <span
        className={cx(s.mark, elevated && s.elevated, className)}
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.232) }}
        aria-hidden
      >
        <img src={brandIcon} alt="" width={size} height={size} draggable={false} />
      </span>
    );
  }

  return (
    <span className={cx(s.mark, elevated && s.elevated, className)} style={{ width: size, height: size, borderRadius: Math.round(size * 0.232) }} aria-hidden>
      <svg viewBox="0 0 512 512" width={size} height={size} fill="none">
        <defs>
          <linearGradient id={id('bg')} x1="64" y1="24" x2="448" y2="488" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#2E3034" />
            <stop offset="0.5" stopColor="#191A1C" />
            <stop offset="1" stopColor="#0D0E0F" />
          </linearGradient>
          <linearGradient id={id('gold')} x1="92" y1="152" x2="210" y2="360" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#F0D19B" />
            <stop offset="0.5" stopColor="#C9A265" />
            <stop offset="1" stopColor="#8B6837" />
          </linearGradient>
          <linearGradient id={id('frost')} x1="154" y1="112" x2="340" y2="400" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.92" />
            <stop offset="1" stopColor="#C4C5BE" stopOpacity="0.72" />
          </linearGradient>
          <linearGradient id={id('glass')} x1="224" y1="76" x2="430" y2="436" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.32" />
            <stop offset="0.5" stopColor="#FFFFFF" stopOpacity="0.08" />
            <stop offset="1" stopColor="#0E0F0C" stopOpacity="0.36" />
          </linearGradient>
        </defs>
        <rect width="512" height="512" rx="118" fill={`url(#${id('bg')})`} />
        <rect x="86" y="148" width="116" height="216" rx="30" fill={`url(#${id('gold')})`} />
        <path
          d="M180 112H252C269 112 284 121 293 135L352 230C362 246 362 266 352 282L293 377C284 391 269 400 252 400H180C160 400 144 384 144 364V148C144 128 160 112 180 112Z"
          fill={`url(#${id('frost')})`}
        />
        <path
          d="M250 118C266 118 280 126 288 139L346 232C355 247 355 265 346 280L288 373C280 386 266 394 250 394"
          stroke="#D4FF3A"
          strokeWidth="14"
          strokeLinecap="round"
        />
        <path
          d="M258 76H322C340 76 357 86 366 102L436 226C447 245 447 267 436 286L366 410C357 426 340 436 322 436H258C230 436 213 405 227 381L282 286C293 267 293 245 282 226L227 131C213 107 230 76 258 76Z"
          fill={`url(#${id('glass')})`}
          stroke="rgba(255,255,255,0.72)"
          strokeWidth="9"
        />
      </svg>
    </span>
  );
}

export interface WordmarkProps {
  size?: 'sm' | 'md' | 'lg';
  withMark?: boolean;
  className?: string;
}

/** Signature complète ViraChap (icône + typographie). */
export function Wordmark({ size = 'md', withMark = true, className }: WordmarkProps) {
  const iconSize = size === 'sm' ? 24 : size === 'lg' ? 40 : 30;
  return (
    <span className={cx(s.wordmark, s[size], className)}>
      {withMark && <BrandMark size={iconSize} />}
      <span className={s.text}>
        Vira<b>Chap</b>
      </span>
    </span>
  );
}
