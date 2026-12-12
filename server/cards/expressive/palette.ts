/**
 * Material 3 colour roles from one seed colour.
 *
 * This is the palette system the Expressive Profile cards use: a seed becomes a
 * full scheme (surfaces, containers, accents) for light or dark, so one colour
 * choice in the admin page styles every part of the card.
 */
import {
  argbFromHex,
  hexFromArgb,
  Hct,
  SchemeExpressive,
  SchemeFidelity,
  SchemeMonochrome,
  SchemeTonalSpot,
  SchemeVibrant,
} from '@material/material-color-utilities';
import type { Palette, Role, SchemeName } from './types.ts';

const SCHEMES = {
  tonalSpot: SchemeTonalSpot,
  vibrant: SchemeVibrant,
  expressive: SchemeExpressive,
  fidelity: SchemeFidelity,
  monochrome: SchemeMonochrome,
};

const ROLES: readonly Role[] = [
  'primary',
  'onPrimary',
  'primaryContainer',
  'onPrimaryContainer',
  'secondary',
  'onSecondary',
  'secondaryContainer',
  'onSecondaryContainer',
  'tertiary',
  'onTertiary',
  'tertiaryContainer',
  'onTertiaryContainer',
  'surface',
  'surfaceDim',
  'surfaceBright',
  'surfaceContainerLowest',
  'surfaceContainerLow',
  'surfaceContainer',
  'surfaceContainerHigh',
  'surfaceContainerHighest',
  'onSurface',
  'onSurfaceVariant',
  'outline',
  'outlineVariant',
  'inverseSurface',
  'inverseOnSurface',
  'inversePrimary',
];

const schemes = new Map<string, Palette>();

export function palette(
  seed: string,
  scheme: SchemeName,
  dark: boolean,
): Palette {
  const key = `${seed}:${scheme}:${dark}`;
  const cached = schemes.get(key);
  if (cached) return cached;

  const Scheme = SCHEMES[scheme] ?? SchemeTonalSpot;
  const roles = new Scheme(
    Hct.fromInt(argbFromHex(seed)),
    dark,
    0,
  ) as unknown as Record<string, number>;
  const out = {} as Palette;
  for (const role of ROLES) out[role] = hexFromArgb(roles[role] ?? 0);
  schemes.set(key, out);
  return out;
}
