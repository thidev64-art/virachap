import { cx } from '../../lib/cx';
import { CURRENCY, formatNumber } from '../../lib/format';
import s from './AmountDisplay.module.css';

export interface AmountDisplayProps {
  amount: number;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Masque le montant (œil fermé) */
  hidden?: boolean;
  /** Curseur clignotant (saisie au clavier) */
  cursor?: boolean;
  /** Affiche un montant vide en gris (placeholder 0) */
  placeholder?: boolean;
  currency?: boolean;
  className?: string;
  tone?: 'default' | 'muted' | 'inverse';
}

export function AmountDisplay({ amount, size = 'md', hidden, cursor, placeholder, currency = true, className, tone = 'default' }: AmountDisplayProps) {
  const text = hidden ? '••• •••' : formatNumber(amount);
  // Taille adaptative pour les grands montants
  const shrink = size === 'xl' && text.length > 7 ? (text.length > 9 ? s.shrink2 : s.shrink1) : undefined;
  return (
    <span className={cx(s.amount, s[size], s[tone], shrink, className)} aria-label={hidden ? 'Montant masqué' : `${amount} francs CFA`}>
      <span className={cx(s.value, 'tabular', placeholder && amount === 0 && s.placeholder)} key={size === 'xl' ? text : undefined}>
        {text}
      </span>
      {cursor && <span className={s.cursor} aria-hidden />}
      {currency && <span className={s.currency}>{CURRENCY}</span>}
    </span>
  );
}
