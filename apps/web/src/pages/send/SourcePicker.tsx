import { Check, Plus } from '../../design-system/icons';
import { useNavigate } from 'react-router';
import type { Wallet } from '../../api';
import { ListGroup, ListItem, NetworkLogo, Sheet } from '../../design-system';
import { formatPhone } from '../../lib/format';
import { NETWORK_META, type Network } from '../../lib/network';

export function SourcePicker({ open, onClose, network, options, value, onPick }: {
  open: boolean;
  onClose: () => void;
  network: Network;
  options: Wallet[];
  value: string | undefined;
  onPick: (w: Wallet) => void;
}) {
  const navigate = useNavigate();
  return (
    <Sheet open={open} onClose={onClose} title={`Payer depuis ${NETWORK_META[network].label}`}>
      <ListGroup>
        {options.map((w) => (
          <ListItem
            key={w.id}
            leading={<NetworkLogo network={w.network} size={40} />}
            title={w.label}
            subtitle={formatPhone(w.msisdn)}
            trailing={w.msisdn === value ? <Check aria-label="Sélectionné" /> : undefined}
            onClick={() => {
              onPick(w);
              onClose();
            }}
          />
        ))}
        <ListItem leading={<Plus aria-hidden />} title="Lier un autre numéro" onClick={() => navigate('/profil')} chevron />
      </ListGroup>
    </Sheet>
  );
}
