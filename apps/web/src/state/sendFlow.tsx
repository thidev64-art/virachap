import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Network } from '../lib/network';

export interface SendDraft {
  from: Network;
  /** Chiffres locaux du destinataire (8) */
  recipient: string;
  recipientName?: string | null;
  /** Destinataire désigné par son pseudo (alors `recipient` est vide) */
  recipientUsername?: string | null;
  recipientAvatar?: string | null;
  /** Numéro source choisi (E.164) */
  sourceMsisdn?: string;
  amount: string;
}

const KEY = 'vc.sendDraft';
const initial: SendDraft = { from: 'TMONEY', recipient: '', amount: '' };

interface Ctx {
  draft: SendDraft;
  update: (patch: Partial<SendDraft>) => void;
  reset: () => void;
}

const SendFlowContext = createContext<Ctx | null>(null);

export function SendFlowProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<SendDraft>(() => {
    try {
      const raw = sessionStorage.getItem(KEY);
      return raw ? { ...initial, ...(JSON.parse(raw) as SendDraft) } : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    sessionStorage.setItem(KEY, JSON.stringify(draft));
  }, [draft]);
  const value = useMemo<Ctx>(
    () => ({
      draft,
      update: (patch) => setDraft((d) => ({ ...d, ...patch })),
      reset: () => setDraft(initial),
    }),
    [draft],
  );
  return <SendFlowContext.Provider value={value}>{children}</SendFlowContext.Provider>;
}

export function useSendFlow(): Ctx {
  const ctx = useContext(SendFlowContext);
  if (!ctx) throw new Error('useSendFlow hors SendFlowProvider');
  return ctx;
}
