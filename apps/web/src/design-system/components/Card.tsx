import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../../lib/cx';
import s from './Card.module.css';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'surface' | 'ink' | 'accent' | 'outline' | 'sunken';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  radius?: 'md' | 'lg' | 'xl';
  /** Rend la carte cliquable (élément <button>) */
  onPress?: () => void;
  children?: ReactNode;
}

export function Card({ variant = 'surface', padding = 'md', radius = 'lg', onPress, className, children, ...rest }: CardProps) {
  const cls = cx(s.card, s[variant], s[`p-${padding}`], s[`r-${radius}`], onPress && s.pressable, className);
  if (onPress) {
    return (
      <button type="button" className={cls} onClick={onPress} {...(rest as HTMLAttributes<HTMLButtonElement>)}>
        {children}
      </button>
    );
  }
  return (
    <div className={cls} {...rest}>
      {children}
    </div>
  );
}

export function SectionHeader({ title, action }: { title: ReactNode; action?: ReactNode }) {
  return (
    <div className={s.section}>
      <h2 className={s.sectionTitle}>{title}</h2>
      {action}
    </div>
  );
}
