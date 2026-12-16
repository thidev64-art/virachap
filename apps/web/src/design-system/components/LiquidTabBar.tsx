import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import s from './LiquidTabBar.module.css';

export interface TabItem {
  key: string;
  to: string;
  label: string;
  icon: ReactNode;
  /** Action mise en avant (icône accentuée quand inactive) */
  primary?: boolean;
}

export interface LiquidTabBarProps {
  items: TabItem[];
  activeKey: string | null;
  className?: string;
  /** Position statique (pour le style guide) */
  inline?: boolean;
}

/**
 * Barre d'onglets flottante : capsule sombre compacte et centrée.
 * L'onglet actif devient une pastille claire avec icône + libellé ;
 * les autres n'affichent que leur icône. La pastille s'élargit en douceur.
 */
export function LiquidTabBar({ items, activeKey, className, inline }: LiquidTabBarProps) {
  return (
    <nav className={cx(s.bar, inline && s.inline, className)} aria-label="Navigation principale">
      <ul className={s.list}>
        {items.map((it) => {
          const active = it.key === activeKey;
          return (
            <li key={it.key}>
              <Link
                to={it.to}
                className={cx(s.tab, active && s.active, it.primary && s.primary)}
                aria-current={active ? 'page' : undefined}
                aria-label={it.label}
                onClick={() => haptic('light')}
              >
                <span className={s.icon} aria-hidden>
                  {it.icon}
                </span>
                <span className={s.label} aria-hidden>
                  <span>{it.label}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
