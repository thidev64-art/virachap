import { cx } from '../../lib/cx';
import { initials } from '../../lib/format';
import type { Network } from '../../lib/network';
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
  name: string;
  size?: number;
  network?: Network | null;
  className?: string;
  /** Contour lime (sélection) */
  ring?: boolean;
}

export function Avatar({ name, size = 44, network, className, ring }: AvatarProps) {
  const [bg, fg] = HUES[hash(name) % HUES.length];
  return (
    <span
      className={cx(s.avatar, ring && s.ring, className)}
      style={{ width: size, height: size, background: bg, color: fg, fontSize: Math.round(size * 0.36) }}
      aria-hidden
    >
      {initials(name)}
      {network && <NetworkLogo network={network} size={Math.max(16, Math.round(size * 0.4))} ring className={s.dot} />}
    </span>
  );
}
