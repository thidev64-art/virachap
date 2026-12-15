import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cx } from '../../lib/cx';
import s from './ListItem.module.css';

export interface ListItemProps {
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  chevron?: boolean;
  className?: string;
  danger?: boolean;
}

export function ListItem({ leading, title, subtitle, trailing, onClick, chevron, className, danger }: ListItemProps) {
  const inner = (
    <>
      {leading && <span className={s.leading}>{leading}</span>}
      <span className={s.body}>
        <span className={cx(s.title, danger && s.danger)}>{title}</span>
        {subtitle && <span className={s.subtitle}>{subtitle}</span>}
      </span>
      {trailing && <span className={s.trailing}>{trailing}</span>}
      {chevron && <ChevronRight className={s.chevron} aria-hidden />}
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={cx(s.item, s.interactive, className)} onClick={onClick}>
        {inner}
      </button>
    );
  }
  return <div className={cx(s.item, className)}>{inner}</div>;
}

export function ListGroup({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx(s.group, className)}>{children}</div>;
}
