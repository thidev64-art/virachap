import { useEffect, useState } from 'react';
import { api, type RecipientCheck, type ReportReason } from '../api';

export const REASON_LABEL: Record<ReportReason, string> = {
  SCAM: 'Arnaque ou escroquerie',
  FAKE_REFUND: 'Faux « je me suis trompé de numéro »',
  IMPERSONATION: 'Se fait passer pour un agent ou le service client',
  OTHER: 'Autre comportement suspect',
};

/** Menus des opérateurs : le seul solde qui fait foi, pas un SMS. */
export const OPERATOR_MENUS = [
  { label: 'T-Money', code: '*145#' },
  { label: 'Flooz', code: '*155#' },
] as const;

const fmtMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
export const memberSince = (iso: string) => `Membre depuis ${fmtMonth.format(new Date(iso))}`;

/** Faut-il poser la question « pourquoi envoyez-vous cet argent ? » avant l'envoi. */
export const needsScamCheck = (c: RecipientCheck | null | undefined) => !!c && !c.self && (c.reports > 0 || (!c.known && !c.user));

/** La question n'est posée qu'une fois par numéro et par session. */
const SEEN_KEY = 'vc.scamCheck';
export function scamCheckDone(msisdn: string): boolean {
  try {
    return (JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? '[]') as string[]).includes(msisdn);
  } catch {
    return false;
  }
}
export function markScamCheckDone(msisdn: string) {
  try {
    const all = JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? '[]') as string[];
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...new Set([...all, msisdn])]));
  } catch {
    /* stockage indisponible : on reposera la question, tant pis */
  }
}

/** Vérification du destinataire (null tant que le numéro est incomplet). Garde le résultat par numéro. */
const cache = new Map<string, RecipientCheck>();
export function useRecipientCheck(msisdn: string | null) {
  const [state, setState] = useState<{ msisdn: string | null; data: RecipientCheck | null; loading: boolean }>(() => ({
    msisdn,
    data: msisdn ? (cache.get(msisdn) ?? null) : null,
    loading: !!msisdn && !cache.has(msisdn),
  }));
  useEffect(() => {
    if (!msisdn) return setState({ msisdn: null, data: null, loading: false });
    const hit = cache.get(msisdn);
    setState({ msisdn, data: hit ?? null, loading: !hit });
    let alive = true;
    api.checkRecipient(msisdn).then(
      (c) => {
        cache.set(msisdn, c);
        if (alive) setState({ msisdn, data: c, loading: false });
      },
      // Panne réseau : on n'empêche pas l'envoi, on n'affiche simplement rien.
      () => alive && setState({ msisdn, data: null, loading: false }),
    );
    return () => {
      alive = false;
    };
  }, [msisdn]);
  const fresh = state.msisdn === msisdn;
  return {
    check: fresh ? state.data : null,
    loading: fresh ? state.loading : !!msisdn,
    update: (c: RecipientCheck) => {
      cache.set(c.msisdn, c);
      setState({ msisdn: c.msisdn, data: c, loading: false });
    },
  };
}
