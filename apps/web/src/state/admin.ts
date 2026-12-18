import { useEffect, useState } from 'react';
import { ApiError } from '../api';
import { adminApi } from '../api/admin';
import { useAuth } from './auth';

/** Réponse du serveur, par utilisateur : le lien /admin n'apparaît qu'aux administrateurs. */
const cache = new Map<string, boolean>();
const pending = new Map<string, Promise<boolean>>();

function check(userId: string): Promise<boolean> {
  let p = pending.get(userId);
  if (!p) {
    p = adminApi.me().then(
      () => true,
      (e: unknown) => {
        // 403 : pas administrateur. Autre erreur (réseau…) : réessayer au prochain écran.
        if (e instanceof ApiError && e.status === 403) return false;
        pending.delete(userId);
        throw e;
      },
    );
    p.then((v) => cache.set(userId, v)).catch(() => undefined);
    pending.set(userId, p);
  }
  return p;
}

/** true / false une fois connu, undefined pendant la vérification (ou si elle a échoué). */
export function useIsAdmin(): boolean | undefined {
  const { me, status } = useAuth();
  const id = status === 'authenticated' ? me?.id : undefined;
  const [value, setValue] = useState<boolean | undefined>(id ? cache.get(id) : undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!id) {
      setValue(undefined);
      return;
    }
    if (cache.has(id)) {
      setValue(cache.get(id));
      return;
    }
    let alive = true;
    check(id).then(
      (v) => alive && setValue(v),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [id]);
  return failed && value === undefined ? false : value;
}
