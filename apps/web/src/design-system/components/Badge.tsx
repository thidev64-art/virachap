import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { NETWORK_META, type Network } from '../../lib/network';
import { NetworkLogo } from './NetworkLogo';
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

/** Badge aux couleurs du réseau, avec le logo officiel de l’opérateur. */
export function NetworkBadge({ network, variant = 'solid', size = 'md', withBrand, className }: NetworkBadgeProps) {
  const meta = NETWORK_META[network];
  return (
    <span className={cx(s.net, s[`net-${variant}`], s[`net-${size}`], network === 'TMONEY' ? s.tmoney : s.flooz, className)}>
      <NetworkLogo network={network} size={size === 'sm' ? 16 : 20} className={s.mark} />
      {meta.label}
      {withBrand && <span className={s.brand}>· {meta.brand}</span>}
    </span>
  );
}
