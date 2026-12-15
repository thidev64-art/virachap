import { useEffect, useRef, useState } from 'react';
import { cx } from '../../lib/cx';
import s from './OtpInput.module.css';

export interface OtpInputProps {
  length?: number;
  value: string;
  onChange: (v: string) => void;
  onComplete?: (v: string) => void;
  error?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  label?: string;
}

/** Code à usage unique : un seul <input> natif (autofill SMS) rendu en cases. */
export function OtpInput({ length = 6, value, onChange, onComplete, error, disabled, autoFocus = true, label = 'Code reçu par SMS' }: OtpInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  return (
    <div className={cx(s.wrap, error && s.error)} onClick={() => ref.current?.focus()}>
      <input
        ref={ref}
        className={s.input}
        value={value}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d*"
        maxLength={length}
        aria-label={label}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, '').slice(0, length);
          onChange(v);
          if (v.length === length) onComplete?.(v);
        }}
      />
      {Array.from({ length }, (_, i) => {
        const active = focused && (i === value.length || (i === length - 1 && value.length === length));
        return (
          <span key={i} className={cx(s.cell, value[i] && s.filled, active && s.active)} aria-hidden>
            {value[i] ?? ''}
            {active && !value[i] && <span className={s.caret} />}
          </span>
        );
      })}
    </div>
  );
}
