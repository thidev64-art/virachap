import { useRef, useState, type ReactNode } from 'react';
import { ArrowDownUp } from '../icons';
import { cx } from '../../lib/cx';
import { haptic } from '../../lib/haptics';
import { NETWORK_META, otherNetwork, type Network } from '../../lib/network';
import { NetworkLogo } from './NetworkLogo';
import s from './NetworkSwitcher.module.css';

export interface NetworkSwitcherProps {
  from: Network;
  /** Appelé avec le nouveau réseau source après l'animation d'inversion */
  onSwap: (newFrom: Network) => void;
  fromDetail?: ReactNode;
  toDetail?: ReactNode;
  className?: string;
}

const SWAP_MS = 460;

/** Carte DE / bouton d'inversion / carte VERS — T-Money ↔ Flooz. */
export function NetworkSwitcher({ from, onSwap, fromDetail, toDetail, className }: NetworkSwitcherProps) {
  const to = otherNetwork(from);
  const [phase, setPhase] = useState<'idle' | 'swapping' | 'settle'>('idle');
  const [turns, setTurns] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  const swap = () => {
    if (phase !== 'idle') return;
    haptic('medium');
    setTurns((t) => t + 1);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      onSwap(to);
      return;
    }
    setPhase('swapping');
    timer.current = window.setTimeout(() => {
      setPhase('settle');
      onSwap(to);
      requestAnimationFrame(() => requestAnimationFrame(() => setPhase('idle')));
    }, SWAP_MS);
  };

  const card = (net: Network, role: 'from' | 'to', detail?: ReactNode) => (
    <div className={cx(s.card, net === 'TMONEY' ? s.tmoney : s.flooz, s[role])}>
      <div className={s.cardHead}>
        <span className={s.role}>{role === 'from' ? 'De' : 'Vers'}</span>
        <NetworkLogo network={net} size={34} className={s.logo} />
      </div>
      <div className={s.cardBody}>
        <span className={s.name}>{NETWORK_META[net].label}</span>
        <span className={s.brand}>{NETWORK_META[net].brand}</span>
      </div>
      {detail && <div className={s.detail}>{detail}</div>}
    </div>
  );

  return (
    <div className={cx(s.wrap, s[phase], className)} aria-live="polite">
      <span className="sr-only">
        Transfert de {NETWORK_META[from].label} vers {NETWORK_META[to].label}
      </span>
      {card(from, 'from', fromDetail)}
      <button
        type="button"
        className={s.swap}
        onClick={swap}
        aria-label={`Inverser : envoyer de ${NETWORK_META[to].label} vers ${NETWORK_META[from].label}`}
        style={{ transform: `translate(-50%, -50%) rotate(${turns * 180}deg)` }}
      >
        <ArrowDownUp aria-hidden />
      </button>
      {card(to, 'to', toDetail)}
    </div>
  );
}
