/**
 * Togo mobile-money networks and number prefixes. SINGLE SOURCE OF TRUTH.
 *
 * TO CONFIRM with the operators / ARCEP before going live: prefix allocations change
 * (number portability is not available in Togo at the time of writing, so a prefix
 * identifies the network).
 */
export const NETWORKS = ['TMONEY', 'FLOOZ'] as const;
export type Network = (typeof NETWORKS)[number];

export const NETWORK_INFO: Record<Network, { label: string; operator: string; prefixes: string[] }> = {
  // T-Money, now "Mixx by Yas" (Togocel / Yas Togo). TO CONFIRM.
  TMONEY: { label: 'Mixx by Yas (T-Money)', operator: 'Togocel / Yas', prefixes: ['90', '91', '92', '93', '70', '71', '72', '73'] },
  // Flooz (Moov Africa Togo). TO CONFIRM.
  FLOOZ: { label: 'Flooz (Moov Africa)', operator: 'Moov Africa Togo', prefixes: ['96', '97', '98', '99', '78', '79'] },
};

export const COUNTRY_CODE = '228';

/** Canonical format: "+228" followed by 8 digits. */
export const MSISDN_REGEX = /^\+228\d{8}$/;

/** Accepts "+228 90 12 34 56", "0022890123456", "22890123456", "90123456". Returns canonical or null. */
export function normalizeMsisdn(input: string): string | null {
  const digits = input.replace(/[\s.\-()]/g, '');
  let local: string | undefined;
  if (/^\+228\d{8}$/.test(digits)) local = digits.slice(4);
  else if (/^00228\d{8}$/.test(digits)) local = digits.slice(5);
  else if (/^228\d{8}$/.test(digits)) local = digits.slice(3);
  else if (/^\d{8}$/.test(digits)) local = digits;
  return local ? `+${COUNTRY_CODE}${local}` : null;
}

export function detectNetwork(msisdn: string): Network | null {
  if (!MSISDN_REGEX.test(msisdn)) return null;
  const prefix = msisdn.slice(4, 6);
  for (const n of NETWORKS) if (NETWORK_INFO[n].prefixes.includes(prefix)) return n;
  return null;
}

/** "+22890123456" -> "22890123456" (international, no plus). */
export const toInternationalDigits = (msisdn: string) => msisdn.replace(/^\+/, '');
/** "+22890123456" -> "90123456". */
export const toLocalDigits = (msisdn: string) => msisdn.slice(4);

/** For logs: "+228******56". */
export function maskMsisdn(msisdn: string): string {
  return msisdn.length > 6 ? `${msisdn.slice(0, 4)}******${msisdn.slice(-2)}` : '***';
}
