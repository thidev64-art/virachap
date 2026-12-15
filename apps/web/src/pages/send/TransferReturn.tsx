import { Navigate, useSearchParams } from 'react-router';

/** Retour de la page de paiement de l'agrégateur : /transfers/return?transferId=… → écran de suivi. */
export function TransferReturn() {
  const [params] = useSearchParams();
  const id = params.get('transferId');
  return <Navigate to={id ? `/envoyer/suivi/${encodeURIComponent(id)}` : '/historique'} replace />;
}
