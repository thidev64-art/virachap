export type HapticKind = 'tap' | 'light' | 'medium' | 'success' | 'warning' | 'error';

const PATTERNS: Record<HapticKind, number | number[]> = {
  tap: 6,
  light: 10,
  medium: 18,
  success: [12, 60, 24],
  warning: [20, 40, 20],
  error: [30, 50, 30, 50, 30],
};

/** Retour haptique via navigator.vibrate quand disponible (Android). Sans effet ailleurs. */
export function haptic(kind: HapticKind = 'tap'): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(PATTERNS[kind]);
  } catch {
    /* ignore */
  }
}
