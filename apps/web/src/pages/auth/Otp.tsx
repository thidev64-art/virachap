import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { api, errorMessage, USE_MOCK } from '../../api';
import { Page } from '../../app/Page';
import { Button, OtpInput, useToast } from '../../design-system';
import { formatPhone } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { useAuth } from '../../state/auth';
import s from './auth.module.css';

export function Otp() {
  const { state } = useLocation() as { state: { phone?: string; devCode?: string } | null };
  const phone = state?.phone;
  const navigate = useNavigate();
  const { onVerified } = useAuth();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(60);
  const [devCode, setDevCode] = useState(state?.devCode);

  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  if (!phone) return <Navigate to="/connexion" replace />;

  const verify = async (c: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.verifyOtp(phone, c);
      haptic('success');
      await onVerified(r.needsPin);
      navigate(r.needsPin ? '/connexion/pin' : '/', { replace: true });
    } catch (e) {
      haptic('error');
      setError(errorMessage(e));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page back="/connexion">
      <div className={s.form}>
        <div>
          <h1 className={s.h1}>Code de vérification</h1>
          <p className={s.lead}>
            Envoyé au <b>{formatPhone(phone)}</b>
          </p>
        </div>
        <OtpInput value={code} onChange={(v) => { setCode(v); setError(null); }} onComplete={verify} error={!!error} disabled={busy} />
        <p className={s.error} role="alert">
          {error}
        </p>
        {(import.meta.env.DEV || USE_MOCK) && devCode && (
          <p className={s.demo}>
            {USE_MOCK ? 'Mode démo' : 'Dev'} : code <b>{devCode}</b>
          </p>
        )}
        <div className={s.spacer} />
        <Button
          variant="ghost"
          block
          disabled={wait > 0}
          onClick={async () => {
            try {
              const r = await api.requestOtp(phone);
              setDevCode(r.devCode);
              setWait(60);
              toast.show('Nouveau code envoyé', 'success');
            } catch (e) {
              toast.show(errorMessage(e), 'error');
            }
          }}
        >
          {wait > 0 ? `Renvoyer le code dans ${wait} s` : 'Renvoyer le code'}
        </Button>
        <Button size="lg" block loading={busy} disabled={code.length < 6} onClick={() => verify(code)}>
          Vérifier
        </Button>
      </div>
    </Page>
  );
}
