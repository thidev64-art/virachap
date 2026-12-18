/**
 * Contrôle segmenté du tableau de bord : capsule claire + pilule active noire qui glisse (220 ms).
 * `Pills` pour un choix (période, filtres), `NavPills` pour la navigation (liens du routeur).
 */
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import s from './admin.module.css';

/** Position de la pilule active, recalculée au redimensionnement. */
function useThumb(index: number, count: number) {
  const wrap = useRef<HTMLDivElement>(null);
  const items = useRef<Array<HTMLElement | null>>([]);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  // Première mesure sans animation : la pilule apparaît en place, puis glisse ensuite.
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const el = index >= 0 ? items.current[index] : null;
      setThumb(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (wrap.current) ro.observe(wrap.current);
    const id = requestAnimationFrame(() => setReady(true));
    return () => {
      ro.disconnect();
      cancelAnimationFrame(id);
    };
  }, [index, count]);

  // Garde l'onglet actif visible quand la capsule défile (petits écrans).
  useLayoutEffect(() => {
    const el = index >= 0 ? items.current[index] : null;
    const w = wrap.current;
    if (el && w && w.scrollWidth > w.clientWidth) w.scrollTo({ left: el.offsetLeft - (w.clientWidth - el.offsetWidth) / 2 });
  }, [index]);

  const thumbEl = (
    <span
      className={cx(s.segThumb, ready && s.segThumbAnimated)}
      style={thumb ? { transform: `translateX(${thumb.x}px)`, width: thumb.w } : { opacity: 0, width: 0 }}
      aria-hidden
    />
  );
  return { wrap, items, thumbEl };
}

export interface PillOption<T extends string> {
  value: T;
  label: ReactNode;
}

export function Pills<T extends string>({
  options,
  value,
  onChange,
  label,
  size = 'sm',
  className,
}: {
  options: PillOption<T>[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const index = options.findIndex((o) => o.value === value);
  const { wrap, items, thumbEl } = useThumb(index, options.length);

  function onKey(e: KeyboardEvent, i: number) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length;
    onChange(options[next]!.value);
    items.current[next]?.focus();
  }

  return (
    <div ref={wrap} className={cx(s.seg, size === 'md' && s.segMd, className)} role="radiogroup" aria-label={label}>
      {thumbEl}
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            items.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={i === index}
          tabIndex={i === index || (index < 0 && i === 0) ? 0 : -1}
          className={cx(s.segItem, i === index && s.segActive)}
          onClick={() => {
            if (o.value !== value) haptic('light');
            onChange(o.value);
          }}
          onKeyDown={(e) => onKey(e, i)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export interface NavItem {
  to: string;
  label: string;
  end?: boolean;
}

const matches = (pathname: string, n: NavItem) => (n.end ? pathname === n.to || pathname === `${n.to}/` : pathname === n.to || pathname.startsWith(`${n.to}/`));

/** Navigation en capsule : aucun onglet actif si la page n'y figure pas (ex. Alertes). */
export function NavPills({ items: nav, label, className }: { items: NavItem[]; label: string; className?: string }) {
  const { pathname } = useLocation();
  const index = nav.findIndex((n) => matches(pathname, n));
  const { wrap, items, thumbEl } = useThumb(index, nav.length);
  return (
    <nav ref={wrap} className={cx(s.seg, s.segNav, className)} aria-label={label}>
      {thumbEl}
      {nav.map((n, i) => (
        <Link
          key={n.to}
          to={n.to}
          ref={(el) => {
            items.current[i] = el;
          }}
          aria-current={i === index ? 'page' : undefined}
          className={cx(s.segItem, i === index && s.segActive)}
          onClick={() => i !== index && haptic('light')}
        >
          {n.label}
        </Link>
      ))}
    </nav>
  );
}
