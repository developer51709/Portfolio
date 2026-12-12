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

/** A project slot: which repository, which icon, which shape behind it. */
export interface ProjectChoice {
  repo: string;
  icon: string;
  shape: ShapeName | '';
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
];

export interface CardConfig {
  seed: string;
  scheme: SchemeName;
  avatarShape: ShapeName;
  greeting: string;
  subtitle: string;
  chips: string[];
  about: string[];
  stack: string[];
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

const CHIP_ICONS = ['location_on', 'code', 'palette'];
const ABOUT_ICONS = ['person', 'code', 'palette', 'work', 'school'];

const TECH_ICONS: Record<string, string> = {
  typescript: 'brand:typescript',
  javascript: 'brand:javascript',
  python: 'brand:python',
  rust: 'brand:rust',
  go: 'brand:go',
  kotlin: 'brand:kotlin',
  swift: 'brand:swift',
  react: 'brand:react',
  'node.js': 'brand:nodedotjs',
  nodejs: 'brand:nodedotjs',
  next: 'brand:nextdotjs',
  'next.js': 'brand:nextdotjs',
  html: 'brand:html5',
  css: 'brand:css',
  docker: 'brand:docker',
  git: 'brand:git',
  figma: 'brand:figma',
  tailwind: 'brand:tailwindcss',
  vite: 'brand:vite',
  postgresql: 'brand:postgresql',
  postgres: 'brand:postgresql',
  svelte: 'brand:svelte',
  vue: 'brand:vuedotjs',
  'c++': 'brand:cplusplus',
  'c#': 'brand:dotnet',
  php: 'brand:php',
  dart: 'brand:dart',
};

function techIcon(label: string): string {
  return TECH_ICONS[label.trim().toLowerCase()] ?? 'code';
}

function sectionTitle(
  x: number,
  y: number,
  label: string,
  glyph: string,
  p: Palette,
): string {
  const tile = `<path class="pop" d="${shape('cookie', x + 20, y + 20, 20)}" fill="${p.primaryContainer}"/>`;
  return (
    tile +
    pop(icon(glyph, x + 9, y + 9, 22, p.onPrimaryContainer), 0.05) +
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
  name: string,
): Drawing {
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
    b.push(icon('person', cx - 44, cy - 44, 88, p.onPrimaryContainer));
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
  wrap(c.subtitle, 19, 430, 400, 2).forEach((line, n) => {
    b.push(
      txt(x, 194 + n * 26, line, 19, p.onSurfaceVariant, {
        cls: 'up',
        delay: 0.35 + n * 0.08,
      }),
    );
  });
  let chipX = x;
  c.chips.forEach((label, n) => {
    const [markup, width] = chip(p, chipX, 236, label, {
      icon: CHIP_ICONS[n] ?? 'code',
      delay: 0.6 + n * 0.1,
      style: 'tonal',
    });
    if (chipX + width > W - 24) return;
    b.push(markup);
    chipX += width + 8;
  });

  return { body: b.join(''), width: W, height: h };
}

// About
export function aboutBlock(items: string[], p: Palette): Drawing {
  const row = 54;
  const h = 92 + row * items.length;
  const b: string[] = [
    `<rect width="${W}" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>`,
  ];
  b.push(sectionTitle(28, 26, 'About me', 'favorite', p));
  items.forEach((label, n) => {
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
        ABOUT_ICONS[n % ABOUT_ICONS.length] ?? 'code',
        45,
        mid - 9,
        18,
        p.onSecondaryContainer,
      ),
    );
    b.push(
      txt(82, mid + 6, fit(label, 17, W - 130, 500), 17, p.onSurface, {
        weight: 500,
      }),
    );
    b.push('</g>');
  });
  return { body: b.join(''), width: W, height: h };
}

// Stack
export function stackBlock(items: string[], p: Palette): Drawing {
  let x = 28;
  let y = 86;
  const b: string[] = [
    `<rect width="${W}" height="0" rx="32" fill="${p.surfaceContainerLow}"/>`,
  ];
  items.forEach((label, n) => {
    const [, width] = chip(p, 0, 0, label, { icon: techIcon(label) });
    if (x + width > W - 28) {
      x = 28;
      y += 44;
    }
    b.push(
      chip(p, x, y, label, { icon: techIcon(label), delay: 0.1 + n * 0.05 })[0],
    );
    x += width + 8;
  });
  const h = y + 36 + 22;
  b[0] = `<rect width="${W}" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>`;
  b.splice(1, 0, sectionTitle(28, 26, 'Tech stack', 'code', p));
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
): string {
  return (
    `<g class="up" style="animation-delay:${delay.toFixed(2)}s">` +
    `<rect x="${x}" y="${y}" width="${width}" height="96" rx="24" fill="${p.surfaceContainerHigh}"/>` +
    `<path d="${shape(sh, x + 34, y + 34, 18)}" fill="${p.primaryContainer}"/>` +
    icon(glyph, x + 24, y + 24, 20, p.onPrimaryContainer) +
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

export function statsBlock(data: ReadmeData, p: Palette): Drawing {
  const langs = data.languages;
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
  b.push(sectionTitle(28, 26, 'GitHub activity', 'monitoring', p));

  const tiles: Array<[string, number | null, string, ShapeName]> = [
    ['star', data.stars, 'Stars earned', 'cookie'],
    ['commit', data.contributions, 'Contributions this year', 'clover'],
    ['book_2', data.repos, 'Public repos', 'sunny'],
    ['group', data.followers, 'Followers', 'flower'],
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
export function streakBlock(data: ReadmeData, p: Palette): Drawing {
  const h = 214;
  const b: string[] = [
    `<rect width="${W}" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>`,
  ];
  b.push(sectionTitle(28, 26, 'Streak', 'local_fire_department', p));
  const tw = (W - 56 - 12) / 2;
  const tiles: Array<[number | undefined, string, ShapeName, string]> = [
    [data.streak?.current, 'Current streak', 'sunny', 'local_fire_department'],
    [data.streak?.longest, 'Longest this year', 'flower', 'trophy'],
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
  b.push(pop(icon(glyph, 39, 39, 26, p.onPrimaryContainer), delay + 0.08));
  b.push(
    `<circle cx="${w - 40}" cy="40" r="18" fill="${p.surfaceContainerHighest}"/>`,
  );
  b.push(icon('arrow_outward', w - 50, 30, 20, p.onSurfaceVariant));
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
): Drawing {
  const h = 48;
  const label = item.label;
  const w = 18 + 24 + 10 + textWidth(label, 16, 600) + 20;
  const body = pop(
    `<rect x="1" y="1" width="${(w - 2).toFixed(1)}" height="${h - 2}" rx="24" fill="${p.secondaryContainer}"/>` +
      icon(item.icon, 18, 12, 24, p.onSecondaryContainer) +
      txt(52, 30, label, 16, p.onSecondaryContainer, { weight: 600 }),
    index * 0.06,
  );
  return { body, width: w, height: h };
}

// Buttons
export interface LinkButton {
  label: string;
  icon: string;
  url: string;
  style: 'filled' | 'tonal';
}

export function buttonBlock(
  btn: LinkButton,
  p: Palette,
  index: number,
): Drawing {
  const h = 56;
  const size = 17;
  const iconWidth = btn.icon ? 32 : 0;
  const w = 56 + iconWidth + textWidth(btn.label, size, 600);
  const [bg, fg] =
    btn.style === 'filled'
      ? [p.primary, p.onPrimary]
      : [p.secondaryContainer, p.onSecondaryContainer];
  let body = `<rect width="${w.toFixed(1)}" height="${h}" rx="28" fill="${bg}"/>`;
  if (btn.icon) body += icon(btn.icon, 28, (h - 22) / 2, 22, fg);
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
