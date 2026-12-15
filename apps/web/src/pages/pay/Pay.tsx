import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Camera, CameraOff, Keyboard, Store } from 'lucide-react';
import { api, errorMessage } from '../../api';
import { Page } from '../../app/Page';
import { AmountDisplay, Badge, Button, Input, NumericKeypad, PinPad, SegmentedControl, Sheet } from '../../design-system';
import { cx } from '../../lib/cx';
import { formatAmount, maskPhone } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { uuid } from '../../lib/id';
import { applyAmountKey } from '../../lib/keypad';
import { parseMerchantPayload, type MerchantPayload } from '../../lib/merchant';
import { NETWORK_META } from '../../lib/network';
import { useAuth } from '../../state/auth';
import send from '../send/send.module.css';
import s from './pay.module.css';

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => BarcodeDetectorLike;

function getDetector(): BarcodeDetectorCtor | null {
  return (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector ?? null;
}

function Scanner({ onResult }: { onResult: (p: MerchantPayload) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'idle' | 'starting' | 'live' | 'denied'>('idle');
  const stream = useRef<MediaStream | null>(null);
  const supported = !!getDetector() && !!navigator.mediaDevices?.getUserMedia;

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };

  useEffect(() => stop, []);

  useEffect(() => {
    if (state !== 'live') return;
    const Detector = getDetector();
    if (!Detector || !video.current) return;
    const detector = new Detector({ formats: ['qr_code'] });
    let alive = true;
    const loop = async () => {
      if (!alive || !video.current) return;
      try {
        const codes = await detector.detect(video.current);
        for (const c of codes) {
          const p = parseMerchantPayload(c.rawValue);
          if (p) {
            haptic('success');
            stop();
            onResult(p);
            return;
          }
        }
      } catch {
        /* image pas prête */
      }
      window.setTimeout(loop, 250);
    };
    loop();
    return () => {
      alive = false;
    };
  }, [state, onResult]);

  const start = async () => {
    setState('starting');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (video.current) {
        video.current.srcObject = stream.current;
        await video.current.play();
      }
      setState('live');
    } catch {
      setState('denied');
    }
  };

  return (
    <div className={s.viewfinder}>
      <video ref={video} className={cx(s.video, state === 'live' && s.videoOn)} playsInline muted aria-hidden />
      <span className={s.frame} aria-hidden>
        <i />
        <i />
        <i />
        <i />
        {state === 'live' && <span className={s.laser} />}
      </span>
      {state !== 'live' && (
        <div className={s.viewOverlay}>
          {!supported ? (
            <>
              <CameraOff aria-hidden />
              <p>Scan indisponible sur ce navigateur. Saisissez le code marchand.</p>
            </>
          ) : state === 'denied' ? (
            <>
              <CameraOff aria-hidden />
              <p>Accès à la caméra refusé. Autorisez-le ou saisissez le code.</p>
              <Button variant="accent" size="sm" onClick={start}>
                Réessayer
              </Button>
            </>
          ) : (
            <Button variant="accent" icon={<Camera />} loading={state === 'starting'} onClick={start}>
              Activer la caméra
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function Pay() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const wallets = me?.wallets ?? [];
  const [merchant, setMerchant] = useState<MerchantPayload | null>(null);
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [sourceId, setSourceId] = useState(wallets[0]?.id ?? '');
  const [pinOpen, setPinOpen] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState<{ amount: number; name: string; reference: string } | null>(null);
  const idem = useRef(uuid());
  const source = wallets.find((w) => w.id === sourceId) ?? wallets[0];
  const value = parseInt(amount || '0', 10);

  const pickMerchant = (p: MerchantPayload) => {
    setMerchant(p);
    if (p.amount) setAmount(String(p.amount));
  };

  const pay = async (pin: string) => {
    if (!merchant || !source) return false;
    setBusy(true);
    setPinError(null);
    try {
      const t = await api.merchantPay({ merchantCode: merchant.code, amount: value, sourceMsisdn: source.msisdn, pin }, idem.current);
      haptic('success');
      setPinOpen(false);
      setPaid({ amount: t.amount, name: t.counterpartyName ?? merchant.name ?? merchant.code, reference: t.reference });
    } catch (e) {
      setPinError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (paid) {
    return (
      <Page footer={<Button size="lg" block onClick={() => navigate('/', { replace: true })}>Terminé</Button>}>
        <div className={cx(send.progress, send.success)}>
          <div className={send.orb}>
            <span className={send.orbCore}>
              <svg viewBox="0 0 24 24" aria-hidden>
                <path className={send.check} d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
          </div>
          <h1 className={send.progressTitle}>Paiement effectué</h1>
          <AmountDisplay amount={paid.amount} size="lg" />
          <p className={send.progressSub}>Payé à {paid.name}</p>
          <p className={send.recapNote}>Référence {paid.reference}</p>
        </div>
      </Page>
    );
  }

  if (!merchant) {
    return (
      <Page largeTitle={<>Payer <Badge tone="ink">Bêta</Badge></>}>
        <Scanner onResult={pickMerchant} />
        <form
          className={s.manual}
          onSubmit={(e) => {
            e.preventDefault();
            const p = parseMerchantPayload(manual);
            if (!p) return setManualError('Code invalide (format M-1234).');
            pickMerchant(p);
          }}
        >
          <Input
            label="Ou saisissez le code marchand"
            placeholder="M-4821"
            value={manual}
            autoCapitalize="characters"
            onChange={(e) => { setManual(e.target.value); setManualError(null); }}
            leading={<Keyboard aria-hidden />}
            error={manualError}
            hint="Le code figure sous le QR du marchand."
          />
          <Button type="submit" size="lg" block disabled={manual.trim().length < 3}>
            Continuer
          </Button>
        </form>
      </Page>
    );
  }

  return (
    <Page title="Payer" back={undefined} actions={<Button variant="ghost" size="sm" onClick={() => { setMerchant(null); setAmount(''); }}>Annuler</Button>}>
      <div className={s.merchantCard}>
        <span className={s.merchantIcon} aria-hidden>
          <Store />
        </span>
        <span>
          <span className={s.merchantName}>{merchant.name ?? `Marchand ${merchant.code}`}</span>
          <span className={s.merchantCode}>{merchant.code}</span>
        </span>
      </div>
      <div className={send.amountZone}>
        <AmountDisplay amount={value} size="xl" cursor={!merchant.amount} placeholder />
        <p className={send.quote}>Sans frais pour vous</p>
      </div>
      {wallets.length > 1 && (
        <SegmentedControl
          label="Payer depuis"
          size="sm"
          options={wallets.slice(0, 3).map((w) => ({ value: w.id, label: `${NETWORK_META[w.network].label} ${maskPhone(w.msisdn).slice(-5)}` }))}
          value={source?.id ?? ''}
          onChange={setSourceId}
          className={s.sourceSeg}
        />
      )}
      {!merchant.amount && <NumericKeypad onKey={(k) => setAmount((a) => applyAmountKey(a, k, { maxDigits: 7, max: 500_000 }).value)} className={send.keypad} captureKeyboard={!pinOpen} />}
      <div className={send.cta}>
        <Button size="lg" block disabled={value < 100 || !source} onClick={() => { idem.current = uuid(); setPinError(null); setPinOpen(true); }}>
          {value ? `Payer ${formatAmount(value)}` : 'Payer'}
        </Button>
      </div>
      <Sheet open={pinOpen} onClose={() => setPinOpen(false)} locked={busy}>
        <PinPad title="Confirmez le paiement" subtitle={`${formatAmount(value)} à ${merchant.name ?? merchant.code}`} onComplete={pay} error={pinError} busy={busy} />
      </Sheet>
    </Page>
  );
}
