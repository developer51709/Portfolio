/**
 * `GET /api/cards/profile` — the hero and stats blocks in one image.
 *
 * The README now embeds one image per block (see `/api/readme/:block`); this
 * endpoint stays for links that point at a single card, and draws the same
 * Material 3 style from the same settings.
 */
import { resolveConfig } from './expressive/config.ts';
import { loadAvatar, loadReadmeData } from './expressive/data.ts';
import { palette } from './expressive/palette.ts';
import { GAP, heroBlock, statsBlock } from './expressive/render.ts';
import { svg, txt } from './expressive/kit.ts';
import type { Palette } from './expressive/types.ts';
import type { CardRequest, CardResult } from './types.ts';

function errorCard(message: string, p: Palette): string {
  const h = 120;
  return svg(
    840,
    h,
    `<rect width="840" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>` +
      txt(420, h / 2 + 5, message, 15, p.onSurfaceVariant, {
        weight: 500,
        anchor: 'middle',
      }),
    'GitHub card unavailable',
    false,
  );
}

async function handler({ query, settings }: CardRequest): Promise<CardResult> {
  const c = resolveConfig(settings, query);
  const p = palette(c.seed, c.scheme, c.theme === 'dark');

  if (!/^(?!-)[a-zA-Z0-9-]{1,39}(?<!-)$/.test(c.username)) {
    return { svg: errorCard('Invalid username', p), status: 400 };
  }

  try {
    const [data, avatar] = await Promise.all([
      loadReadmeData(c.username),
      loadAvatar(c.username),
    ]);
    const top = heroBlock(c, p, avatar, data.name || c.username);
    const parts = [top.body];
    let height = top.height;
    if (c.showStats) {
      const bottom = statsBlock(data, p);
      parts.push(
        `<g transform="translate(0 ${top.height + GAP})">${bottom.body}</g>`,
      );
      height += GAP + bottom.height;
    }
    return {
      svg: svg(840, height, parts.join(''), `${data.name} on GitHub`, c.motion),
      maxAgeSeconds: 900,
    };
  } catch (error) {
    console.error('profile card error:', error);
    return {
      svg: errorCard('GitHub data is temporarily unavailable', p),
      status: 502,
    };
  }
}

export default handler;
