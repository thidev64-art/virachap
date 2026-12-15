import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, errorMessage } from '../../api';
import { Page } from '../../app/Page';
import { PinPad, useToast } from '../../design-system';
import { haptic } from '../../lib/haptics';
import s from './profile.module.css';

type Step = 'current' | 'new' | 'confirm';
const TITLES: Record<Step, [string, string]> = {
  current: ['PIN actuel', 'Pour confirmer que c’est bien vous.'],
  new: ['Nouveau PIN', '4 chiffres, évitez 1234 ou 0000.'],
  confirm: ['Confirmez le nouveau PIN', 'Saisissez-le une seconde fois.'],
};

export function ChangePin() {
  const navigate = useNavigate();
  const toast = useToast();
  const [step, setStep] = useState<Step>('current');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onComplete = async (pin: string) => {
    setError(null);
    if (step === 'current') {
      setCurrent(pin);
      setStep('new');
      return;
    }
    if (step === 'new') {
      if (/^(\d)\1{3}$/.test(pin) || pin === '1234' || pin === current) {
        setError(pin === current ? 'Choisissez un PIN différent de l’actuel.' : 'PIN trop simple.');
        return false;
      }
      setNext(pin);
      setStep('confirm');
      return;
    }
    if (pin !== next) {
      setError('Les PIN ne correspondent pas.');
      setStep('new');
      return false;
    }
    setBusy(true);
    try {
      await api.setPin(pin, current);
      haptic('success');
      toast.show('PIN modifié', 'success');
      navigate('/profil', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setStep('current');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page title="Changer mon PIN" back="/profil">
      <div className={s.pinWrap}>
        <PinPad key={step} title={TITLES[step][0]} subtitle={TITLES[step][1]} onComplete={onComplete} error={error} busy={busy} />
      </div>
    </Page>
  );
}
