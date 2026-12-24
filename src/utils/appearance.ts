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
import type {
  AppearanceRadius,
  AppearanceScheme,
  AppearanceSettings,
} from '../interfaces/admin';

/**
 * The site palette, built the same way as the README card palette.
 *
 * One seed colour and one Material 3 scheme produce every surface, container
 * and accent role, for light or dark. `applyAppearance` writes those roles onto
 * the document's CSS variables, so the whole site follows the console.
 */

export const APPEARANCE_SCHEMES: Array<{
  value: AppearanceScheme;
  label: string;
}> = [
  { value: 'expressive', label: 'Expressive' },
  { value: 'tonalSpot', label: 'Tonal spot' },
  { value: 'vibrant', label: 'Vibrant' },
  { value: 'fidelity', label: 'Fidelity' },
  { value: 'monochrome', label: 'Monochrome' },
];

export const APPEARANCE_RADII: Array<{
  value: AppearanceRadius;
  label: string;
  box: string;
  field: string;
}> = [
  { value: 'soft', label: 'Soft', box: '1rem', field: '0.75rem' },
  { value: 'round', label: 'Round', box: '1.5rem', field: '0.875rem' },
  { value: 'pill', label: 'Pill', box: '2rem', field: '1rem' },
];

/** A calm blue, the same one the site shipped with. */
export const DEFAULT_APPEARANCE: AppearanceSettings = {
  seed: '#4f7cff',
  scheme: 'tonalSpot',
  mode: 'dark',
  radius: 'round',
};

const SCHEMES = {
  tonalSpot: SchemeTonalSpot,
  vibrant: SchemeVibrant,
  expressive: SchemeExpressive,
  fidelity: SchemeFidelity,
  monochrome: SchemeMonochrome,
};

const HEX = /^#[0-9a-fA-F]{6}$/;

/** A saved seed can be blank; blank means the default blue. */
export const appearanceSettings = (
  value: Partial<AppearanceSettings> | null | undefined,
): AppearanceSettings => ({
  ...DEFAULT_APPEARANCE,
  ...value,
  seed:
    value?.seed && HEX.test(value.seed) ? value.seed : DEFAULT_APPEARANCE.seed,
});

interface Roles extends Record<string, string> {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  tertiaryContainer: string;
  secondary: string;
  onSecondary: string;
  tertiary: string;
  onTertiary: string;
  surface: string;
  surfaceDim: string;
  surfaceBright: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
}

const ROLE_NAMES = [
  'primary',
  'onPrimary',
  'primaryContainer',
  'tertiaryContainer',
  'secondary',
  'onSecondary',
  'tertiary',
  'onTertiary',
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
] as const;

const palettes = new Map<string, Roles>();

/** Material 3 roles from one seed, scheme and mode. */
export function appearancePalette(appearance: AppearanceSettings): Roles {
  const { seed, scheme, mode } = appearanceSettings(appearance);
  const dark = mode === 'dark';
  const key = `${seed}:${scheme}:${dark}`;
  const cached = palettes.get(key);
  if (cached) return cached;

  const Scheme = SCHEMES[scheme] ?? SchemeExpressive;
  const roles = new Scheme(
    Hct.fromInt(argbFromHex(seed)),
    dark,
    0,
  ) as unknown as Record<string, number>;

  const out = {} as Roles;
  for (const role of ROLE_NAMES) {
    out[role] =
      roles[role] === undefined ? '#000000' : hexFromArgb(roles[role] ?? 0);
  }
  palettes.set(key, out);
  return out;
}

const relativeLuminance = (hex: string): number => {
  const value = parseInt(hex.slice(1), 16);
  const channels = [value >> 16, value >> 8, value].map((channel) => {
    const ratio = (channel & 255) / 255;
    return ratio <= 0.03928
      ? ratio / 12.92
      : Math.pow((ratio + 0.055) / 1.055, 2.4);
  });
  return (
    0.2126 * (channels[0] ?? 0) +
    0.7152 * (channels[1] ?? 0) +
    0.0722 * (channels[2] ?? 0)
  );
};

const contrastRatio = (first: string, second: string): number => {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

/** A tone from a hue that keeps at least the requested contrast on a surface. */
function readableSyntaxColor(
  hue: number,
  chroma: number,
  tone: number,
  background: string,
  dark: boolean,
  minContrast: number,
): string {
  const safeHue = ((hue % 360) + 360) % 360;
  const safeChroma = Math.max(0, Math.min(80, chroma));
  const direction = relativeLuminance(background) < 0.4 ? 1 : -1;
  let current = Math.max(0, Math.min(100, tone));
  for (let step = 0; step <= 100; step += 1) {
    const color = hexFromArgb(Hct.from(safeHue, safeChroma, current).toInt());
    if (contrastRatio(color, background) >= minContrast) return color;
    const next = current + direction * 2;
    if (next < 0 || next > 100) break;
    current = next;
  }
  return dark ? '#ffffff' : '#000000';
}

/**
 * VS Code-style syntax colours grown from the seed hue. Each role keeps a fixed
 * hue offset from the seed and is checked against the code panel, so the
 * colours stay related to the site and readable for every seed and mode.
 */
function syntaxVars(
  appearance: AppearanceSettings,
  palette: Roles,
): Record<string, string> {
  const settings = appearanceSettings(appearance);
  const dark = settings.mode === 'dark';
  const background = palette.surfaceContainerLow;
  const seedHct = Hct.fromInt(argbFromHex(settings.seed));
  const paletteChroma = Math.max(
    Hct.fromInt(argbFromHex(palette.primary)).chroma,
    Hct.fromInt(argbFromHex(palette.secondary)).chroma,
    Hct.fromInt(argbFromHex(palette.tertiary)).chroma,
  );
  const baseChroma = Math.min(seedHct.chroma, paletteChroma * 1.15);
  const monochrome = baseChroma < 10;
  const make = (
    hueOffset: number,
    chromaScale: number,
    darkTone: number,
    lightTone: number,
    monoDarkTone: number,
    monoLightTone: number,
  ): string =>
    readableSyntaxColor(
      seedHct.hue + hueOffset,
      baseChroma * chromaScale,
      monochrome
        ? dark
          ? monoDarkTone
          : monoLightTone
        : dark
          ? darkTone
          : lightTone,
      background,
      dark,
      4.5,
    );

  const keyword = make(0, 1, 80, 36, 90, 25);
  const constant = make(-8, 0.9, 84, 34, 92, 24);
  const control = make(48, 1, 82, 36, 82, 32);
  const type = make(78, 0.9, 82, 36, 78, 34);
  const number = make(108, 0.85, 82, 36, 86, 30);
  const string = make(152, 0.8, 84, 36, 74, 38);
  const fn = make(182, 0.95, 86, 34, 94, 22);
  const tag = make(16, 0.95, 82, 34, 86, 28);
  const property = make(0, 0.85, 88, 32, 88, 28);
  const comment = make(108, 0.35, 62, 42, 60, 44);
  const operator = make(0, 0.25, 68, 46, 68, 46);

  return {
    '--syntax-keyword': keyword,
    '--syntax-control': control,
    '--syntax-type': type,
    '--syntax-string': string,
    '--syntax-number': number,
    '--syntax-constant': constant,
    '--syntax-function': fn,
    '--syntax-tag': tag,
    '--syntax-property': property,
    '--syntax-selector': fn,
    '--syntax-comment': comment,
    '--syntax-operator': operator,
    '--syntax-punctuation': operator,
  };
}

/** The CSS variables the site reads. Kept in one place so preview and apply agree. */
export function appearanceVars(
  appearance: AppearanceSettings,
): Record<string, string> {
  const p = appearancePalette(appearance);
  const dark = appearanceSettings(appearance).mode === 'dark';
  const radius =
    APPEARANCE_RADII.find((r) => r.value === appearance.radius) ??
    APPEARANCE_RADII[1];

  return {
    '--color-base-100': p.surface,
    '--color-base-200': dark ? p.surfaceDim : p.surfaceContainerLow,
    '--color-base-300': dark ? p.surfaceContainerLowest : p.surfaceContainer,
    '--color-base-content': p.onSurface,
    '--color-card': p.surfaceContainerLow,
    '--color-row': p.surfaceContainer,
    '--color-panel': p.surfaceContainerLow,
    '--color-field': p.surfaceContainerHigh,
    '--color-primary': p.primary,
    '--color-primary-container': p.primaryContainer,
    '--color-tertiary-container': p.tertiaryContainer,
    '--color-primary-content': p.onPrimary,
    '--color-secondary': p.secondary,
    '--color-secondary-content': p.onSecondary,
    '--color-accent': p.tertiary,
    '--color-accent-content': p.onTertiary,
    '--color-neutral': p.surfaceContainerHigh,
    '--color-neutral-content': p.onSurface,
    '--color-line': p.outlineVariant,
    '--color-surface': p.surfaceContainerLow,
    '--radius-box': radius.box,
    '--radius-field': radius.field,
    ...syntaxVars(appearance, p),
  };
}

/**
 * Write the palette onto the document. The tokens are CSS variables, so every
 * card and button follows at once, with no re-render.
 */
export function applyAppearance(
  appearance: Partial<AppearanceSettings> | null | undefined,
): void {
  const resolved = appearanceSettings(appearance);
  const root = document.documentElement;
  for (const [name, value] of Object.entries(appearanceVars(resolved))) {
    root.style.setProperty(name, value);
  }
  root.style.colorScheme = resolved.mode;
  root.dataset.appearance = resolved.mode;
}
