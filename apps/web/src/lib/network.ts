/**
 * Réseaux mobile money du Togo et détection par préfixe.
 * Toute la logique de préfixes est centralisée ici.
 *
 * ⚠️ À CONFIRMER auprès des opérateurs : les plages ci-dessous sont celles connues
 * à date (T-Money/Mixx by Yas : 90–93, 70–73 ; Flooz/Moov Africa : 96–99, 78–79).
 */
export type Network = 'TMONEY' | 'FLOOZ';

export const NETWORKS: Network[] = ['TMONEY', 'FLOOZ'];

export interface NetworkMeta {
  id: Network;
  /** Nom court du portefeuille */
  label: string;
  /** Nom commercial actuel */
  brand: string;
  /** Opérateur */
  operator: string;
}

export const NETWORK_META: Record<Network, NetworkMeta> = {
  TMONEY: { id: 'TMONEY', label: 'T-Money', brand: 'Mixx by Yas', operator: 'Yas (ex-Togocel)' },
  FLOOZ: { id: 'FLOOZ', label: 'Flooz', brand: 'Moov Africa', operator: 'Moov Africa Togo' },
};

/** Préfixes à 2 chiffres (après +228). À CONFIRMER. */
export const NETWORK_PREFIXES: Record<Network, readonly string[]> = {
  TMONEY: ['90', '91', '92', '93', '70', '71', '72', '73'],
  FLOOZ: ['96', '97', '98', '99', '78', '79'],
};
export const PREFIXES_CONFIRMED = false;

export const COUNTRY_CODE = '+228';
export const LOCAL_LENGTH = 8;

/** Garde uniquement les chiffres et retire l'indicatif 228 / 00228 éventuel. */
export function toLocalDigits(input: string): string {
  let d = input.replace(/\D/g, '');
  if (d.startsWith('00228')) d = d.slice(5);
  else if (d.startsWith('228') && d.length > LOCAL_LENGTH) d = d.slice(3);
  return d.slice(0, LOCAL_LENGTH);
}

/** Normalise vers le format E.164 `+228XXXXXXXX`, ou `null` si invalide. */
export function normalizeMsisdn(input: string): string | null {
  const local = toLocalDigits(input);
  return local.length === LOCAL_LENGTH ? `${COUNTRY_CODE}${local}` : null;
}

export function isValidMsisdn(input: string): boolean {
  return normalizeMsisdn(input) !== null;
}

/** Détecte le réseau à partir du numéro (complet ou partiel, ≥ 2 chiffres). */
export function detectNetwork(input: string): Network | null {
  const local = toLocalDigits(input);
  if (local.length < 2) return null;
  const prefix = local.slice(0, 2);
  for (const n of NETWORKS) {
    if (NETWORK_PREFIXES[n].includes(prefix)) return n;
  }
  return null;
}

export function otherNetwork(n: Network): Network {
  return n === 'TMONEY' ? 'FLOOZ' : 'TMONEY';
}
