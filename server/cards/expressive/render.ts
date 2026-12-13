/**
 * Every README block, drawn in the Expressive Profile style.
 *
 * Each function returns SVG body markup and the height it needs, so the route
 * can wrap it in a document with its own dimensions. The blocks are the same
 * set the reference generator has: hero, socials, about, stack, projects,
 * stats, streak, wave and buttons.
 */
import {
  chip,
  icon,
  mix,
  pop,
  shape,
  svg,
  textWidth,
  txt,
  wrap,
  fit,
} from './kit.ts';
import type { Palette, SchemeName, ShapeName } from './types.ts';
import type { Project, ReadmeData } from './data.ts';

export const W = 840;
export const GAP = 12;

export type BlockId =
  | 'hero'
  | 'socials'
  | 'about'
  | 'stack'
  | 'projects'
  | 'stats'
  | 'streak'
  | 'wave'
  | 'buttons';

export const BLOCKS: BlockId[] = [
  'hero',
  'socials',
  'about',
  'stack',
  'projects',
  'stats',
  'streak',
  'wave',
  'buttons',
];

/** A chip or row: an icon and its label. */
export interface CardItem {
  icon: string;
  label: string;
}

/** One stack group: a small title above its chips. */
export interface StackGroup {
  title: string;
  items: string[];
}

/** A project slot: which repository, which icon, which shape behind it. */
export interface ProjectChoice {
  repo: string;
  icon: string;
  shape: ShapeName | '';
}

/** One link on the links card: icon, name and address. */
export interface LinkItem {
  icon: string;
  label: string;
  url: string;
}

/** Icons the project cards can use, offered in the admin popup. */
export const PROJECT_ICONS: string[] = [
  'code',
  'terminal',
  'rocket_launch',
  'widgets',
  'palette',
  'star',
  'favorite',
  'public',
  'music_note',
  'sports_esports',
  'monitoring',
  'work',
  'brand:github',
  'brand:discord',
  'brand:telegram',
  'brand:x',
  'brand:typescript',
  'brand:javascript',
  'brand:python',
  'brand:rust',
  'brand:go',
  'brand:kotlin',
  'brand:swift',
  'brand:react',
  'brand:nodedotjs',
  'brand:nextdotjs',
  'brand:vuedotjs',
  'brand:svelte',
  'brand:html5',
  'brand:css',
  'brand:tailwindcss',
  'brand:vite',
  'brand:docker',
  'brand:git',
  'brand:postgresql',
  'brand:figma',
  'brand:cplusplus',
  'brand:dotnet',
  'brand:php',
  'brand:dart',
  'brand:visualstudiocode',
  'brand:sqlite',
  'brand:mongodb',
  'brand:redis',
  'brand:angular',
  'brand:express',
  'brand:django',
  'brand:flask',
  'brand:fastapi',
  'brand:prisma',
  'brand:kubernetes',
  'brand:amazonaws',
  'brand:microsoftazure',
  'brand:googlecloud',
  'brand:linux',
  'brand:gnubash',
  'brand:nginx',
  'brand:mysql',
  'brand:supabase',
  'brand:firebase',
  'brand:graphql',
  'brand:jest',
  'brand:vitest',
  'brand:cypress',
  'brand:playwright',
  'brand:storybook',
  'brand:eslint',
  'brand:webpack',
  'brand:vercel',
  'brand:netlify',
  'brand:cloudflare',
  'brand:npm',
  'brand:pnpm',
  'brand:bun',
  'brand:deno',
  'brand:astro',
  'brand:nuxt',
  'brand:solid',
  'brand:jquery',
  'brand:sass',
  'brand:bootstrap',
  'brand:openjdk',
  'brand:ruby',
  'brand:rubyonrails',
  'brand:scala',
  'brand:elixir',
  'brand:lua',
  'brand:zig',
  'brand:android',
  'brand:flutter',
  'brand:unity',
  'brand:wordpress',
  'brand:githubactions',
  'brand:openai',
  'brand:threedotjs',
  'brand:terraform',
  'brand:ansible',
  'brand:grafana',
  'brand:notion',
];

export interface CardConfig {
  seed: string;
  scheme: SchemeName;
  avatarShape: ShapeName;
  greeting: string;
  subtitle: string;
  chips: CardItem[];
  about: CardItem[];
  stack: string[];
  stackGroups: StackGroup[];
  /** Hero name override; the GitHub name is used when empty. */
  heroName: string;
  /** Type the subtitle out, like the reference generator. */
  typing: boolean;
  titles: { about: string; stack: string; stats: string; streak: string };
  /** Labels of the four stat tiles: stars, contributions, repos, followers. */
  statsLabels: [string, string, string, string];
  showLanguages: boolean;
  /** Labels of the two streak tiles. */
  streakLabels: [string, string];
  /** The links card: every entry is set in the admin page, not the socials. */
  links: LinkItem[];
  /** Draw solid Material Symbols glyphs instead of the outlined set. */
  iconFill: boolean;
  /** The links card under the hero. */
  socials: {
    variant: 'icon' | 'chip';
    fill: 'tonal' | 'filled' | 'outlined' | 'brand';
    shape: ShapeName;
    card: boolean;
  };
  buttonsCard: boolean;
  /** The buttons under the cards, each with its own link and style. */
  buttons: LinkButton[];
  blocks: BlockId[];
  /** One entry per project slot; empty fields keep the defaults. */
  projects: ProjectChoice[];
  motion: boolean;
  showStats: boolean;
  theme: 'light' | 'dark';
  username: string;
}

export interface Drawing {
  body: string;
  width: number;
  height: number;
}

/** Icons the chip and row pickers offer, on top of the project icons. */
export const PICKER_ICONS: string[] = [
  ...new Set([
    ...PROJECT_ICONS,
    'location_on',
    'person',
    'work',
    'school',
    'mail',
    'link',
    'language',
    'book',
    'camera',
    'mic',
    'group',
    'trophy',
    'local_fire_department',
    'folder_zip',
    'deployed_code',
    'add',
  ]),
];

const CHIP_ICONS = ['location_on', 'code', 'palette'];
const ABOUT_ICONS = ['person', 'code', 'palette', 'work', 'school'];

const TECH_ICONS: Record<string, string> = {
  typescript: 'brand:typescript',
  ts: 'brand:typescript',
  javascript: 'brand:javascript',
  js: 'brand:javascript',
  python: 'brand:python',
  rust: 'brand:rust',
  go: 'brand:go',
  golang: 'brand:go',
  kotlin: 'brand:kotlin',
  swift: 'brand:swift',
  react: 'brand:react',
  reactjs: 'brand:react',
  'react.js': 'brand:react',
  'node.js': 'brand:nodedotjs',
  nodejs: 'brand:nodedotjs',
  node: 'brand:nodedotjs',
  next: 'brand:nextdotjs',
  'next.js': 'brand:nextdotjs',
  nextjs: 'brand:nextdotjs',
  html: 'brand:html5',
  html5: 'brand:html5',
  css: 'brand:css',
  css3: 'brand:css',
  docker: 'brand:docker',
  git: 'brand:git',
  figma: 'brand:figma',
  tailwind: 'brand:tailwindcss',
  'tailwind css': 'brand:tailwindcss',
  tailwindcss: 'brand:tailwindcss',
  vite: 'brand:vite',
  postgresql: 'brand:postgresql',
  postgres: 'brand:postgresql',
  svelte: 'brand:svelte',
  vue: 'brand:vuedotjs',
  vuejs: 'brand:vuedotjs',
  'vue.js': 'brand:vuedotjs',
  'c++': 'brand:cplusplus',
  'c#': 'brand:dotnet',
  php: 'brand:php',
  dart: 'brand:dart',
  flutter: 'brand:flutter',
  angular: 'brand:angular',
  express: 'brand:express',
  'express.js': 'brand:express',
  django: 'brand:django',
  flask: 'brand:flask',
  fastapi: 'brand:fastapi',
  prisma: 'brand:prisma',
  kubernetes: 'brand:kubernetes',
  k8s: 'brand:kubernetes',
  aws: 'brand:amazonaws',
  'amazon web services': 'brand:amazonaws',
  amazon: 'brand:amazonaws',
  azure: 'brand:microsoftazure',
  'microsoft azure': 'brand:microsoftazure',
  gcp: 'brand:googlecloud',
  'google cloud': 'brand:googlecloud',
  linux: 'brand:linux',
  bash: 'brand:gnubash',
  shell: 'brand:gnubash',
  nginx: 'brand:nginx',
  mysql: 'brand:mysql',
  sqlite: 'brand:sqlite',
  mongodb: 'brand:mongodb',
  mongo: 'brand:mongodb',
  redis: 'brand:redis',
  supabase: 'brand:supabase',
  firebase: 'brand:firebase',
  graphql: 'brand:graphql',
  jest: 'brand:jest',
  vitest: 'brand:vitest',
  cypress: 'brand:cypress',
  playwright: 'brand:playwright',
  storybook: 'brand:storybook',
  eslint: 'brand:eslint',
  webpack: 'brand:webpack',
  vercel: 'brand:vercel',
  netlify: 'brand:netlify',
  cloudflare: 'brand:cloudflare',
  npm: 'brand:npm',
  pnpm: 'brand:pnpm',
  bun: 'brand:bun',
  deno: 'brand:deno',
  astro: 'brand:astro',
  nuxt: 'brand:nuxt',
  solid: 'brand:solid',
  solidjs: 'brand:solid',
  jquery: 'brand:jquery',
  sass: 'brand:sass',
  scss: 'brand:sass',
  bootstrap: 'brand:bootstrap',
  java: 'brand:openjdk',
  ruby: 'brand:ruby',
  rails: 'brand:rubyonrails',
  'ruby on rails': 'brand:rubyonrails',
  scala: 'brand:scala',
  elixir: 'brand:elixir',
  lua: 'brand:lua',
  zig: 'brand:zig',
  android: 'brand:android',
  unity: 'brand:unity',
  wordpress: 'brand:wordpress',
  'github actions': 'brand:githubactions',
  actions: 'brand:githubactions',
  openai: 'brand:openai',
  'three.js': 'brand:threedotjs',
  threejs: 'brand:threedotjs',
  terraform: 'brand:terraform',
  ansible: 'brand:ansible',
  grafana: 'brand:grafana',
  notion: 'brand:notion',
  'visual studio code': 'brand:visualstudiocode',
  'vs code': 'brand:visualstudiocode',
  vscode: 'brand:visualstudiocode',
};

/** The icon the stack and project cards draw for a technology name. */
export function techIcon(label: string): string {
  return TECH_ICONS[label.trim().toLowerCase()] ?? 'code';
}

function sectionTitle(
  x: number,
  y: number,
  label: string,
  glyph: string,
  p: Palette,
  filled = false,
): string {
  const tile = `<path class="pop" d="${shape('cookie', x + 20, y + 20, 20)}" fill="${p.primaryContainer}"/>`;
  return (
    tile +
    pop(icon(glyph, x + 9, y + 9, 22, p.onPrimaryContainer, filled), 0.05) +
    txt(x + 54, y + 28, fit(label, 24, W - x - 82, 600), 24, p.onSurface, {
      weight: 600,
      cls: 'up',
    })
  );
}

// Hero
export function heroBlock(
  c: CardConfig,
  p: Palette,
  avatar: string | null,
  fallback: string,
): Drawing {
  const name = c.heroName.trim() || fallback;
  const h = 300;
  const b: string[] = [
    `<clipPath id="card"><rect width="${W}" height="${h}" rx="32"/></clipPath>`,
    `<rect width="${W}" height="${h}" rx="32" fill="${p.surfaceContainer}"/>`,
    '<g clip-path="url(#card)">',
    `<path class="spin" d="${shape('flower', 780, 30, 150)}" fill="${p.primaryContainer}"/>`,
    `<path class="bob" d="${shape('clover', 690, 292, 62)}" fill="${p.tertiaryContainer}"/>`,
    `<path class="spin-r" d="${shape('sunny', 812, 236, 34)}" fill="${p.secondaryContainer}"/>`,
    '</g>',
  ];
  const cx = 150;
  const cy = 150;
  b.push(
    `<path class="spin" d="${shape('sunny', cx, cy, 112)}" fill="${p.primary}" opacity=".9"/>`,
  );
  b.push(
    `<clipPath id="ava"><path d="${shape(c.avatarShape, cx, cy, 98)}"/></clipPath>`,
  );
  b.push(
    `<path d="${shape(c.avatarShape, cx, cy, 102)}" fill="${p.surfaceContainer}"/>`,
  );
  if (avatar) {
    b.push(
      `<g class="fade"><image href="${avatar}" x="${cx - 100}" y="${cy - 100}" width="200" height="200" clip-path="url(#ava)" preserveAspectRatio="xMidYMid slice"/></g>`,
    );
  } else {
    b.push(
      `<path d="${shape(c.avatarShape, cx, cy, 98)}" fill="${p.primaryContainer}"/>`,
    );
    b.push(
      icon('person', cx - 44, cy - 44, 88, p.onPrimaryContainer, c.iconFill),
    );
  }

  const x = 294;
  const room = W - x - 40;
  const size = Math.max(
    26,
    Math.min(68, room / Math.max(1, textWidth(name, 1, 700))),
  );
  b.push(
    txt(x, 92, c.greeting, 22, p.onSurfaceVariant, {
      weight: 500,
      cls: 'up',
      delay: 0.1,
    }),
  );
  b.push(
    pop(txt(x - 3, 156, name, size, p.onSurface, { cls: 'wght' }), 0.2, 'up'),
  );
  const lines = wrap(c.subtitle, 19, 430, 400, 2);
  if (c.typing && c.motion && lines.join('')) {
    b.push(typing(lines, x, p));
  } else {
    lines.forEach((line, n) => {
      b.push(
        txt(x, 194 + n * 26, line, 19, p.onSurfaceVariant, {
          cls: 'up',
          delay: 0.35 + n * 0.08,
        }),
      );
    });
  }
  let chipX = x;
  c.chips.forEach((item, n) => {
    const [markup, width] = chip(p, chipX, 236, item.label, {
      icon: item.icon || CHIP_ICONS[n] || 'code',
      delay: 0.6 + n * 0.1,
      style: 'tonal',
      filled: c.iconFill,
    });
    if (chipX + width > W - 24) return;
    b.push(markup);
    chipX += width + 8;
  });

  return { body: b.join(''), width: W, height: h };
}

/**
 * Type the subtitle out and keep a blinking caret at the end.
 * Ported from metawka/expressive-profile (MIT).
 */
function typing(lines: string[], x: number, p: Palette): string {
  const t0 = 0.7;
  const step = 0.05;
  const chars = lines.map((line) => [...line]);
  const n = chars.reduce((total, line) => total + line.length, 0);
  const dur = t0 + n * step;
  const starts = chars.map((_, index) =>
    chars.slice(0, index).reduce((total, line) => total + line.length, 0),
  );
  const revealed = (line: number, k: number): number => {
    const text = chars[line] ?? [];
    const start = starts[line] ?? 0;
    const count = Math.max(0, Math.min(text.length, k - start));
    return count ? textWidth(text.slice(0, count).join(''), 19) + 2 : 0;
  };
  const ks = Array.from({ length: n + 1 }, (_, k) => k);
  const times = [
    '0',
    ...ks.map((k) => ((t0 + k * step) / dur).toFixed(4)),
  ].join(';');
  const animate = (attribute: string, values: string[]): string =>
    `<animate attributeName="${attribute}" values="${values.join(';')}" keyTimes="${times}" calcMode="discrete" dur="${dur.toFixed(2)}s" fill="freeze"/>`;
  const out: string[] = [];
  lines.forEach((line, index) => {
    const y = 194 + index * 26;
    const full = textWidth(line, 19) + 4;
    const widths = ['0', ...ks.map((k) => revealed(index, k).toFixed(1))];
    out.push(
      `<clipPath id="tc${index}"><rect x="${x - 2}" y="${y - 22}" width="${full}" height="30">${animate('width', widths)}</rect></clipPath>`,
    );
    out.push(
      `<g clip-path="url(#tc${index})">${txt(x, y, line, 19, p.onSurfaceVariant)}</g>`,
    );
  });
  const last = lines.length - 1;
  const pos = (k: number): [number, number] => {
    let index = chars.findIndex(
      (text, i) => k <= (starts[i] ?? 0) + text.length,
    );
    if (index < 0) index = last;
    return [x + revealed(index, k), 194 + index * 26];
  };
  const [fx, fy] = pos(n);
  const moves = [pos(0), ...ks.map(pos)].map(
    ([cx, cy]) => `${(cx - fx).toFixed(1)} ${cy - fy}`,
  );
  out.push(
    `<rect x="${fx.toFixed(1)}" y="${fy - 17}" width="2.5" height="22" rx="1.25" fill="${p.primary}">` +
      `<animateTransform attributeName="transform" type="translate" values="${moves.join(';')}" keyTimes="${times}" calcMode="discrete" dur="${dur.toFixed(2)}s" fill="freeze"/>` +
      `<animate attributeName="opacity" values="1;0" calcMode="discrete" dur="1s" begin="${dur.toFixed(2)}s" repeatCount="indefinite"/>` +
      `</rect>`,
  );
  return out.join('');
}

// About
export function aboutBlock(
  items: CardItem[],
  p: Palette,
  title = 'About me',
  filled = false,
): Drawing {
  const row = 54;
  const h = 92 + row * items.length;
  const b: string[] = [
    `<rect width="${W}" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>`,
  ];
  b.push(sectionTitle(28, 26, title || 'About me', 'favorite', p, filled));
  items.forEach((item, n) => {
    const y = 86 + n * row;
    const mid = y + (row - 8) / 2;
    b.push(
      `<g class="up" style="animation-delay:${(0.15 + n * 0.1).toFixed(2)}s">`,
    );
    b.push(
      `<rect x="28" y="${y}" width="${W - 56}" height="${row - 8}" rx="16" fill="${p.surfaceContainerHigh}"/>`,
    );
    b.push(
      `<circle cx="54" cy="${mid}" r="15" fill="${p.secondaryContainer}"/>`,
    );
    b.push(
      icon(
        item.icon || ABOUT_ICONS[n % ABOUT_ICONS.length] || 'code',
        45,
        mid - 9,
        18,
        p.onSecondaryContainer,
        filled,
      ),
    );
    b.push(
      txt(82, mid + 6, fit(item.label, 17, W - 130, 500), 17, p.onSurface, {
        weight: 500,
      }),
    );
    b.push('</g>');
  });
  return { body: b.join(''), width: W, height: h };
}

// Stack
export function stackBlock(
  items: string[],
  p: Palette,
  title = 'Tech stack',
  groups: StackGroup[] = [],
  filled = false,
): Drawing {
  // Groups win when they have items; otherwise the flat list fills one row.
  const sections = groups.some((group) => group.items.length)
    ? groups
    : [{ title: '', items }];
  const b: string[] = [
    `<rect width="${W}" height="0" rx="32" fill="${p.surfaceContainerLow}"/>`,
  ];
  let y = 84;
  let n = 0;
  let first = true;
  for (const group of sections) {
    if (!group.items.length) continue;
    // A gap above every group after the first keeps its title off the chips
    // of the group before it.
    if (!first) y += 18;
    first = false;
    if (group.title) {
      b.push(
        txt(28, y + 4, fit(group.title, 15, W - 56, 600), 15, p.primary, {
          weight: 600,
          cls: 'up',
        }),
      );
      y += 24;
    }
    let x = 28;
    let top = y;
    for (const label of group.items) {
      const [, width] = chip(p, 0, 0, label, {
        icon: techIcon(label),
        filled,
      });
      // Wrapped rows get an 8px gap, not a 0px one.
      if (x + width > W - 28) {
        x = 28;
        top += 52;
      }
      b.push(
        chip(p, x, top, label, {
          icon: techIcon(label),
          delay: 0.1 + n * 0.05,
          filled,
        })[0],
      );
      x += width + 8;
      n += 1;
    }
    y = top + 44;
  }
  const h = y + 20;
  b[0] = `<rect width="${W}" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>`;
  b.splice(
    1,
    0,
    sectionTitle(28, 26, title || 'Tech stack', 'code', p, filled),
  );
  return { body: b.join(''), width: W, height: h };
}

// Stats
function statTile(
  p: Palette,
  x: number,
  y: number,
  width: number,
  glyph: string,
  sh: ShapeName,
  value: string,
  label: string,
  delay: number,
  filled = false,
): string {
  return (
    `<g class="up" style="animation-delay:${delay.toFixed(2)}s">` +
    `<rect x="${x}" y="${y}" width="${width}" height="96" rx="24" fill="${p.surfaceContainerHigh}"/>` +
    `<path d="${shape(sh, x + 34, y + 34, 18)}" fill="${p.primaryContainer}"/>` +
    icon(glyph, x + 24, y + 24, 20, p.onPrimaryContainer, filled) +
    txt(x + 62, y + 46, value, 30, p.onSurface, { weight: 700 }) +
    txt(
      x + 20,
      y + 78,
      fit(label, 14, width - 32, 500),
      14,
      p.onSurfaceVariant,
      {
        weight: 500,
      },
    ) +
    '</g>'
  );
}

export function statsBlock(
  data: ReadmeData,
  p: Palette,
  opts: {
    title?: string;
    labels?: string[];
    showLanguages?: boolean;
    iconFill?: boolean;
  } = {},
): Drawing {
  const langs = opts.showLanguages === false ? [] : data.languages;
  const total = langs.reduce((a, [, v]) => a + v, 0) || 1;
  const hasCalendar = Boolean(data.weeks?.length);
  const rows: Array<[number, number, string]> = [];
  let lx = 28;
  let row = 0;
  for (const [name, v] of langs) {
    const label = `${name} ${((100 * v) / total).toFixed(1)}%`.replace(
      '.0%',
      '%',
    );
    const width = 15 + textWidth(label, 14, 500) + 18;
    if (lx + width > W - 28) {
      lx = 28;
      row += 1;
    }
    rows.push([lx, row, label]);
    lx += width;
  }
  const h = langs.length ? 400 + row * 26 : 310;
  const b: string[] = [
    `<rect width="${W}" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>`,
  ];
  b.push(
    sectionTitle(
      28,
      26,
      opts.title || 'GitHub activity',
      'monitoring',
      p,
      opts.iconFill,
    ),
  );

  const tileLabels = opts.labels ?? [];
  const tiles: Array<[string, number | null, string, ShapeName]> = [
    ['star', data.stars, tileLabels[0] || 'Stars earned', 'cookie'],
    [
      'commit',
      data.contributions,
      tileLabels[1] || 'Contributions this year',
      'clover',
    ],
    ['book_2', data.repos, tileLabels[2] || 'Public repos', 'sunny'],
    ['group', data.followers, tileLabels[3] || 'Followers', 'flower'],
  ];
  tiles.forEach(([glyph, value, label, sh], n) => {
    const tx = hasCalendar ? 28 + (n % 2) * 196 : 28 + n * 193;
    const ty = hasCalendar ? 86 + Math.floor(n / 2) * 106 : 86;
    b.push(
      statTile(
        p,
        tx,
        ty,
        hasCalendar ? 184 : 181,
        glyph,
        sh,
        value === null ? '—' : String(value),
        label,
        0.1 + n * 0.08,
        opts.iconFill,
      ),
    );
  });

  if (hasCalendar) {
    b.push(
      txt(432, 100, 'Last 21 days', 14, p.onSurfaceVariant, {
        weight: 600,
        cls: 'fade',
        delay: 0.1,
      }),
    );
    const gap = 6;
    const cw = (W - 28 - 432 - gap * 6) / 7;
    const ch = 46;
    [...'SMTWTFS'].forEach((letter, n) => {
      b.push(
        txt(
          432 + n * (cw + gap) + cw / 2,
          124,
          letter,
          12,
          p.onSurfaceVariant,
          {
            weight: 600,
            cls: 'fade',
            delay: 0.15,
            anchor: 'middle',
          },
        ),
      );
    });
    const base = p.surfaceContainerHighest;
    const levels = [
      base,
      mix(base, p.primary, 0.4),
      mix(base, p.primary, 0.65),
      mix(base, p.primary, 0.85),
      p.primary,
    ];
    const peak = Math.max(
      1,
      ...(data.weeks ?? []).flat().map((d) => d?.c ?? 0),
    );
    (data.weeks ?? []).forEach((week, wi) => {
      week.forEach((day, di) => {
        const x = 432 + di * (cw + gap);
        const y = 136 + wi * (ch + 6);
        const delay = 0.2 + (wi * 7 + di) * 0.025;
        if (!day) {
          b.push(
            `<rect class="pop" style="animation-delay:${delay.toFixed(3)}s" x="${(x + 0.75).toFixed(1)}" y="${y + 0.75}" width="${(cw - 1.5).toFixed(1)}" height="${ch - 1.5}" rx="14" fill="none" stroke="${p.outlineVariant}" stroke-width="1.5" stroke-dasharray="4 4"/>`,
          );
          return;
        }
        const level =
          day.c === 0
            ? 0
            : Math.min(4, 1 + Math.floor((3 * day.c) / peak + 0.5));
        const fg = level >= 3 ? p.onPrimary : p.onSurfaceVariant;
        let cell = `<rect x="${x.toFixed(1)}" y="${y}" width="${cw.toFixed(1)}" height="${ch}" rx="14" fill="${levels[level]}"/>`;
        if (day.today) {
          cell += `<rect x="${(x - 3).toFixed(1)}" y="${y - 3}" width="${(cw + 6).toFixed(1)}" height="${ch + 6}" rx="17" fill="none" stroke="${p.primary}" stroke-width="2"/>`;
        }
        cell += txt(x + cw / 2, y + ch / 2 + 5, String(day.day), 14, fg, {
          weight: 600,
          anchor: 'middle',
        });
        b.push(
          `<g class="pop" style="animation-delay:${delay.toFixed(3)}s">${cell}</g>`,
        );
      });
    });
  }

  if (langs.length) {
    const ly = hasCalendar ? 322 : 200;
    b.push(
      txt(28, ly, 'Languages across my repositories', 14, p.onSurfaceVariant, {
        weight: 600,
        cls: 'fade',
        delay: 0.3,
      }),
    );
    const surface = p.surfaceContainerLow;
    const colors = [
      p.primary,
      p.tertiary,
      p.secondary,
      mix(p.primary, surface, 0.45),
      mix(p.tertiary, surface, 0.45),
      mix(p.secondary, surface, 0.45),
      p.outline,
      p.outlineVariant,
    ];
    const barWidth = W - 56;
    const gaps = 4 * (langs.length - 1);
    const widths = langs.map(([, v]) =>
      Math.max(8, ((barWidth - gaps) * v) / total),
    );
    const k = (barWidth - gaps) / (widths.reduce((a, v) => a + v, 0) || 1);
    let sx = 28;
    const segments = widths.map((width, n) => {
      const rect = `<rect x="${sx.toFixed(1)}" y="${ly + 12}" width="${(width * k).toFixed(1)}" height="14" rx="7" fill="${colors[n % colors.length]}"/>`;
      sx += width * k + 4;
      return rect;
    });
    b.push(
      `<g class="grow" style="animation-delay:.4s">${segments.join('')}</g>`,
    );
    rows.forEach(([rx, lrow, label], n) => {
      const ly2 = ly + 50 + lrow * 26;
      b.push(
        pop(
          `<circle cx="${rx + 5}" cy="${ly2 - 5}" r="5" fill="${colors[n % colors.length]}"/>` +
            txt(rx + 15, ly2, label, 14, p.onSurfaceVariant, { weight: 500 }),
          0.6 + n * 0.06,
          'fade',
        ),
      );
    });
  }

  return { body: b.join(''), width: W, height: h };
}

// Streak
export function streakBlock(
  data: ReadmeData,
  p: Palette,
  opts: { title?: string; labels?: string[]; iconFill?: boolean } = {},
): Drawing {
  const h = 214;
  const b: string[] = [
    `<rect width="${W}" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>`,
  ];
  b.push(
    sectionTitle(
      28,
      26,
      opts.title || 'Streak',
      'local_fire_department',
      p,
      opts.iconFill,
    ),
  );
  const tw = (W - 56 - 12) / 2;
  const labels = opts.labels ?? [];
  const tiles: Array<[number | undefined, string, ShapeName, string]> = [
    [
      data.streak?.current,
      labels[0] || 'Current streak',
      'sunny',
      'local_fire_department',
    ],
    [
      data.streak?.longest,
      labels[1] || 'Longest this year',
      'flower',
      'trophy',
    ],
  ];
  tiles.forEach(([value, label, sh, glyph], n) => {
    const tx = 28 + n * (tw + 12);
    const ty = 86;
    b.push(
      `<g class="up" style="animation-delay:${(0.1 + n * 0.1).toFixed(2)}s">`,
    );
    b.push(
      `<rect x="${tx}" y="${ty}" width="${tw}" height="100" rx="26" fill="${n ? p.surfaceContainerHigh : p.primaryContainer}"/>`,
    );
    b.push(
      pop(
        `<path class="${n ? 'spin-r' : 'spin'}" d="${shape(sh, tx + 52, ty + 50, 30)}" fill="${n ? p.secondaryContainer : p.primary}"/>`,
        0.2 + n * 0.1,
      ),
    );
    b.push(
      icon(
        glyph,
        tx + 38,
        ty + 36,
        28,
        n ? p.onSecondaryContainer : p.onPrimary,
        opts.iconFill,
      ),
    );
    const number = value === undefined ? '—' : String(value);
    const fg = n ? p.onSurface : p.onPrimaryContainer;
    b.push(txt(tx + 100, ty + 56, number, 40, fg, { weight: 700 }));
    if (value !== undefined) {
      b.push(
        txt(tx + 108 + textWidth(number, 40, 700), ty + 56, 'days', 16, fg, {
          weight: 600,
        }),
      );
    }
    b.push(
      txt(
        tx + 100,
        ty + 80,
        fit(label, 15, tw - 120, 500),
        15,
        n ? p.onSurfaceVariant : p.onPrimaryContainer,
        {
          weight: 500,
        },
      ),
    );
    b.push('</g>');
  });
  return { body: b.join(''), width: W, height: h };
}

// Wave
export function waveBlock(p: Palette): Drawing {
  const h = 28;
  const amp = 5;
  const length = 48;
  const points: string[] = [];
  for (let x = 0; x <= W + length * 2; x += 4) {
    points.push(
      `${x} ${(h / 2 + amp * Math.sin((2 * Math.PI * x) / length)).toFixed(1)}`,
    );
  }
  const body =
    `<clipPath id="w"><rect x="0" y="0" width="${W}" height="${h}"/></clipPath><g clip-path="url(#w)">` +
    `<path class="wave" d="M${points.join(' L')}" fill="none" stroke="${p.primary}" stroke-width="5" stroke-linecap="round"/></g>`;
  return { body, width: W, height: h };
}

// Projects
export function projectBlock(
  repo: Project,
  p: Palette,
  index: number,
  choice?: ProjectChoice,
  filled = false,
): Drawing {
  const w = 412;
  const h = 232;
  const delay = 0.08 * index;
  const sh: ShapeName =
    (choice?.shape as ShapeName | undefined) ||
    (['cookie', 'clover', 'sunny', 'flower'] as ShapeName[])[index % 4] ||
    'cookie';
  const glyph =
    choice?.icon || (repo.language ? techIcon(repo.language) : 'code');
  const b: string[] = [
    `<rect width="${w}" height="${h}" rx="28" fill="${p.surfaceContainerHigh}"/>`,
  ];
  b.push(
    pop(
      `<path class="spin" d="${shape(sh, 52, 52, 30)}" fill="${p.primaryContainer}"/>`,
      delay,
    ),
  );
  b.push(
    pop(icon(glyph, 39, 39, 26, p.onPrimaryContainer, filled), delay + 0.08),
  );
  b.push(
    `<circle cx="${w - 40}" cy="40" r="18" fill="${p.surfaceContainerHighest}"/>`,
  );
  b.push(icon('arrow_outward', w - 50, 30, 20, p.onSurfaceVariant, filled));
  const tx = 24;
  const title = fit(repo.name, 23, w - 48 - (repo.fork ? 60 : 0), 650);
  b.push(
    txt(tx, 116, title, 23, p.onSurface, {
      weight: 650,
      cls: 'up',
      delay: delay + 0.1,
    }),
  );
  if (repo.fork) {
    const label = 'Fork';
    const fw = textWidth(label, 12, 600) + 18;
    const fx = tx + textWidth(title, 23, 650) + 10;
    b.push(
      pop(
        `<rect x="${fx.toFixed(1)}" y="98" width="${fw.toFixed(1)}" height="22" rx="11" fill="${p.tertiaryContainer}"/>` +
          txt(fx + fw / 2, 113, label, 12, p.onTertiaryContainer, {
            weight: 600,
            anchor: 'middle',
          }),
        delay + 0.25,
      ),
    );
  }
  const description = repo.description || 'No description yet.';
  wrap(description, 15, w - 48, 400, 2).forEach((line, n) => {
    b.push(
      txt(tx, 142 + n * 21, line, 15, p.onSurfaceVariant, {
        cls: 'up',
        delay: delay + 0.18 + n * 0.05,
      }),
    );
  });
  if (repo.language) {
    const [markup] = chip(p, tx, 184, repo.language, {
      delay: delay + 0.3,
      h: 28,
      size: 13,
      style: 'tonal',
      filled,
    });
    b.push(markup);
  }
  const label = String(repo.stars);
  const sw = textWidth(label, 14, 600);
  b.push(
    pop(
      icon('star', w - 24 - sw - 22, 188, 19, p.primary) +
        txt(w - 24, 203, label, 14, p.onSurfaceVariant, {
          weight: 600,
          anchor: 'end',
        }),
      delay + 0.4,
    ),
  );
  return { body: b.join(''), width: w, height: h };
}

// Socials
export interface SocialLink {
  label: string;
  icon: string;
  url: string;
}

export function socialBlock(
  item: SocialLink,
  p: Palette,
  index: number,
  filled = false,
): Drawing {
  const h = 48;
  const label = item.label;
  const w = 18 + 24 + 10 + textWidth(label, 16, 600) + 20;
  const body = pop(
    `<rect x="1" y="1" width="${(w - 2).toFixed(1)}" height="${h - 2}" rx="24" fill="${p.secondaryContainer}"/>` +
      icon(item.icon, 18, 12, 24, p.onSecondaryContainer, filled) +
      txt(52, 30, label, 16, p.onSecondaryContainer, { weight: 600 }),
    index * 0.06,
  );
  return { body, width: w, height: h };
}

/** The look of one link on the links card. */
export interface LinkLook {
  variant: 'icon' | 'chip';
  fill: 'tonal' | 'filled' | 'outlined' | 'brand';
  shape: ShapeName;
  iconFill?: boolean;
}

/** Padding, gap and tile size of the card that holds the links. */
export const LINK_ROW = { pad: 24, gap: 10, height: 56 } as const;

/** Width of one link tile; the card row uses the same number. */
export function linkWidth(
  item: SocialLink,
  variant: LinkLook['variant'],
): number {
  return variant === 'icon'
    ? LINK_ROW.height
    : 18 + 24 + 10 + textWidth(item.label, 16, 600) + 20;
}

/** One link at 0,0: a chip with its name, or only the icon. */
export function linkTile(
  item: SocialLink,
  p: Palette,
  look: LinkLook,
): Drawing {
  const h = LINK_ROW.height;
  const brand = item.icon.startsWith('brand:') ? item.icon.slice(6) : '';
  const w = linkWidth(item, look.variant);
  const [bg, fg] =
    look.fill === 'filled'
      ? [p.primary, p.onPrimary]
      : look.fill === 'outlined'
        ? ['none', p.onSurface]
        : [p.secondaryContainer, p.onSecondaryContainer];
  const stroke =
    look.fill === 'outlined'
      ? ` stroke="${p.outlineVariant}" stroke-width="1.5"`
      : '';
  const body =
    look.variant === 'icon'
      ? `<path d="${shape(look.shape, w / 2, h / 2, w / 2)}" fill="${look.fill === 'brand' && brand ? '#ffffff' : bg}"${stroke}/>` +
        icon(item.icon, w / 2 - 12, h / 2 - 12, 24, fg, look.iconFill)
      : `<rect width="${w.toFixed(1)}" height="${h}" rx="${h / 2}" fill="${bg}"${stroke}/>` +
        icon(item.icon, 18, 16, 24, fg, look.iconFill) +
        txt(52, 35, item.label, 16, fg, { weight: 600 });
  return { body, width: w, height: h };
}

export interface LinkRowLayout {
  /** True when the links and both end caps fit on one 840px line. */
  fits: boolean;
  height: number;
  cap: number;
  /** Tile width plus the gap after it, for each link. */
  widths: number[];
}

/**
 * Split the links into one card: a left cap, one image per link and a right
 * cap. Each link image can then sit inside its own link in the README.
 */
export function linkRowLayout(
  items: SocialLink[],
  variant: LinkLook['variant'],
): LinkRowLayout {
  const widths = items.map((item) => linkWidth(item, variant) + LINK_ROW.gap);
  const total = widths.reduce((sum, width) => sum + width, 0);
  // Both end caps need at least 28px so the card still reads as rounded.
  const fits = items.length > 0 && total + 56 <= W;
  return {
    fits,
    height: LINK_ROW.height + LINK_ROW.pad * 2,
    cap: fits ? (W - total) / 2 : 0,
    widths,
  };
}

/** A rounded end of the links card, drawn behind the first or last link. */
export function linkCapBlock(
  side: 'left' | 'right',
  p: Palette,
  items: SocialLink[],
  look: LinkLook,
): Drawing | null {
  const layout = linkRowLayout(items, look.variant);
  if (!layout.fits) return null;
  const body =
    side === 'left'
      ? `<rect width="${(layout.cap + 40).toFixed(1)}" height="${layout.height}" rx="32" fill="${p.surfaceContainerLow}"/>`
      : `<rect x="-40" width="${(layout.cap + 40).toFixed(1)}" height="${layout.height}" rx="32" fill="${p.surfaceContainerLow}"/>`;
  return { body, width: layout.cap, height: layout.height };
}

/** One link image inside the card row: card background, gap, then the tile. */
export function linkPieceBlock(
  items: SocialLink[],
  index: number,
  p: Palette,
  look: LinkLook,
): Drawing | null {
  const layout = linkRowLayout(items, look.variant);
  const item = items[index];
  const width = layout.widths[index];
  if (!layout.fits || !item || width === undefined) return null;
  const tile = linkTile(item, p, look);
  const body =
    `<rect width="${(width + 1).toFixed(1)}" height="${layout.height}" fill="${p.surfaceContainerLow}"/>` +
    `<g transform="translate(${LINK_ROW.gap / 2} ${LINK_ROW.pad})">${tile.body}</g>`;
  return { body, width, height: layout.height };
}

/**
 * The links card under the hero: every social link in one image.
 *
 * One image keeps the card look, which separate chips cannot do on GitHub.
 */
export function socialsCardBlock(
  items: SocialLink[],
  p: Palette,
  look: LinkLook,
): Drawing {
  const pad = LINK_ROW.pad;
  const size = LINK_ROW.height;
  const gap = LINK_ROW.gap;
  const body: string[] = [];
  let x = pad;
  let y = pad;
  let rows = 1;
  items.forEach((item, index) => {
    const width = linkWidth(item, look.variant);
    if (x + width > W - pad) {
      x = pad;
      y += size + gap;
      rows += 1;
    }
    body.push(
      `<g transform="translate(${x.toFixed(1)} ${y})">${pop(
        linkTile(item, p, look).body,
        0.06 * index,
      )}</g>`,
    );
    x += width + gap;
  });
  const h = pad * 2 + rows * size + (rows - 1) * gap;
  const card = `<rect width="${W}" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>`;
  return { body: card + body.join(''), width: W, height: h };
}

/**
 * The links card as one row, matching the pieces the README links separately.
 * Falls back to the wrapped card when too many links fit only in rows.
 */
export function linksRowBlock(
  items: SocialLink[],
  p: Palette,
  look: LinkLook,
): Drawing {
  const layout = linkRowLayout(items, look.variant);
  if (!layout.fits) return socialsCardBlock(items, p, look);
  const card = `<rect width="${W}" height="${layout.height}" rx="32" fill="${p.surfaceContainerLow}"/>`;
  let x = layout.cap + LINK_ROW.gap / 2;
  const body = items
    .map((item, index) => {
      const markup = `<g transform="translate(${x.toFixed(1)} ${LINK_ROW.pad})">${pop(
        linkTile(item, p, look).body,
        0.06 * index,
      )}</g>`;
      x += layout.widths[index] ?? 0;
      return markup;
    })
    .join('');
  return { body: card + body, width: W, height: layout.height };
}

/** The buttons card: every link button in one image. */
export function buttonsCardBlock(
  items: LinkButton[],
  p: Palette,
  filled = false,
): Drawing {
  const pad = 24;
  let x = pad;
  let y = pad;
  let rows = 1;
  const body: string[] = [];
  items.forEach((btn, index) => {
    const drawn = buttonBlock(btn, p, index, filled);
    if (x + drawn.width > W - pad) {
      x = pad;
      y += 56 + 10;
      rows += 1;
    }
    body.push(
      `<g transform="translate(${x.toFixed(1)} ${y})">${drawn.body}</g>`,
    );
    x += drawn.width + 10;
  });
  const h = pad * 2 + rows * 56 + (rows - 1) * 10;
  const card = `<rect width="${W}" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>`;
  return { body: card + body.join(''), width: W, height: h };
}

// Buttons
export interface LinkButton {
  label: string;
  icon: string;
  url: string;
  style: 'filled' | 'tonal';
}

/** Padding, gap and cap size of the card that holds the buttons. */
export const BUTTON_ROW = {
  pad: 20,
  gap: 8,
  cap: 28,
  height: 56,
} as const;

/** Width of one button pill; the card row uses the same number. */
export function buttonWidth(btn: LinkButton): number {
  return 56 + (btn.icon ? 32 : 0) + textWidth(btn.label, 17, 600);
}

export interface ButtonRowLayout {
  /** True when the buttons and both end caps fit on one 840px line. */
  fits: boolean;
  height: number;
  cap: number;
  /** Pill width plus the gap after it, for each button. */
  widths: number[];
}

/**
 * Split the buttons into one card: a left cap, one image per button and a right
 * cap. Each button image can then sit inside its own link in the README.
 */
export function buttonRowLayout(items: LinkButton[]): ButtonRowLayout {
  const widths = items.map((btn) => buttonWidth(btn) + BUTTON_ROW.gap);
  const total = widths.reduce((sum, width) => sum + width, 0);
  const fits = items.length > 0 && total + BUTTON_ROW.cap * 2 <= W;
  return {
    fits,
    height: BUTTON_ROW.height + BUTTON_ROW.pad * 2,
    cap: fits ? (W - total) / 2 : 0,
    widths,
  };
}

/** A rounded end of the button card, drawn behind the first or last button. */
export function buttonCapBlock(
  side: 'left' | 'right',
  p: Palette,
  items: LinkButton[],
): Drawing | null {
  const layout = buttonRowLayout(items);
  if (!layout.fits) return null;
  const body =
    side === 'left'
      ? `<rect width="${(layout.cap + 40).toFixed(1)}" height="${layout.height}" rx="32" fill="${p.surfaceContainerLow}"/>`
      : `<rect x="-40" width="${(layout.cap + 40).toFixed(1)}" height="${layout.height}" rx="32" fill="${p.surfaceContainerLow}"/>`;
  return { body, width: layout.cap, height: layout.height };
}

/** One button image inside the card row: card background, gap, then the pill. */
export function buttonPieceBlock(
  items: LinkButton[],
  index: number,
  p: Palette,
  filled = false,
): Drawing | null {
  const layout = buttonRowLayout(items);
  const btn = items[index];
  const width = layout.widths[index];
  if (!layout.fits || !btn || width === undefined) return null;
  const drawn = buttonBlock(btn, p, index, filled);
  const body =
    `<rect width="${(width + 1).toFixed(1)}" height="${layout.height}" fill="${p.surfaceContainerLow}"/>` +
    `<g transform="translate(${BUTTON_ROW.gap / 2} ${BUTTON_ROW.pad})">${drawn.body}</g>`;
  return { body, width, height: layout.height };
}

export function buttonBlock(
  btn: LinkButton,
  p: Palette,
  index: number,
  filled = false,
): Drawing {
  const h = BUTTON_ROW.height;
  const size = 17;
  const iconWidth = btn.icon ? 32 : 0;
  const w = buttonWidth(btn);
  const [bg, fg] =
    btn.style === 'filled'
      ? [p.primary, p.onPrimary]
      : [p.secondaryContainer, p.onSecondaryContainer];
  let body = `<rect width="${w.toFixed(1)}" height="${h}" rx="28" fill="${bg}"/>`;
  if (btn.icon) body += icon(btn.icon, 28, (h - 22) / 2, 22, fg, filled);
  body += txt(28 + iconWidth, h / 2 + 6, btn.label, size, fg, { weight: 600 });
  return { body: pop(body, index * 0.08), width: w, height: h };
}

export function wrapDrawing(
  drawing: Drawing,
  title: string,
  motion: boolean,
): string {
  return svg(drawing.width, drawing.height, drawing.body, title, motion);
}
