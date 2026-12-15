import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { ChevronLeft } from '../design-system/icons';
import { IconButton } from '../design-system';
import { cx } from '../lib/cx';
import s from './Page.module.css';

export interface PageProps {
  title?: ReactNode;
  /** Titre en grand sous la barre */
  largeTitle?: ReactNode;
  back?: string | true;
  actions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

export function Page({ title, largeTitle, back, actions, children, footer, className }: PageProps) {
  const navigate = useNavigate();
  return (
    <div className={cx(s.page, footer ? s.withFooter : undefined, className)}>
      {(title || back || actions) && (
        <header className={s.bar}>
          <div className={s.side}>
            {back && (
              <IconButton
                label="Retour"
                icon={<ChevronLeft />}
                onClick={() => (back === true ? navigate(-1) : navigate(back))}
              />
            )}
          </div>
          {title && <h1 className={s.title}>{title}</h1>}
          <div className={cx(s.side, s.right)}>{actions}</div>
        </header>
      )}
      {largeTitle && <h1 className={s.large}>{largeTitle}</h1>}
      <div className={s.content}>{children}</div>
      {footer && <div className={s.footer}>{footer}</div>}
    </div>
  );
}
