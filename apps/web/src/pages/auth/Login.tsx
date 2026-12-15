import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { ArrowRight, ShieldCheck } from '../../design-system/icons';
import { api, errorMessage } from '../../api';
import { Page } from '../../app/Page';
import { Button, PhoneInput } from '../../design-system';
import { normalizeMsisdn } from '../../lib/network';
import s from './auth.module.css';

export function Login() {
  const navigate = useNavigate();
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const msisdn = normalizeMsisdn(phone);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!msisdn) return setError('Entrez un numéro à 8 chiffres.');
    setBusy(true);
    setError(null);
    try {
      const r = await api.requestOtp(msisdn);
      navigate('/connexion/code', { state: { phone: msisdn, devCode: r.devCode } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page back="/bienvenue">
      <form className={s.form} onSubmit={submit}>
        <div>
          <h1 className={s.h1}>Votre numéro</h1>
          <p className={s.lead}>Nous vous envoyons un code par SMS pour vous connecter.</p>
        </div>
        <PhoneInput value={phone} onChange={(v) => { setPhone(v); setError(null); }} error={error} autoFocus hint="T-Money ou Flooz, au Togo (+228)." />
        <div className={s.spacer} />
        <p className={s.secure}>
          <ShieldCheck aria-hidden /> Vos données sont chiffrées. Aucun mot de passe à retenir.
        </p>
        <Button type="submit" size="lg" block loading={busy} disabled={!msisdn} iconRight={<ArrowRight />}>
          Recevoir le code
        </Button>
      </form>
    </Page>
  );
}
