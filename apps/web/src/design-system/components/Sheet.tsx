import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cx } from '../../lib/cx';
import { IconButton } from './IconButton';
import s from './Sheet.module.css';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  /** Empêche la fermeture (ex. pendant un envoi) */
  locked?: boolean;
  className?: string;
}

/** Feuille modale ancrée en bas, glisser vers le bas pour fermer. */
export function Sheet({ open, onClose, title, children, locked, className }: SheetProps) {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const [drag, setDrag] = useState(0);
  const start = useRef<number | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (open) {
      restoreFocus.current = document.activeElement as HTMLElement | null;
      setMounted(true);
      setClosing(false);
    } else if (mounted) {
      setClosing(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!mounted || closing) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const t = window.setTimeout(() => panel.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !locked) onClose();
      if (e.key === 'Tab' && panel.current) {
        const f = panel.current.querySelectorAll<HTMLElement>('button:not(:disabled), input, [href], [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [mounted, closing, locked, onClose]);

  if (!mounted) return null;

  const finish = () => {
    if (closing) {
      setMounted(false);
      setClosing(false);
      setDrag(0);
      restoreFocus.current?.focus?.();
    }
  };

  return createPortal(
    <div className={cx(s.root, closing && s.closing)}>
      <div className={s.backdrop} onClick={() => !locked && onClose()} aria-hidden />
      <div
        ref={panel}
        className={cx(s.panel, className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        style={drag ? { transform: `translateY(${drag}px)`, transition: 'none' } : undefined}
        onAnimationEnd={(e) => e.target === e.currentTarget && finish()}
      >
        <div
          className={s.grabber}
          onPointerDown={(e) => {
            if (locked) return;
            start.current = e.clientY;
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => start.current !== null && setDrag(Math.max(0, e.clientY - start.current))}
          onPointerUp={() => {
            if (drag > 110) onClose();
            setDrag(0);
            start.current = null;
          }}
        >
          <span className={s.handle} />
        </div>
        {(title || !locked) && (
          <div className={s.header}>
            {title ? (
              <h2 id={titleId} className={s.title}>
                {title}
              </h2>
            ) : (
              <span />
            )}
            {!locked && <IconButton label="Fermer" icon={<X />} size="sm" variant="ghost" onClick={onClose} />}
          </div>
        )}
        <div className={s.body}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}
