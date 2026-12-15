import { useEffect, useRef, useState } from 'react';
import { Delete } from 'lucide-react';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import { DIGIT_KEYS, keyFromKeyboard, type KeypadKey } from '../../lib/keypad';
import s from './NumericKeypad.module.css';

export interface NumericKeypadProps {
  onKey: (key: KeypadKey) => void;
  /** 'amount' : touche 000 en bas à gauche ; 'pin' : case vide */
  mode?: 'amount' | 'pin';
  /** Écoute aussi le clavier physique */
  captureKeyboard?: boolean;
  disabled?: boolean;
  className?: string;
}

/** Clavier numérique arrondi : la touche pressée passe en lime. */
export function NumericKeypad({ onKey, mode = 'amount', captureKeyboard = true, disabled, className }: NumericKeypadProps) {
  const [flash, setFlash] = useState<KeypadKey | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const longPress = useRef<number | undefined>(undefined);
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;

  const press = (key: KeypadKey) => {
    if (disabled) return;
    haptic('tap');
    setFlash(key);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setFlash(null), 160);
    onKeyRef.current(key);
  };
  const pressRef = useRef(press);
  pressRef.current = press;

  useEffect(() => {
    if (!captureKeyboard) return;
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = keyFromKeyboard(e);
      if (key) {
        e.preventDefault();
        pressRef.current(key);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [captureKeyboard]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const keys: Array<KeypadKey | null> = [...DIGIT_KEYS, mode === 'amount' ? '000' : null, '0', 'back'];

  return (
    <div className={cx(s.pad, className)} role="group" aria-label="Clavier numérique">
      {keys.map((k, i) =>
        k === null ? (
          <span key={`empty-${i}`} aria-hidden />
        ) : (
          <button
            key={k}
            type="button"
            className={cx(s.key, k === 'back' && s.back, flash === k && s.flash)}
            disabled={disabled}
            aria-label={k === 'back' ? 'Effacer' : k === '000' ? 'Trois zéros' : k}
            onClick={() => press(k)}
            onPointerDown={() => {
              if (k !== 'back') return;
              window.clearTimeout(longPress.current);
              longPress.current = window.setTimeout(() => {
                haptic('medium');
                onKeyRef.current('clear');
              }, 600);
            }}
            onPointerUp={() => window.clearTimeout(longPress.current)}
            onPointerLeave={() => window.clearTimeout(longPress.current)}
          >
            {k === 'back' ? <Delete aria-hidden /> : k}
          </button>
        ),
      )}
    </div>
  );
}
