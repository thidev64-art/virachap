import { COUNTRY_CODE, toLocalDigits } from './network';

/** Espace insécable utilisée comme séparateur de milliers (format FR). */
export const NBSP = ' ';
export const CURRENCY = 'FCFA';

/** 25000 → "25 000" (espaces insécables), montants entiers uniquement. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const n = Math.trunc(value);
  const sign = n < 0 ? '-' : '';
  const digits = String(Math.abs(n));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
}

/** 25000 → "25 000 FCFA" ; `signed` ajoute + / − */
export function formatAmount(value: number, opts: { signed?: boolean; currency?: boolean } = {}): string {
  const { signed = false, currency = true } = opts;
  const abs = formatNumber(Math.abs(value));
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  return `${sign}${abs}${currency ? NBSP + CURRENCY : ''}`;
}

/** "25 000 FCFA" / "25000" → 25000 */
export function parseAmount(input: string): number {
  const d = input.replace(/\D/g, '');
  return d ? parseInt(d, 10) : 0;
}

/** "+22890123456" → "+228 90 12 34 56" */
export function formatPhone(msisdn: string, opts: { withCountry?: boolean } = {}): string {
  const { withCountry = true } = opts;
  const local = toLocalDigits(msisdn);
  const grouped = local.replace(/(\d{2})(?=\d)/g, `$1 `).trim();
  return withCountry ? `${COUNTRY_CODE} ${grouped}` : grouped;
}

/** "+22890123456" → "•• •• 34 56" */
export function maskPhone(msisdn: string): string {
  const local = toLocalDigits(msisdn);
  return `•• •• ${local.slice(4, 6)} ${local.slice(6, 8)}`;
}

const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];

const MONTHS_SHORT = [
  'janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin',
  'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.',
];

export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Décembre 2026" */
export function formatMonth(date: Date | string): string {
  const d = new Date(date);
  return `${capitalize(MONTHS[d.getMonth()])} ${d.getFullYear()}`;
}

export function monthKey(date: Date | string): string {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatTime(date: Date | string): string {
  const d = new Date(date);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "Aujourd'hui, 14:05" / "Hier, 09:12" / "3 déc., 18:40" */
export function formatRelativeDate(date: Date | string, now: Date = new Date()): string {
  const d = new Date(date);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  const time = formatTime(d);
  if (diffDays === 0) return `Aujourd'hui, ${time}`;
  if (diffDays === 1) return `Hier, ${time}`;
  const short = MONTHS_SHORT[d.getMonth()];
  const year = d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : '';
  return `${d.getDate()} ${short}${year}, ${time}`;
}

export function formatDateTime(date: Date | string): string {
  const d = new Date(date);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} à ${formatTime(d)}`;
}

/** Initiales pour les avatars. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (/^\+?\d/.test(parts[0])) return name.replace(/\D/g, '').slice(-2) || '#';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
