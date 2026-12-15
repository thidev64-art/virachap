/** Miroir TypeScript des tokens (pour le style guide et les usages JS). */
export const colorTokens = {
  Fond: ['--c-bg', '--c-surface', '--c-surface-2', '--c-surface-3'],
  Texte: ['--c-text', '--c-text-2', '--c-text-3'],
  Actions: ['--c-primary', '--c-accent', '--c-success', '--c-warning', '--c-danger'],
  Réseaux: ['--c-tmoney', '--c-tmoney-deep', '--c-flooz', '--c-flooz-deep'],
} as const;

export const spacingTokens = ['--s-1', '--s-2', '--s-3', '--s-4', '--s-6', '--s-8', '--s-12', '--s-16'] as const;
export const radiusTokens = ['--r-xs', '--r-sm', '--r-md', '--r-lg', '--r-xl', '--r-pill'] as const;
export const shadowTokens = ['--sh-1', '--sh-2', '--sh-3'] as const;
export const typeScale = [
  ['--fs-hero', 'Hero 64'],
  ['--fs-display', 'Display 48'],
  ['--fs-3xl', 'Titre 34'],
  ['--fs-2xl', 'Titre 26'],
  ['--fs-xl', 'Sous-titre 20'],
  ['--fs-lg', 'Texte fort 17'],
  ['--fs-md', 'Texte 15'],
  ['--fs-sm', 'Légende 13'],
] as const;
export const motionTokens = {
  easeSpring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  easeOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
  durations: [120, 200, 320, 480, 700],
} as const;
