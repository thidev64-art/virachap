import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { detectNetwork, toLocalDigits } from '../../lib/network';
import { formatPhone } from '../../lib/format';
import { NetworkBadge } from './Badge';
import s from './Input.module.css';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label: string;
  hint?: ReactNode;
  error?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  hideLabel?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, leading, trailing, hideLabel, className, id, ...rest },
  ref,
) {
  const auto = useId();
  const inputId = id ?? auto;
  const descId = `${inputId}-desc`;
  return (
    <div className={cx(s.field, className)}>
      <label htmlFor={inputId} className={cx(s.label, hideLabel && 'sr-only')}>
        {label}
      </label>
      <div className={cx(s.control, error ? s.invalid : undefined)}>
        {leading && <span className={s.leading}>{leading}</span>}
        <input
          ref={ref}
          id={inputId}
          className={s.input}
          aria-invalid={!!error || undefined}
          aria-describedby={hint || error ? descId : undefined}
          {...rest}
        />
        {trailing && <span className={s.trailing}>{trailing}</span>}
      </div>
      {(error || hint) && (
        <p id={descId} className={cx(s.desc, error ? s.errorText : undefined)} role={error ? 'alert' : undefined}>
          {error || hint}
        </p>
      )}
    </div>
  );
});

export interface PhoneInputProps extends Omit<InputProps, 'value' | 'onChange' | 'leading' | 'trailing' | 'label'> {
  label?: string;
  /** Chiffres locaux (8 max) */
  value: string;
  onChange: (localDigits: string) => void;
  /** Affiche le badge réseau détecté */
  showNetwork?: boolean;
  trailing?: ReactNode;
}

/** Saisie d'un numéro togolais : indicatif +228 fixe, groupage 2 par 2, détection du réseau. */
export const PhoneInput = forwardRef<HTMLInputElement, PhoneInputProps>(function PhoneInput(
  { label = 'Numéro de téléphone', value, onChange, showNetwork = true, trailing, ...rest },
  ref,
) {
  const network = detectNetwork(value);
  return (
    <Input
      ref={ref}
      label={label}
      type="tel"
      inputMode="numeric"
      autoComplete="tel-national"
      placeholder="90 00 00 00"
      value={formatPhone(value, { withCountry: false })}
      onChange={(e) => onChange(toLocalDigits(e.target.value))}
      leading={
        <span className={s.prefix}>
          <span className={s.flag} aria-hidden>
            <i />
            <i />
            <i />
          </span>
          +228
        </span>
      }
      trailing={trailing ?? (showNetwork && network ? <NetworkBadge network={network} size="sm" /> : undefined)}
      {...rest}
    />
  );
});
