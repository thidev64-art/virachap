import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import s from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'pill' | 'accent' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  block?: boolean;
  icon?: ReactNode;
  iconRight?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, block, icon, iconRight, className, children, disabled, onClick, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(s.btn, s[variant], s[size], block && s.block, loading && s.loading, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={(e) => {
        haptic('tap');
        onClick?.(e);
      }}
      {...rest}
    >
      {loading && <span className={s.spinner} aria-hidden />}
      <span className={s.content}>
        {icon && <span className={s.icon}>{icon}</span>}
        {children && <span>{children}</span>}
        {iconRight && <span className={s.icon}>{iconRight}</span>}
      </span>
    </button>
  );
});

export function Spinner({ size = 20, className }: { size?: number; className?: string }) {
  return <span className={cx(s.spinner, s.standalone, className)} style={{ width: size, height: size }} role="status" aria-label="Chargement" />;
}
