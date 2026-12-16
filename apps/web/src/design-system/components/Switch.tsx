import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import s from './Switch.module.css';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Libellé accessible */
  label: string;
  disabled?: boolean;
  className?: string;
}

/** Interrupteur UISwitch (51 × 31). */
export function Switch({ checked, onChange, label, disabled, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cx(s.switch, checked && s.on, className)}
      onClick={(e) => {
        e.stopPropagation();
        haptic('light');
        onChange(!checked);
      }}
    >
      <span className={s.knob} />
    </button>
  );
}
