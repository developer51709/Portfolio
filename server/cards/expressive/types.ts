/** Shared names for the Material 3 style the README cards copy. */
export type ShapeName =
  | 'cookie'
  | 'cookie12'
  | 'clover'
  | 'sunny'
  | 'flower'
  | 'pill'
  | 'soft'
  | 'gem';

export type SchemeName =
  'tonalSpot' | 'vibrant' | 'expressive' | 'fidelity' | 'monochrome';

/** Material 3 colour roles; one value per role for light or dark. */
export type Role =
  | 'primary'
  | 'onPrimary'
  | 'primaryContainer'
  | 'onPrimaryContainer'
  | 'secondary'
  | 'onSecondary'
  | 'secondaryContainer'
  | 'onSecondaryContainer'
  | 'tertiary'
  | 'onTertiary'
  | 'tertiaryContainer'
  | 'onTertiaryContainer'
  | 'surface'
  | 'surfaceDim'
  | 'surfaceBright'
  | 'surfaceContainerLowest'
  | 'surfaceContainerLow'
  | 'surfaceContainer'
  | 'surfaceContainerHigh'
  | 'surfaceContainerHighest'
  | 'onSurface'
  | 'onSurfaceVariant'
  | 'outline'
  | 'outlineVariant'
  | 'inverseSurface'
  | 'inverseOnSurface'
  | 'inversePrimary';

export type Palette = Record<Role, string>;
