import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { ChevronLeft } from '../design-system/icons';
import { cx } from '../lib/cx';
import { haptic } from '../lib/haptics';
import s from './Page.module.css';

export interface PageProps {
  /** Titre court, centré dans la barre */
  title?: ReactNode;
  /** Grand titre iOS : se réduit dans la barre au défilement */
  largeTitle?: ReactNode;
  back?: string | true;
  /** Libellé du bouton retour (iOS affiche le titre de l'écran précédent) */
  backLabel?: string;
  actions?: ReactNode;
  /** Barre d'application personnalisée (remplace titre, retour et actions) */
  appBar?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

/**
 * Écran standard façon UINavigationController : barre translucide collante,
 * grand titre qui se replie, contenu sur fond groupé et pied d'action collant.
 */
export function Page({ title, largeTitle, back, backLabel, actions, appBar, children, footer, className }: PageProps) {
  const navigate = useNavigate();
  const sentinel = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  /* Fond de la barre : dès que le contenu passe dessous (1er pixel), sinon il transparaît */
  const [underlap, setUnderlap] = useState(false);
  useEffect(() => {
    const onScroll = () => setUnderlap(window.scrollY > 0);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const barTitle = title ?? largeTitle;

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setScrolled(!e.isIntersecting), { rootMargin: '-44px 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [largeTitle]);

  const showSmallTitle = largeTitle ? scrolled : !!title;

  return (
    <div className={cx(s.page, footer ? s.withFooter : undefined, className)}>
      {appBar ? (
        <header className={cx(s.bar, s.appBar, underlap && s.barScrolled)}>{appBar}</header>
      ) : (
      <header className={cx(s.bar, underlap && s.barScrolled)}>
        <div className={s.side}>
          {back && (
            <button
              type="button"
              className={cx(s.back, 'lg')}
              aria-label={backLabel ? `Retour : ${backLabel}` : 'Retour'}
              onClick={() => {
                haptic('tap');
                if (back === true) navigate(-1);
                else navigate(back);
              }}
            >
              <ChevronLeft aria-hidden />
              {backLabel && <span>{backLabel}</span>}
            </button>
          )}
        </div>
        {barTitle && (
          <p className={cx(s.title, showSmallTitle && s.titleVisible)} aria-hidden={!!largeTitle}>
            {barTitle}
          </p>
        )}
        <div className={cx(s.side, s.right)}>{actions && <div className={cx(s.actions, 'lg')}>{actions}</div>}</div>
      </header>
      )}

      {largeTitle ? (
        <div ref={sentinel}>
          <h1 className={s.large}>{largeTitle}</h1>
        </div>
      ) : (
        <>
          <div ref={sentinel} className={s.sentinel} aria-hidden />
          {title && <h1 className="sr-only">{title}</h1>}
        </>
      )}

      <div className={s.content}>{children}</div>
      {footer && <div className={s.footer}>{footer}</div>}
    </div>
  );
}
