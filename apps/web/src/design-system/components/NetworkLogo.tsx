import mixxYas from '../../assets/networks/mixx-yas.svg';
import moovFlooz from '../../assets/networks/moov-flooz.svg';
import { cx } from '../../lib/cx';
import { NETWORK_META, type Network } from '../../lib/network';
import s from './NetworkLogo.module.css';

/** Logos officiels fournis (assets locaux, aucun lien externe). */
export const NETWORK_LOGO: Record<Network, string> = { TMONEY: mixxYas, FLOOZ: moovFlooz };

export interface NetworkLogoProps {
  network: Network;
  size?: number;
  /** Liseré (posé sur un avatar, une carte…) */
  ring?: boolean;
  /** Nom lisible (sinon décoratif) */
  labelled?: boolean;
  className?: string;
}

/** Pastille ronde du logo opérateur. */
export function NetworkLogo({ network, size = 24, ring, labelled, className }: NetworkLogoProps) {
  return (
    <span
      className={cx(s.logo, ring && s.ring, className)}
      style={{ width: size, height: size }}
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? `${NETWORK_META[network].label} (${NETWORK_META[network].brand})` : undefined}
      aria-hidden={labelled ? undefined : true}
    >
      <img src={NETWORK_LOGO[network]} alt="" draggable={false} />
    </span>
  );
}
