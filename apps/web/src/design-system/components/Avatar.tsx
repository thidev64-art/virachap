import { useState } from 'react';
import { cx } from '../../lib/cx';
import { initials } from '../../lib/format';
import type { Network } from '../../lib/network';
import { Person } from '../icons';
import { NetworkLogo } from './NetworkLogo';
import s from './Avatar.module.css';

const HUES = [
  ['#FFE3A3', '#5A3B00'],
  ['#D7E3FF', '#0E2E85'],
  ['#E7F9B0', '#314000'],
  ['#FFD6D2', '#7A1C14'],
  ['#E6DCFF', '#3A1F7A'],
  ['#CFF3E6', '#0D4A35'],
  ['#FFE0F0', '#6E1846'],
] as const;

function hash(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export interface AvatarProps {
  /** Nom affiché, pseudo ou numéro (sert aussi à choisir la couleur) */
  name: string;
  /** Photo de profil */
  src?: string | null;
  size?: number;
  network?: Network | null;
  className?: string;
  /** Contour lime (sélection) */
  ring?: boolean;
}

/**
 * Photo si disponible ; sinon initiales du nom ; sinon (numéro seul, pas de nom) une silhouette :
 * on n'affiche jamais de chiffres tirés du numéro.
 */
export function Avatar({ name, src, size = 44, network, className, ring }: AvatarProps) {
  const [broken, setBroken] = useState<string | null>(null);
  const [bg, fg] = HUES[hash(name) % HUES.length];
  const clean = name.trim().replace(/^@/, '');
  const isNumber = !clean || /^\+?[\d\s•]+$/.test(clean);
  const photo = src && broken !== src ? src : null;
  return (
    <span
      className={cx(s.avatar, ring && s.ring, className)}
      style={{ width: size, height: size, background: bg, color: fg, fontSize: Math.round(size * 0.36) }}
      aria-hidden
    >
      {photo ? (
        <img className={s.photo} src={photo} alt="" draggable={false} onError={() => setBroken(photo)} />
      ) : isNumber ? (
        <Person size={Math.round(size * 0.5)} className={s.person} />
      ) : (
        initials(clean)
      )}
      {network && <NetworkLogo network={network} size={Math.max(16, Math.round(size * 0.4))} ring className={s.dot} />}
    </span>
  );
}
