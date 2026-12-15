import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, errorMessage } from '../../api';
import { Page } from '../../app/Page';
import { PinPad, useToast } from '../../design-system';
import { haptic } from '../../lib/haptics';
import { useAuth } from '../../state/auth';
import s from './auth.module.css';

export function CreatePin() {
  const navigate = useNavigate();
  const { reloadMe } = useAuth();
  const toast = useToast();
  const [first, setFirst] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onComplete = async (pin: string) => {
    if (!first) {
      if (/^(\d)\1{3}$/.test(pin) || pin === '1234') {
        setError('PIN trop simple, choisissez-en un autre.');
        return false;
      }
      setError(null);
      setFirst(pin);
      return;
    }
    if (pin !== first) {
      setError('Les deux PIN ne correspondent pas.');
      setFirst(null);
      return false;
    }
    setBusy(true);
    try {
      await api.setPin(pin);
      haptic('success');
      await reloadMe();
      toast.show('PIN créé. Bienvenue sur ViraChap !', 'success');
      navigate('/', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setFirst(null);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <div className={s.pinPage}>
        <PinPad
          key={first ? 'confirm' : 'create'}
          title={first ? 'Confirmez votre PIN' : 'Créez votre PIN'}
          subtitle={first ? 'Saisissez-le une seconde fois.' : '4 chiffres, demandés pour chaque transfert.'}
          onComplete={onComplete}
          error={error}
          busy={busy}
        />
      </div>
    </Page>
  );
}
