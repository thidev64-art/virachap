import type { ReactNode } from 'react';
import { ChevronRight } from '../icons';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import s from './ListItem.module.css';

export interface ListItemProps {
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Valeur à droite (texte secondaire, badge, interrupteur…) */
  trailing?: ReactNode;
  onClick?: () => void;
  chevron?: boolean;
  className?: string;
  danger?: boolean;
  /** Titre centré et teinté (ex. « Se déconnecter ») */
  centered?: boolean;
}

/** Cellule UITableView : surlignage à l'appui, séparateur aligné sur le texte. */
export function ListItem({ leading, title, subtitle, trailing, onClick, chevron, className, danger, centered }: ListItemProps) {
  const inner = (
    <>
      {leading && <span className={s.leading}>{leading}</span>}
      <span className={s.main}>
        <span className={cx(s.body, centered && s.centered)}>
          <span className={cx(s.title, danger && s.danger, centered && s.tinted)}>{title}</span>
          {subtitle && <span className={s.subtitle}>{subtitle}</span>}
        </span>
        {trailing && <span className={s.trailing}>{trailing}</span>}
        {chevron && <ChevronRight className={s.chevron} aria-hidden />}
      </span>
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        className={cx(s.item, s.interactive, className)}
        onClick={() => {
          haptic('tap');
          onClick();
        }}
      >
        {inner}
      </button>
    );
  }
  return <div className={cx(s.item, className)}>{inner}</div>;
}

/** Groupe de cellules à coins arrondis (style « inset grouped »). */
export function ListGroup({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx(s.group, className)}>{children}</div>;
}

/** Section iOS : en-tête discret, groupe de cellules, note de bas. */
export function ListSection({
  header,
  footer,
  action,
  children,
  className,
}: {
  header?: ReactNode;
  footer?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx(s.section, className)}>
      {(header || action) && (
        <div className={s.sectionHead}>
          {header && <h2 className={s.sectionTitle}>{header}</h2>}
          {action}
        </div>
      )}
      <ListGroup>{children}</ListGroup>
      {footer && <p className={s.sectionFoot}>{footer}</p>}
    </section>
  );
}

export type IconTileTone = 'ink' | 'lime' | 'green' | 'blue' | 'indigo' | 'orange' | 'red' | 'gray' | 'yellow' | 'teal';

/** Pastille d'icône des Réglages iOS (carré arrondi coloré, glyphe blanc). */
export function IconTile({ icon, tone = 'gray', size = 30 }: { icon: ReactNode; tone?: IconTileTone; size?: number }) {
  return (
    <span className={cx(s.tile, s[`tile-${tone}`])} style={{ width: size, height: size, borderRadius: Math.round(size * 0.24) }} aria-hidden>
      {icon}
    </span>
  );
}
