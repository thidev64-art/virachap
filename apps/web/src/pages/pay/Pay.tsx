import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Camera, CameraOff, Keyboard, Store } from '../../design-system/icons';
import { api, ApiError, errorMessage } from '../../api';
import { ServiceNotice, useClosedReason } from '../../app/PlatformNotices';
import { feeOf, usePricing } from '../../state/platform';
import { Page } from '../../app/Page';
import { AmountDisplay, Badge, Button, Input, NumericKeypad, PinPad, SegmentedControl, Sheet } from '../../design-system';
import { cx } from '../../lib/cx';
import { formatAmount, formatTime, maskPhone } from '../../lib/format';
import { haptic } from '../../lib/haptics';
import { uuid } from '../../lib/id';
import { applyAmountKey } from '../../lib/keypad';
import { parseMerchantQr, type ParsedMerchantQr } from '../../lib/merchant';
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

function Scanner({ onResult }: { onResult: (p: ParsedMerchantQr) => void }) {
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
          const p = parseMerchantQr(c.rawValue);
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
              <p>Scan indisponible sur ce navigateur. Collez le code du marchand.</p>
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
  const [merchant, setMerchant] = useState<ParsedMerchantQr | null>(null);
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [sourceId, setSourceId] = useState(wallets[0]?.id ?? '');
  const [pinOpen, setPinOpen] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const idem = useRef(uuid());
  const source = wallets.find((w) => w.id === sourceId) ?? wallets[0];
  const value = parseInt(amount || '0', 10);
  // Frais du paiement QR (réglés dans /admin), payés par le client : le marchand reçoit le montant exact.
  const pricing = usePricing();
  const qrFee = value > 0 ? feeOf(pricing.fees.merchantQr, value) : 0;
  const qrClosed = useClosedReason('merchantQr', [source?.network]);
  const expired = merchant ? merchant.expiresAt.getTime() < Date.now() : false;

  const pickMerchant = (p: ParsedMerchantQr) => {
    setMerchant(p);
    setAmount(p.amount ? String(p.amount) : '');
  };

  const pay = async (pin: string) => {
    if (!merchant || !source) return false;
    setBusy(true);
    setPinError(null);
    try {
      const t = await api.merchantPay(
        { qr: merchant.qr, ...(merchant.amount ? {} : { amount: value }), sourceMsisdn: source.msisdn, pin },
        idem.current,
      );
      haptic('success');
      setPinOpen(false);
      navigate(`/envoyer/suivi/${t.id}`, { replace: true });
    } catch (e) {
      if (e instanceof ApiError && e.status > 0) idem.current = uuid();
      setPinError(errorMessage(e));
      if (e instanceof ApiError && ['QR_EXPIRED', 'QR_ALREADY_USED', 'QR_INVALID'].includes(e.code)) setPinOpen(false);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!merchant) {
    return (
      <Page largeTitle={<>Payer <Badge tone="ink">Bêta</Badge></>}>
        <Scanner onResult={pickMerchant} />
        <form
          className={s.manual}
          onSubmit={(e) => {
            e.preventDefault();
            const p = parseMerchantQr(manual);
            if (!p) return setManualError('Code invalide : il commence par « VC1. ».');
            pickMerchant(p);
          }}
        >
          <Input
            label="Ou collez le code du marchand"
            placeholder="VC1.…"
            value={manual}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => { setManual(e.target.value); setManualError(null); }}
            leading={<Keyboard aria-hidden />}
            error={manualError}
            hint="Le marchand peut copier ce code depuis son mode marchand."
          />
          <Button type="submit" size="lg" block disabled={manual.trim().length < 10}>
            Continuer
          </Button>
        </form>
      </Page>
    );
  }

  return (
    <Page title="Payer" actions={<Button variant="ghost" size="sm" onClick={() => { setMerchant(null); setAmount(''); setPinError(null); }}>Annuler</Button>}>
      <div className={s.merchantCard}>
        <span className={s.merchantIcon} aria-hidden>
          <Store />
        </span>
        <span>
          <span className={s.merchantName}>Marchand ViraChap</span>
          <span className={s.merchantCode}>
            {merchant.merchantId.slice(0, 8).toUpperCase()} · {expired ? 'QR expiré' : `valable jusqu’à ${formatTime(merchant.expiresAt)}`}
          </span>
        </span>
      </div>
      <ServiceNotice service="merchantQr" networks={[source?.network]} />
      <div className={send.amountZone}>
        <AmountDisplay amount={value} size="xl" cursor={!merchant.amount} placeholder />
        <p className={send.quote}>
          {value > 0 ? (
            <>
              Frais <b>{formatAmount(qrFee)}</b> · Total débité <b>{formatAmount(value + qrFee)}</b>
            </>
          ) : merchant.amount ? (
            'Montant fixé par le marchand'
          ) : (
            'Frais affichés avant confirmation'
          )}
        </p>
        {pinError && !pinOpen && <p className={send.quoteErr}>{pinError}</p>}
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
      {!merchant.amount && (
        <NumericKeypad onKey={(k) => setAmount((a) => applyAmountKey(a, k, { maxDigits: 7, max: pricing.limits.maxPerTransaction }).value)} className={send.keypad} captureKeyboard={!pinOpen} />
      )}
      <div className={send.cta}>
        <Button size="lg" block disabled={value < pricing.limits.minAmount || !source || expired || !!qrClosed} onClick={() => { setPinError(null); setPinOpen(true); }}>
          {value ? `Payer ${formatAmount(value)}` : 'Payer'}
        </Button>
      </div>
      <Sheet open={pinOpen} onClose={() => setPinOpen(false)} locked={busy}>
        <PinPad title="Confirmez le paiement" subtitle={`${formatAmount(value)} au marchand · ${formatAmount(value + qrFee)} débités`} onComplete={pay} error={pinError} busy={busy} />
      </Sheet>
    </Page>
  );
}
