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
import { BRANDS } from '../cards/expressive/icons.ts';
import { socialLinks } from '../cards/expressive/links.ts';
import {
  PICKER_COMMON,
  PICKER_GROUPS,
  pickerLabel,
} from '../cards/expressive/picker.ts';
import { palette } from '../cards/expressive/palette.ts';
import {
  aboutBlock,
  buttonBlock,
  buttonCapBlock,
  buttonPieceBlock,
  buttonsCardBlock,
  heroBlock,
  linkCapBlock,
  linkPieceBlock,
  linksRowBlock,
  projectBlock,
  PICKER_ICONS,
  PROJECT_ICONS,
  socialBlock,
  stackBlock,
  statsBlock,
  streakBlock,
  techIcon,
  waveBlock,
  wrapDrawing,
  type Drawing,
} from '../cards/expressive/render.ts';
import { icon as iconPath, txt } from '../cards/expressive/kit.ts';
import { svg as svgDocument } from '../cards/expressive/kit.ts';
import type { Palette } from '../cards/expressive/types.ts';
import type { Config } from '../config.ts';
import { bytes, json, svg, type RouteHandler } from '../http/response.ts';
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
    const known = [
      'project',
      'social',
      'button',
      'socials',
      'buttons',
      'meta',
      'icon',
      'avatar',
      'button-cap',
      'link-cap',
    ];
    if (!isBlock(block) && !known.includes(block)) {
      return json({ error: 'Unknown README block' }, { status: 404 });
    }

    // The admin page reads the avatar pixels to build a seed colour. GitHub's
    // redirect does not answer CORS, so the bytes come from this origin.
    if (block === 'avatar') {
      const username = (context.url.searchParams.get('username') ?? '').trim();
      if (!/^[A-Za-z0-9-]{1,39}$/.test(username)) {
        return json({ error: 'Unknown username' }, { status: 400 });
      }
      try {
        const upstream = await fetch(
          `https://github.com/${encodeURIComponent(username)}.png?size=64`,
          { redirect: 'follow' },
        );
        const data = Buffer.from(await upstream.arrayBuffer());
        if (!upstream.ok || !data.length) {
          return json({ error: 'Avatar unavailable' }, { status: 502 });
        }
        return new Response(bytes(data), {
          headers: {
            'content-type': upstream.headers.get('content-type') ?? 'image/png',
            'access-control-allow-origin': '*',
            'cache-control': 'public, max-age=3600',
          },
        });
      } catch {
        return json({ error: 'Avatar unavailable' }, { status: 502 });
      }
    }

    try {
      const settings = await readSettings(config.dataDir);
      const c = resolveConfig(settings, context.url.searchParams);
      const p = palette(c.seed, c.scheme, c.theme === 'dark');

      // Tiny icon images for the admin pickers, drawn with the card paths.
      if (block === 'icon') {
        // `label` asks for the icon the stack card draws for that technology.
        const label = context.url.searchParams.get('label');
        const name =
          label === null
            ? (context.url.searchParams.get('i') ?? '').slice(0, 60)
            : techIcon(label);
        // Any brand in the table is valid, so new brands need no second list.
        const known = name.startsWith('brand:')
          ? name.slice(6) in BRANDS
          : PICKER_ICONS.includes(name);
        if (!known) {
          return json({ error: 'Unknown icon' }, { status: 404 });
        }
        const raw = context.url.searchParams.get('c') ?? '';
        const color = /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : '#a1a1aa';
        return svg(
          `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${iconPath(name, 0, 0, 24, color)}</svg>`,
          { maxAge: 86400 },
        );
      }

      // The admin preview needs to know how many rows exist before it draws
      // the link and project rows, which live in separate images.
      if (block === 'meta') {
        const data = await loadReadmeData(c.username).catch(() => null);
        return json({
          socials: c.links.length,
          buttons: c.buttons.length,
          // Prefill for the link editor, from the Socials page.
          socialLinks: socialLinks(settings),
          projects: data ? resolveProjects(data, c.projects).length : 0,
          // Choices for the project popup: every repository plus the icons.
          repos: data?.all.slice(0, 60).map((repo) => repo.name) ?? [],
          icons: PROJECT_ICONS,
          pickers: PICKER_ICONS,
          // The picker groups: the common icons first, then the brand groups.
          picker: {
            common: PICKER_COMMON.map((id) => ({ id, label: pickerLabel(id) })),
            groups: PICKER_GROUPS.map((group) => ({
              title: group.title,
              icons: group.icons.map((id) => ({
                id,
                label: pickerLabel(id),
              })),
            })),
          },
        });
      }

      let drawing: Drawing;
      let title = 'README card';

      if (block === 'wave') {
        drawing = waveBlock(p);
      } else if (block === 'about') {
        drawing = aboutBlock(c.about, p, c.titles.about, c.iconFill);
        title = c.titles.about || 'About me';
      } else if (block === 'stack') {
        drawing = stackBlock(
          c.stack,
          p,
          c.titles.stack,
          c.stackGroups,
          c.iconFill,
        );
        title = c.titles.stack || 'Tech stack';
      } else if (block === 'socials' || block === 'buttons') {
        const items = block === 'socials' ? c.links : c.buttons;
        if (!items.length) return json({ error: 'No links' }, { status: 404 });
        // The links card is drawn as the one row its README pieces make, so
        // the preview matches GitHub. Too many links wrap like before.
        drawing =
          block === 'socials'
            ? linksRowBlock(items, p, { ...c.socials, iconFill: c.iconFill })
            : buttonsCardBlock(items as never, p, c.iconFill);
        title = block === 'socials' ? 'Links' : 'Buttons';
      } else if (block === 'social' || block === 'button') {
        const items = block === 'social' ? c.links : c.buttons;
        const index = indexOf(context.url.searchParams, items.length);
        if (index < 0) return json({ error: 'Unknown item' }, { status: 404 });
        const item = items[index];
        if (!item) return json({ error: 'Unknown item' }, { status: 404 });
        if (context.url.searchParams.get('card') === '1') {
          // The item as it sits inside the card row: one linkable image.
          const piece =
            block === 'button'
              ? buttonPieceBlock(c.buttons, index, p, c.iconFill)
              : linkPieceBlock(c.links, index, p, {
                  ...c.socials,
                  iconFill: c.iconFill,
                });
          if (!piece) {
            return json(
              { error: block === 'button' ? 'No such button' : 'No such link' },
              { status: 404 },
            );
          }
          drawing = piece;
        } else {
          drawing =
            block === 'social'
              ? socialBlock(item as never, p, index, c.iconFill)
              : buttonBlock(item as never, p, index, c.iconFill);
        }
        title = item.label;
      } else if (block === 'button-cap') {
        const side =
          context.url.searchParams.get('side') === 'r' ? 'right' : 'left';
        const cap = buttonCapBlock(side, p, c.buttons);
        if (!cap) {
          return json(
            { error: 'Buttons do not fit one card' },
            { status: 404 },
          );
        }
        drawing = cap;
        title = '';
      } else if (block === 'link-cap') {
        const side =
          context.url.searchParams.get('side') === 'r' ? 'right' : 'left';
        const cap = linkCapBlock(side, p, c.links, {
          ...c.socials,
          iconFill: c.iconFill,
        });
        if (!cap) {
          return json({ error: 'Links do not fit one card' }, { status: 404 });
        }
        drawing = cap;
        title = '';
      } else {
        const data = await loadReadmeData(c.username);
        if (block === 'hero') {
          drawing = heroBlock(
            c,
            p,
            await loadAvatar(c.username),
            data.name || c.username,
          );
          title = `${c.greeting} ${c.heroName || data.name || c.username}`;
        } else if (block === 'stats') {
          drawing = statsBlock(data, p, {
            title: c.titles.stats,
            labels: c.statsLabels,
            showLanguages: c.showLanguages,
            iconFill: c.iconFill,
          });
          title = c.titles.stats || 'GitHub activity';
        } else if (block === 'streak') {
          drawing = streakBlock(data, p, {
            title: c.titles.streak,
            labels: c.streakLabels,
            iconFill: c.iconFill,
          });
          title = c.titles.streak || 'Streak';
        } else {
          const items = resolveProjects(data, c.projects);
          const index = indexOf(context.url.searchParams, items.length);
          const item = index < 0 ? null : items[index];
          if (!item) return json({ error: 'No such project' }, { status: 404 });
          drawing = projectBlock(
            item.project,
            p,
            index,
            {
              repo: item.project.name,
              icon: item.icon,
              shape: item.shape as never,
            },
            c.iconFill,
          );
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
