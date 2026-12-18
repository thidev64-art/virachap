import { useEffect, useState } from 'react';
import { api } from '../api';

let cached: { internalBalance: boolean } | null = null;
let pending: Promise<{ internalBalance: boolean }> | null = null;

function load() {
  if (!pending) {
    pending = api.features().then(
      (f) => (cached = f),
      () => {
        pending = null; // réessaiera au prochain écran
        return { internalBalance: false };
      },
    );
  }
  return pending;
}

/** Portefeuille ViraChap activé sur le serveur ? (undefined tant que la réponse n'est pas arrivée) */
export function useInternalBalance(): boolean | undefined {
  const [on, setOn] = useState<boolean | undefined>(cached?.internalBalance);
  useEffect(() => {
    if (cached) return;
    let alive = true;
    load().then((f) => alive && setOn(f.internalBalance));
    return () => {
      alive = false;
    };
  }, []);
  return on;
}
