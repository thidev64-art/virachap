import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { cx } from '../../lib/cx';
import { BrandMark } from './BrandMark';
import { Skeleton } from './Feedback';
import s from './QrCode.module.css';

/** QR code SVG généré localement (aucun service externe). */
export function QrCode({ value, size = 220, label, className }: { value: string; size?: number; label: string; className?: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toString(value, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0E0F0CFF', light: '#FFFFFF00' } })
      .then((out) => alive && setSvg(out))
      .catch(() => alive && setSvg(null));
    return () => {
      alive = false;
    };
  }, [value]);
  return (
    <div className={cx(s.qr, className)} style={{ width: size, height: size }} role="img" aria-label={label}>
      {svg ? <div className={s.svg} dangerouslySetInnerHTML={{ __html: svg }} /> : <Skeleton width={size} height={size} radius={16} />}
      <span className={s.logo} aria-hidden>
        <BrandMark size={40} />
      </span>
    </div>
  );
}
