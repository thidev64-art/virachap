import type { CSSProperties, ReactNode } from 'react';
import { cx } from '../../lib/cx';
import s from './Feedback.module.css';

export function Skeleton({ width = '100%', height = 16, radius = 8, circle, className, style }: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  circle?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      className={cx(s.skeleton, className)}
      style={{ width: circle ? height : width, height, borderRadius: circle ? '50%' : radius, ...style }}
      aria-hidden
    />
  );
}

/** Ligne de liste en chargement */
export function SkeletonRow() {
  return (
    <div className={s.row} aria-hidden>
      <Skeleton circle height={40} />
      <div className={s.rowText}>
        <Skeleton width="55%" height={14} />
        <Skeleton width="35%" height={12} />
      </div>
      <Skeleton width={72} height={14} />
    </div>
  );
}

export function EmptyState({ icon, title, description, action, className }: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx(s.empty, className)}>
      {icon && <div className={s.emptyIcon}>{icon}</div>}
      <p className={s.emptyTitle}>{title}</p>
      {description && <p className={s.emptyDesc}>{description}</p>}
      {action}
    </div>
  );
}
