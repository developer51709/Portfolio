/**
 * `GET /api/readme/:block` — one SVG per README block.
 *
 * The profile README shows one image per block, so a colour change or a new
 * project only redraws what that block reads. Unknown blocks are a 404, and a
 * failed GitHub fetch answers with a small error card like the other cards.
 */
import { isBlock, resolveConfig } from '../cards/expressive/config.ts';
import {
  loadAvatar,
  loadReadmeData,
  resolveProjects,
} from '../cards/expressive/data.ts';
import { linkButtons, socialLinks } from '../cards/expressive/links.ts';
import { palette } from '../cards/expressive/palette.ts';
import {
  aboutBlock,
  buttonBlock,
  heroBlock,
  projectBlock,
  PROJECT_ICONS,
  socialBlock,
  stackBlock,
  statsBlock,
  streakBlock,
  waveBlock,
  wrapDrawing,
  type Drawing,
} from '../cards/expressive/render.ts';
import { txt } from '../cards/expressive/kit.ts';
import { svg as svgDocument } from '../cards/expressive/kit.ts';
import type { Palette } from '../cards/expressive/types.ts';
import type { Config } from '../config.ts';
import { json, svg, type RouteHandler } from '../http/response.ts';
import { readSettings } from '../settings.ts';

const MAX_AGE = 300;

function errorSvg(message: string, p: Palette): string {
  const h = 120;
  return svgDocument(
    840,
    h,
    `<rect width="840" height="${h}" rx="32" fill="${p.surfaceContainerLow}"/>` +
      txt(420, h / 2 + 5, message, 15, p.onSurfaceVariant, {
        weight: 500,
        anchor: 'middle',
      }),
    'README card unavailable',
    false,
  );
}

function indexOf(query: URLSearchParams, length: number): number {
  const parsed = Number(query.get('i') ?? 0);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed >= length) return -1;
  return parsed;
}

export function createReadme(config: Config): RouteHandler {
  return async (context) => {
    const block = (context.params.block ?? '').trim().toLowerCase();
    const known = ['project', 'social', 'button', 'meta'];
    if (!isBlock(block) && !known.includes(block)) {
      return json({ error: 'Unknown README block' }, { status: 404 });
    }

    try {
      const settings = await readSettings(config.dataDir);
      const c = resolveConfig(settings, context.url.searchParams);
      const p = palette(c.seed, c.scheme, c.theme === 'dark');

      // The admin preview needs to know how many rows exist before it draws
      // the link and project rows, which live in separate images.
      if (block === 'meta') {
        const data = await loadReadmeData(c.username).catch(() => null);
        return json({
          socials: socialLinks(settings).length,
          buttons: linkButtons(settings).length,
          projects: data ? resolveProjects(data, c.projects).length : 0,
          // Choices for the project popup: every repository plus the icons.
          repos: data?.all.slice(0, 60).map((repo) => repo.name) ?? [],
          icons: PROJECT_ICONS,
        });
      }

      let drawing: Drawing;
      let title = 'README card';

      if (block === 'wave') {
        drawing = waveBlock(p);
      } else if (block === 'about') {
        drawing = aboutBlock(c.about, p);
        title = 'About me';
      } else if (block === 'stack') {
        drawing = stackBlock(c.stack, p);
        title = 'Tech stack';
      } else if (block === 'social' || block === 'button') {
        const items =
          block === 'social' ? socialLinks(settings) : linkButtons(settings);
        const index = indexOf(context.url.searchParams, items.length);
        if (index < 0) return json({ error: 'Unknown item' }, { status: 404 });
        const item = items[index];
        if (!item) return json({ error: 'Unknown item' }, { status: 404 });
        drawing =
          block === 'social'
            ? socialBlock(item as never, p, index)
            : buttonBlock(item as never, p, index);
        title = item.label;
      } else {
        const data = await loadReadmeData(c.username);
        if (block === 'hero') {
          drawing = heroBlock(
            c,
            p,
            await loadAvatar(c.username),
            data.name || c.username,
          );
          title = `${c.greeting} ${data.name || c.username}`;
        } else if (block === 'stats') {
          drawing = statsBlock(data, p);
          title = 'GitHub activity';
        } else if (block === 'streak') {
          drawing = streakBlock(data, p);
          title = 'Streak';
        } else {
          const items = resolveProjects(data, c.projects);
          const index = indexOf(context.url.searchParams, items.length);
          const item = index < 0 ? null : items[index];
          if (!item) return json({ error: 'No such project' }, { status: 404 });
          drawing = projectBlock(item.project, p, index, {
            repo: item.project.name,
            icon: item.icon,
            shape: item.shape as never,
          });
          title = item.project.name;
        }
      }

      return svg(wrapDrawing(drawing, title, c.motion), { maxAge: MAX_AGE });
    } catch (error) {
      console.error(`readme/${block} failed:`, error);
      return svg(
        errorSvg(
          'GitHub data is temporarily unavailable',
          palette('#ff5ca8', 'tonalSpot', true),
        ),
        {
          status: 502,
          maxAge: 60,
        },
      );
    }
  };
}
