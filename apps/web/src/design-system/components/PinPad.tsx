import { useState } from 'react';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import { applyPinKey } from '../../lib/keypad';
import { Spinner } from './Button';
import { NumericKeypad } from './NumericKeypad';
import s from './PinPad.module.css';

export interface PinPadProps {
  title?: string;
  subtitle?: string;
  length?: number;
  /** Appelé quand les N chiffres sont saisis. Retourner false pour signaler une erreur (secousse + remise à zéro). */
  onComplete: (pin: string) => void | boolean | Promise<void | boolean>;
  error?: string | null;
  busy?: boolean;
  className?: string;
}

/** Saisie de PIN (4 chiffres, points) avec clavier et animation d'erreur. */
export function PinPad({ title = 'Entrez votre PIN', subtitle, length = 4, onComplete, error, busy, className }: PinPadProps) {
  const [pin, setPin] = useState('');
  const [shake, setShake] = useState(0);


  const onKey: Parameters<typeof NumericKeypad>[0]['onKey'] = (key) => {
    if (busy) return;
    const { value } = applyPinKey(pin, key, length);
    setPin(value);
    if (value.length === length && pin.length !== length) {
      window.setTimeout(async () => {
        const ok = await onComplete(value);
        if (ok === false) {
          haptic('error');
          setShake((n) => n + 1);
          setPin('');
        }
      }, 120);
    }
  };

  return (
    <div className={cx(s.wrap, className)}>
      <div className={s.head}>
        <p className={s.title}>{title}</p>
        {subtitle && <p className={s.subtitle}>{subtitle}</p>}
      </div>
      <div key={shake} className={cx(s.dots, shake > 0 && s.shake)} role="img" aria-label={`${pin.length} chiffre(s) saisi(s) sur ${length}`}>
        {Array.from({ length }, (_, i) => (
          <span key={i} className={cx(s.dot, i < pin.length && s.filled, error && s.err)} />
        ))}
        {busy && <Spinner size={18} className={s.spin} />}
      </div>
      <p className={s.error} role="alert">
        {error ?? ' '}
      </p>
      <NumericKeypad mode="pin" onKey={onKey} disabled={busy} />
    </div>
  );
}
