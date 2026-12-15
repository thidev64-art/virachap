import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { NETWORK_META, type Network } from '../../lib/network';
import s from './Badge.module.css';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent' | 'ink';

export function Badge({ tone = 'neutral', icon, children, className }: { tone?: BadgeTone; icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={cx(s.badge, s[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export interface NetworkBadgeProps {
  network: Network;
  variant?: 'solid' | 'soft' | 'outline';
  size?: 'sm' | 'md';
  /** Affiche aussi le nom commercial (ex. « Mixx by Yas ») */
  withBrand?: boolean;
  className?: string;
}

/** Badge texte aux couleurs du réseau (aucun logo tiers). */
export function NetworkBadge({ network, variant = 'solid', size = 'md', withBrand, className }: NetworkBadgeProps) {
  const meta = NETWORK_META[network];
  return (
    <span className={cx(s.net, s[`net-${variant}`], s[`net-${size}`], network === 'TMONEY' ? s.tmoney : s.flooz, className)}>
      <span className={s.mark} aria-hidden />
      {meta.label}
      {withBrand && <span className={s.brand}>· {meta.brand}</span>}
    </span>
  );
}
