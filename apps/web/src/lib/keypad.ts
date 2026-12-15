/** Logique pure du clavier numérique (montants et PIN). */
export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '000' | 'back' | 'clear';

export const DIGIT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export interface AmountKeypadOptions {
  /** Montant maximal autorisé ; une touche qui le dépasserait est ignorée. */
  max?: number;
  /** Nombre maximal de chiffres. */
  maxDigits?: number;
}

export interface KeypadResult {
  value: string;
  /** false si la touche a été refusée (pour un retour haptique d'erreur). */
  accepted: boolean;
}

/** Applique une touche à une saisie de montant entier (chaîne de chiffres sans zéro initial). */
export function applyAmountKey(current: string, key: KeypadKey, opts: AmountKeypadOptions = {}): KeypadResult {
  const { max = Number.MAX_SAFE_INTEGER, maxDigits = 9 } = opts;
  const cur = current.replace(/\D/g, '').replace(/^0+/, '');

  if (key === 'clear') return { value: '', accepted: cur.length > 0 };
  if (key === 'back') return { value: cur.slice(0, -1), accepted: cur.length > 0 };

  // Pas de zéro initial : "0" ou "000" sur une saisie vide est ignoré.
  if ((key === '0' || key === '000') && cur === '') return { value: '', accepted: false };

  const next = cur + key;
  if (next.length > maxDigits || parseInt(next, 10) > max) return { value: cur, accepted: false };
  return { value: next, accepted: true };
}

/** Applique une touche à un code PIN de longueur fixe. */
export function applyPinKey(current: string, key: KeypadKey, length = 4): KeypadResult {
  if (key === 'clear') return { value: '', accepted: current.length > 0 };
  if (key === 'back') return { value: current.slice(0, -1), accepted: current.length > 0 };
  if (key === '000' || current.length >= length) return { value: current, accepted: false };
  return { value: current + key, accepted: true };
}

/** Correspondance clavier physique → touche. */
export function keyFromKeyboard(e: Pick<KeyboardEvent, 'key'>): KeypadKey | null {
  if (/^[0-9]$/.test(e.key)) return e.key as KeypadKey;
  if (e.key === 'Backspace') return 'back';
  if (e.key === 'Delete' || e.key === 'Escape') return 'clear';
  return null;
}
