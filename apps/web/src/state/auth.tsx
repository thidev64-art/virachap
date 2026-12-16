import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, onSessionEnded, type Me } from '../api';
import { disablePush, syncPush } from '../lib/push';

type Status = 'loading' | 'anonymous' | 'needsPin' | 'authenticated';

interface AuthState {
  status: Status;
  me: Me | null;
  /** Après vérification OTP */
  onVerified: (needsPin: boolean) => Promise<void>;
  /** Recharge le profil (numéros, plafonds) */
  reloadMe: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [me, setMe] = useState<Me | null>(null);

  const reloadMe = useCallback(async () => {
    const m = await api.me();
    setMe(m);
    setStatus(m.hasPin ? 'authenticated' : 'needsPin');
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const ok = await api.refresh();
        if (!alive) return;
        if (!ok) return setStatus('anonymous');
        await reloadMe();
      } catch {
        if (alive) setStatus('anonymous');
      }
    })();
    return () => {
      alive = false;
    };
  }, [reloadMe]);

  // Refresh impossible (cookie expiré/révoqué) → retour à la connexion.
  useEffect(
    () =>
      onSessionEnded(() => {
        setMe(null);
        setStatus('anonymous');
      }),
    [],
  );

  const onVerified = useCallback(
    async (needsPin: boolean) => {
      if (needsPin) {
        setStatus('needsPin');
        api.me().then(setMe, () => {});
      } else await reloadMe();
    },
    [reloadMe],
  );

  // Session ouverte : l'abonnement push de cet appareil suit le compte connecté.
  useEffect(() => {
    if (status === 'authenticated') void syncPush(api);
  }, [status]);

  const logout = useCallback(async () => {
    try {
      // Plus de notifications pour ce compte sur cet appareil une fois déconnecté.
      await disablePush(api).catch(() => undefined);
      await api.logout();
    } finally {
      setMe(null);
      setStatus('anonymous');
      sessionStorage.clear();
    }
  }, []);

  const value = useMemo(() => ({ status, me, onVerified, reloadMe, logout }), [status, me, onVerified, reloadMe, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth hors AuthProvider');
  return ctx;
}

/** Ensemble de mes numéros liés (pour savoir si un transfert est reçu ou envoyé). */
export function useMyNumbers(): ReadonlySet<string> {
  const { me } = useAuth();
  return useMemo(() => new Set((me?.wallets ?? []).map((w) => w.msisdn).concat(me?.phone ?? [])), [me]);
}
