import { Check, X, RotateCcw } from 'lucide-react';
import { cx } from '../../lib/cx';
import { formatTime } from '../../lib/format';
import type { TimelineStep } from '../../lib/status';
import s from './StatusTimeline.module.css';

export function StatusTimeline({ steps, compact }: { steps: TimelineStep[]; compact?: boolean }) {
  return (
    <ol className={cx(s.timeline, compact && s.compact)}>
      {steps.map((step) => (
        <li key={step.key} className={cx(s.step, s[step.state])} aria-current={step.state === 'active' ? 'step' : undefined}>
          <span className={s.marker} aria-hidden>
            {step.state === 'done' && <Check />}
            {step.state === 'error' && <X />}
            {step.state === 'warning' && <RotateCcw />}
            {step.state === 'active' && <span className={s.pulse} />}
          </span>
          <span className={s.text}>
            <span className={s.title}>
              {step.title}
              {step.at && step.state !== 'pending' && <time className={s.time}>{formatTime(step.at)}</time>}
            </span>
            {!compact && <span className={s.desc}>{step.description}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
