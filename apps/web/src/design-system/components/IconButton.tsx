import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import s from './IconButton.module.css';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Libellé accessible obligatoire */
  label: string;
  icon: ReactNode;
  variant?: 'surface' | 'ink' | 'accent' | 'ghost' | 'glass';
  size?: 'sm' | 'md' | 'lg';
  /** Affiche le libellé sous l'icône */
  showLabel?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, variant = 'surface', size = 'md', showLabel, className, onClick, type = 'button', ...rest },
  ref,
) {
  const btn = (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={showLabel ? undefined : label}
      className={cx(s.btn, s[variant], s[size], !showLabel && className)}
      onClick={(e) => {
        haptic('tap');
        onClick?.(e);
      }}
      {...rest}
    >
      {icon}
    </button>
  );
  if (!showLabel) return btn;
  return (
    <span className={cx(s.withLabel, className)}>
      {btn}
      <span className={s.label} aria-hidden>
        {label}
      </span>
    </span>
  );
});
