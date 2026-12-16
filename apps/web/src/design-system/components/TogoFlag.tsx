import { useId } from 'react';

/**
 * Drapeau du Togo : 5 bandes vert/jaune, canton rouge carré (hauteur de 3 bandes)
 * et étoile blanche à cinq branches. Proportions officielles ≈ 1:1,618.
 */
export function TogoFlag({ width = 24, className }: { width?: number; className?: string }) {
  const clip = `tg-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <svg
      viewBox="0 0 81 50"
      width={width}
      height={Math.round((width * 50) / 81)}
      className={className}
      aria-hidden
      focusable="false"
    >
      <defs>
        <clipPath id={clip}>
          <rect width="81" height="50" rx="7" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <rect width="81" height="50" fill="#006A4E" />
        <rect y="10" width="81" height="10" fill="#FFCE00" />
        <rect y="30" width="81" height="10" fill="#FFCE00" />
        <rect width="30" height="30" fill="#D21034" />
        <polygon
          fill="#FFFFFF"
          points="15,5.5 17.13,12.06 24.04,12.06 18.45,16.12 20.58,22.69 15,18.63 9.42,22.69 11.55,16.12 5.96,12.06 12.87,12.06"
        />
        <rect x="0.75" y="0.75" width="79.5" height="48.5" rx="6.5" fill="none" stroke="rgba(0,0,0,0.14)" strokeWidth="1.5" />
      </g>
    </svg>
  );
}
