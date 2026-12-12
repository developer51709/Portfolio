/**
 * `GET /api/cards/profile` — the GitHub profile README card.
 *
 * The look copies Expressive Profile (github.com/metawka/expressive-profile,
 * MIT): a Material 3 palette from one seed colour, Google Sans Flex, blobby
 * shapes, chips, stat tiles, a 21-day calendar and a language bar. The colours
 * and text come from the admin page, so the README never needs an edit.
 */
import type { ProfileCardSettings, SiteSettings } from '../settings.ts';
import {
  chip,
  fit,
  icon,
  mix,
  pop,
  shape,
  svg,
  textWidth,
  txt,
  wrap,
} from './expressive/kit.ts';
import { palette } from './expressive/palette.ts';
import type { Palette, SchemeName, ShapeName } from './expressive/types.ts';
import type { CardRequest, CardResult } from './types.ts';

const USERNAME = 'developer51709';
const W = 840;
const HERO_H = 300;
const GAP = 12;
const HEX = /^#[0-9a-fA-F]{6}$/;
const CHIP_ICONS = ['location_on', 'code', 'palette'];

const DEFAULTS: ProfileCardSettings = {
  seed: '#ff5ca8',
  scheme: 'tonalSpot',
  avatarShape: 'cookie12',
  greeting: "Hi, I'm",
  subtitle: 'I build interfaces and small useful tools.',
  chips: ['Earth', 'TypeScript · Python'],
  motion: true,
  showStats: true,
  theme: 'dark',
};

interface Day {
  c: number;
  day: number;
  today: boolean;
}

interface Data {
  name: string;
  repos: number;
  stars: number;
  followers: number;
  /** `[language, percent]`, sorted by size. */
  languages: Array<[string, number]>;
  contributions: number | null;
  weeks: Day[][] | null;
}

interface CardConfig extends ProfileCardSettings {
  username: string;
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

const dataCache = new Map<string, { value: Data; expires: number }>();
const avatarCache = new Map<
  string,
  { value: string | null; expires: number }
>();
const DATA_TTL_MS = 10 * 60 * 1000;
const AVATAR_TTL_MS = 6 * 60 * 60 * 1000;

async function github(pathname: string, token?: string): Promise<unknown> {
  const response = await fetch(`https://api.github.com${pathname}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'sorenthedev-profile-card',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok)
    throw new Error(`GitHub request failed: ${response.status}`);
  return response.json();
}

interface Calendar {
  total: number;
  weeks: Day[][] | null;
}

/** One year of contributions; rows line up Sunday-first like GitHub's graph. */
async function contributions(
  username: string,
  token: string,
): Promise<Calendar> {
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 1);
  const query = `query ($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount } }
        }
      }
    }
  }`;
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'sorenthedev-profile-card',
    },
    body: JSON.stringify({
      query,
      variables: {
        login: username,
        from: from.toISOString(),
        to: to.toISOString(),
      },
    }),
  });
  if (!response.ok) throw new Error(`GitHub GraphQL HTTP ${response.status}`);
  const payload = (await response.json()) as {
    errors?: Array<{ message?: string }>;
    data?: {
      user?: {
        contributionsCollection?: {
          contributionCalendar?: {
            totalContributions?: number;
            weeks?: Array<{
              contributionDays?: Array<{
                date: string;
                contributionCount?: number;
              }>;
            }>;
          };
        };
      };
    };
  };
  if (payload.errors?.length) {
    throw new Error(payload.errors[0]?.message ?? 'GitHub GraphQL error');
  }
  const calendar =
    payload.data?.user?.contributionsCollection?.contributionCalendar;
  if (!calendar) throw new Error('GitHub returned no calendar');

  const todayKey = new Date().toISOString().slice(0, 10);
  const weeks = (calendar.weeks ?? []).slice(-3).map((week) => {
    const slots: Array<Day | null> = new Array(7).fill(null);
    for (const day of week.contributionDays ?? []) {
      const date = new Date(`${day.date}T00:00:00Z`);
      if (Number.isNaN(date.getTime())) continue;
      slots[date.getUTCDay()] = {
        c: Number(day.contributionCount ?? 0),
        day: date.getUTCDate(),
        today: day.date === todayKey,
      };
    }
    return slots;
  });

  return {
    total: Number(calendar.totalContributions ?? 0),
    weeks: weeks.length ? (weeks as Day[][]) : null,
  };
}

async function fetchData(username: string): Promise<Data> {
  const token = process.env.GITHUB_TOKEN;
  const profile = (await github(`/users/${username}`, token)) as Record<
    string,
    unknown
  >;

  const repos: Array<Record<string, unknown>> = [];
  for (let page = 1; page <= 3; page += 1) {
    const batch = (await github(
      `/users/${username}/repos?per_page=100&sort=updated&page=${page}`,
      token,
    )) as Array<Record<string, unknown>>;
    repos.push(
      ...batch.filter(
        (repo) =>
          !repo.fork &&
          (repo.owner as Record<string, unknown> | undefined)?.login ===
            username,
      ),
    );
    if (batch.length < 100) break;
  }

  const languageCounts = new Map<string, number>();
  for (const repo of repos) {
    const language = String(repo.language ?? '').trim();
    if (language) {
      languageCounts.set(language, (languageCounts.get(language) ?? 0) + 1);
    }
  }
  const top = [...languageCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6);
  const tagged = top.reduce((total, [, amount]) => total + amount, 0);
  const languages: Array<[string, number]> = top.map(([name, amount]) => [
    name,
    tagged ? (100 * amount) / tagged : 0,
  ]);

  let calendar: Calendar | null = null;
  if (token) {
    try {
      calendar = await contributions(username, token);
    } catch (error) {
      console.error('profile card contributions:', (error as Error).message);
    }
  }

  return {
    name: String(profile.name ?? username),
    repos: Number(profile.public_repos ?? repos.length),
    stars: repos.reduce(
      (total, repo) => total + Number(repo.stargazers_count ?? 0),
      0,
    ),
    followers: Number(profile.followers ?? 0),
    languages,
    contributions: calendar ? calendar.total : null,
    weeks: calendar?.weeks ?? null,
  };
}

async function loadData(username: string): Promise<Data> {
  const hit = dataCache.get(username);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = await fetchData(username);
  dataCache.set(username, { value, expires: Date.now() + DATA_TTL_MS });
  return value;
}

async function loadAvatar(username: string): Promise<string | null> {
  const hit = avatarCache.get(username);
  if (hit && hit.expires > Date.now()) return hit.value;
  let value: string | null = null;
  try {
    const response = await fetch(
      `https://github.com/${encodeURIComponent(username)}.png?size=256`,
      { redirect: 'follow' },
    );
    if (response.ok) {
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > 0 && buffer.length <= 1_500_000) {
        const type = response.headers.get('content-type') ?? 'image/png';
        value = `data:${type};base64,${buffer.toString('base64')}`;
      }
    }
  } catch {
    value = null;
  }
  avatarCache.set(username, { value, expires: Date.now() + AVATAR_TTL_MS });
  return value;
}

// ---------------------------------------------------------------------------
// Settings and query overrides
// ---------------------------------------------------------------------------

function config(settings: SiteSettings, query: URLSearchParams): CardConfig {
  const saved = settings.profileCard;
  const seedValue = (query.get('seed') ?? saved.seed).trim();
  const schemeValue = (query.get('scheme') ?? saved.scheme).trim();
  const shapeValue = (query.get('shape') ?? saved.avatarShape).trim();
  const themeValue = (query.get('theme') ?? saved.theme).trim();
  const boolean = (name: string, fallback: boolean): boolean => {
    const value = query.get(name);
    if (value === null) return fallback;
    return value !== '0' && value !== 'false';
  };
  const chips = query.has('chip')
    ? query.getAll('chip')
    : saved.chips.length
      ? saved.chips
      : DEFAULTS.chips;

  return {
    seed: HEX.test(seedValue) ? seedValue.toLowerCase() : DEFAULTS.seed,
    scheme: (
      ['tonalSpot', 'vibrant', 'expressive', 'fidelity', 'monochrome'] as const
    ).includes(schemeValue as SchemeName)
      ? (schemeValue as SchemeName)
      : DEFAULTS.scheme,
    avatarShape: (
      [
        'cookie',
        'cookie12',
        'clover',
        'sunny',
        'flower',
        'pill',
        'soft',
        'gem',
      ] as const
    ).includes(shapeValue as ShapeName)
      ? (shapeValue as ShapeName)
      : DEFAULTS.avatarShape,
    greeting:
      (query.get('greeting') ?? saved.greeting).trim().slice(0, 40) ||
      DEFAULTS.greeting,
    subtitle:
      (query.get('subtitle') ?? saved.subtitle).trim().slice(0, 140) ||
      DEFAULTS.subtitle,
    chips: chips
      .map((label) => label.trim().slice(0, 40))
      .filter(Boolean)
      .slice(0, 3),
    motion: boolean('motion', saved.motion),
    showStats: boolean('stats', saved.showStats),
    theme: themeValue === 'light' ? 'light' : 'dark',
    username:
      query.get('username')?.trim() ||
      settings.github.username.trim() ||
      USERNAME,
  };
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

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
    pop(icon(glyph, x + 9, y + 9, 22, p.onPrimaryContainer ?? ''), 0.05) +
    txt(
      x + 54,
      y + 28,
      fit(label, 24, W - x - 82, 600),
      24,
      p.onSurface ?? '',
      {
        weight: 600,
        cls: 'up',
      },
    )
  );
}

function hero(
  c: CardConfig,
  p: Palette,
  avatar: string | null,
  name: string,
): { body: string; height: number } {
  const h = HERO_H;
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
    b.push(icon('person', cx - 44, cy - 44, 88, p.onPrimaryContainer ?? ''));
  }

  const x = 294;
  const room = W - x - 40;
  const size = Math.max(
    26,
    Math.min(68, room / Math.max(1, textWidth(name, 1, 700))),
  );
  b.push(
    txt(x, 92, c.greeting, 22, p.onSurfaceVariant ?? '', {
      weight: 500,
      cls: 'up',
      delay: 0.1,
    }),
  );
  b.push(
    pop(
      txt(x - 3, 156, name, size, p.onSurface ?? '', { cls: 'wght' }),
      0.2,
      'up',
    ),
  );
  wrap(c.subtitle, 19, 430, 400, 2).forEach((line, n) => {
    b.push(
      txt(x, 194 + n * 26, line, 19, p.onSurfaceVariant ?? '', {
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

  return { body: b.join(''), height: h };
}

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
    icon(glyph, x + 24, y + 24, 20, p.onPrimaryContainer ?? '') +
    txt(x + 62, y + 46, value, 30, p.onSurface ?? '', { weight: 700 }) +
    txt(
      x + 20,
      y + 78,
      fit(label, 14, width - 32, 500),
      14,
      p.onSurfaceVariant ?? '',
      {
        weight: 500,
      },
    ) +
    '</g>'
  );
}

function stats(data: Data, p: Palette): { body: string; height: number } {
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
      txt(432, 100, 'Last 21 days', 14, p.onSurfaceVariant ?? '', {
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
          p.onSurfaceVariant ?? '',
          {
            weight: 600,
            cls: 'fade',
            delay: 0.15,
            anchor: 'middle',
          },
        ),
      );
    });
    const base = p.surfaceContainerHighest ?? '';
    const levels = [
      base,
      mix(base, p.primary ?? '', 0.4),
      mix(base, p.primary ?? '', 0.65),
      mix(base, p.primary ?? '', 0.85),
      p.primary ?? '',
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
        const fg =
          level >= 3 ? (p.onPrimary ?? '') : (p.onSurfaceVariant ?? '');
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
      txt(
        28,
        ly,
        'Languages across my repositories',
        14,
        p.onSurfaceVariant ?? '',
        {
          weight: 600,
          cls: 'fade',
          delay: 0.3,
        },
      ),
    );
    const surface = p.surfaceContainerLow ?? '';
    const colors = [
      p.primary ?? '',
      p.tertiary ?? '',
      p.secondary ?? '',
      mix(p.primary ?? '', surface, 0.45),
      mix(p.tertiary ?? '', surface, 0.45),
      mix(p.secondary ?? '', surface, 0.45),
      p.outline ?? '',
      p.outlineVariant ?? '',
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
            txt(rx + 15, ly2, label, 14, p.onSurfaceVariant ?? '', {
              weight: 500,
            }),
          0.6 + n * 0.06,
          'fade',
        ),
      );
    });
  }

  return { body: b.join(''), height: h };
}

function errorCard(message: string, p: Palette, rounded: boolean): string {
  const h = 120;
  return svg(
    W,
    h,
    `<rect width="${W}" height="${h}" rx="${rounded ? 32 : 0}" fill="${p.surfaceContainerLow}"/>` +
      txt(W / 2, h / 2 + 5, message, 15, p.onSurfaceVariant ?? '', {
        weight: 500,
        anchor: 'middle',
      }),
    'GitHub card unavailable',
    false,
  );
}

async function handler({ query, settings }: CardRequest): Promise<CardResult> {
  const c = config(settings, query);
  const p = palette(c.seed, c.scheme, c.theme === 'dark');

  if (!/^(?!-)[a-zA-Z0-9-]{1,39}(?<!-)$/.test(c.username)) {
    return { svg: errorCard('Invalid username', p, true), status: 400 };
  }

  try {
    const [data, avatar] = await Promise.all([
      loadData(c.username),
      loadAvatar(c.username),
    ]);
    const top = hero(c, p, avatar, data.name || c.username);
    const parts = [top.body];
    let height = top.height;
    if (c.showStats) {
      const bottom = stats(data, p);
      parts.push(
        `<g transform="translate(0 ${top.height + GAP})">${bottom.body}</g>`,
      );
      height += GAP + bottom.height;
    }
    return {
      svg: svg(W, height, parts.join(''), `${data.name} on GitHub`, c.motion),
      maxAgeSeconds: 900,
    };
  } catch (error) {
    console.error('profile card error:', error);
    return {
      svg: errorCard('GitHub data is temporarily unavailable', p, true),
      status: 502,
    };
  }
}

export default handler;
