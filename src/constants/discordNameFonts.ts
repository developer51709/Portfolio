/**
 * Discord display-name fonts, keyed by the `font_id` Discord sends in
 * `discord_user.display_name_styles` (a Nitro feature). The same table backs
 * the font picker in Niko's dashboard (guild settings → Customization).
 *
 * The faces live in `public/assets/fonts` and their `@font-face` rules are in
 * `src/assets/index.css`, so a display name only downloads the font it uses.
 */
export interface DiscordNameFont {
  /** Discord's name for the font. */
  name: string;
  /** CSS `font-family` stack for the display name. */
  family: string;
  /** File in `public/assets/fonts`, omitted for the system `gg sans` face. */
  file?: string;
}

export const DISCORD_NAME_FONTS: Record<number, DiscordNameFont> = {
  3: {
    name: 'Cherry Bomb One',
    family: '"Discord Cherry Bomb One", cursive',
    file: 'cherry-bomb-one.ttf',
  },
  4: {
    name: 'Chicle',
    family: '"Discord Chicle", cursive',
    file: 'chicle.ttf',
  },
  6: {
    name: 'MuseoModerno',
    family: '"Discord MuseoModerno", sans-serif',
    file: 'museo-moderno-variable.ttf',
  },
  7: {
    name: 'Neo Castel',
    family: '"Discord Neo Castel", serif',
    file: 'neo-castel.woff2',
  },
  8: {
    name: 'Pixelify Sans',
    family: '"Discord Pixelify Sans", monospace',
    file: 'pixelify-sans-variable.ttf',
  },
  10: {
    name: 'Sinistre',
    family: '"Discord Sinistre", cursive',
    file: 'sinistre-variable.woff2',
  },
  11: {
    name: 'gg sans',
    family: '"gg sans", system-ui, sans-serif',
  },
  12: {
    name: 'Zilla Slab',
    family: '"Discord Zilla Slab", serif',
    file: 'zilla-slab.ttf',
  },
  13: {
    name: 'Monkey Bars',
    family: '"Discord Playpen Sans", cursive',
    file: 'playpen-sans-variable.woff2',
  },
  14: {
    name: 'Mainframe',
    family: '"Discord Orbitron", sans-serif',
    file: 'orbitron-variable.woff2',
  },
  15: {
    name: 'Headbang',
    family: '"Discord New Rocker", cursive',
    file: 'new-rocker-400.woff2',
  },
  16: {
    name: 'Journal',
    family: '"Discord Kalam", cursive',
    file: 'kalam.woff2',
  },
};
