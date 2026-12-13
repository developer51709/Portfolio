/**
 * Build the profile README and write it to the profile repository.
 *
 * The README is only a frame around the cards: one `<picture>` per block, so a
 * colour change in the admin page shows up without editing markdown. Saving in
 * the console rewrites the file with the `GITHUB_TOKEN` from the environment.
 */
import { resolveConfig } from './cards/expressive/config.ts';
import {
  loadReadmeData,
  resolveProjects,
  type ReadmeData,
} from './cards/expressive/data.ts';
import {
  W,
  buttonRowLayout,
  linkRowLayout,
} from './cards/expressive/render.ts';
import type { SiteSettings } from './settings.ts';

export const START = '<!-- nyxen:readme:start -->';
export const END = '<!-- nyxen:readme:end -->';

const esc = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function buildReadme(
  origin: string,
  settings: SiteSettings,
  data: ReadmeData | null,
): string {
  const c = resolveConfig(settings, new URLSearchParams());
  const enabled = new Set(c.blocks);

  const cardUrl = (
    block: string,
    theme: string,
    params: Record<string, string> = {},
  ): string =>
    `${origin}/api/readme/${block}?${new URLSearchParams({ ...params, theme }).toString()}`;

  // One line on purpose: GitHub's Markdown parser breaks a `<picture>` that
  // spans lines when it sits inside an `<a>`, which drops the dark source.
  const picture = (
    block: string,
    alt: string,
    width = '100%',
    params: Record<string, string> = {},
  ): string =>
    `<picture><source media="(prefers-color-scheme: dark)" srcset="${cardUrl(block, 'dark', params)}"><img src="${cardUrl(block, 'light', params)}" width="${width}" alt="${esc(alt)}"></picture>`;

  // Image widths as a percentage of the 840px card, floored like the buttons so
  // a row of pieces never spills past 100%.
  const pct = (width: number): string =>
    `${(Math.floor((width / W) * 100000) / 1000).toFixed(3)}%`;

  const parts: string[] = [];
  // The saved order is the README order; duplicates are dropped.
  for (const id of [...new Set(c.blocks)]) {
    if (!enabled.has(id)) continue;
    if (id === 'hero') {
      parts.push(
        picture(
          'hero',
          `${c.greeting} ${c.heroName || data?.name || c.username}`,
        ),
      );
    }
    if (id === 'socials') {
      const items = c.links;
      if (items.length) {
        const layout = linkRowLayout(items, c.socials.variant);
        if (c.socials.card && layout.fits) {
          // Split like the buttons card: a left cap, one image per link in its
          // own anchor, then a right cap. Each link is clickable.
          const row: string[] = [
            picture('link-cap', '', pct(layout.cap), { side: 'l' }),
          ];
          items.forEach((item, index) => {
            row.push(
              `<a href="${esc(item.url)}">${picture('social', item.label, pct(layout.widths[index] ?? 0), { i: String(index), card: '1' })}</a>`,
            );
          });
          row.push(picture('link-cap', '', pct(layout.cap), { side: 'r' }));
          parts.push(row.join(''));
        } else {
          parts.push(
            items
              .map(
                (item, index) =>
                  `<a href="${esc(item.url)}">${picture('social', item.label, 'auto', { i: String(index) })}</a>`,
              )
              .join('&nbsp;'),
          );
        }
      }
    }
    if (id === 'about') parts.push(picture('about', 'About me'));
    if (id === 'stack') parts.push(picture('stack', 'Tech stack'));
    if (id === 'projects' && data) {
      const cards = resolveProjects(data, c.projects).map(
        (item, index) =>
          `<a href="${esc(item.project.url)}">${picture('project', item.project.name, '49%', { i: String(index) })}</a>`,
      );
      for (let index = 0; index < cards.length; index += 2) {
        parts.push(cards.slice(index, index + 2).join('&nbsp;'));
      }
    }
    if (id === 'stats') parts.push(picture('stats', 'GitHub activity'));
    if (id === 'streak') parts.push(picture('streak', 'Streak'));
    if (id === 'wave') parts.push(picture('wave', ''));
    if (id === 'buttons') {
      const items = c.buttons;
      const layout = buttonRowLayout(items);
      if (items.length) {
        if (!c.buttonsCard || !layout.fits) {
          parts.push(
            items
              .map(
                (item, index) =>
                  `<a href="${esc(item.url)}">${picture('button', item.label, 'auto', { i: String(index) })}</a>`,
              )
              .join('&nbsp;&nbsp;'),
          );
        } else {
          // The card is split so each button keeps its own link: a left cap,
          // one image per button and a right cap, all on one line.
          const row: string[] = [
            picture('button-cap', '', pct(layout.cap), { side: 'l' }),
          ];
          items.forEach((item, index) => {
            row.push(
              `<a href="${esc(item.url)}">${picture('button', item.label, pct(layout.widths[index] ?? 0), { i: String(index), card: '1' })}</a>`,
            );
          });
          row.push(picture('button-cap', '', pct(layout.cap), { side: 'r' }));
          parts.push(row.join(''));
        }
      }
    }
  }

  const host = new URL(origin).host;
  parts.push(
    `<sub>Live cards from <a href="${origin}">${host}</a>. The look follows the GitHub light or dark theme.</sub>`,
  );

  return `${START}\n<div align="center">\n\n${parts.join('\n\n')}\n\n</div>\n${END}\n`;
}

export interface PublishResult {
  updated: boolean;
  repo: string | null;
  url?: string;
  error?: string;
}

interface GithubFile {
  sha?: string;
  content?: string;
}

function github(
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'sorenthedev-readme',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

function reason(status: number, repo: string): string {
  if (status === 401) return 'GITHUB_TOKEN was rejected';
  if (status === 403) return `The token cannot write to ${repo}`;
  if (status === 404)
    return `${repo} does not exist or the token cannot see it`;
  return `GitHub answered ${status} for ${repo}`;
}

async function readFile(
  token: string,
  repo: string,
  path: string,
): Promise<{ sha?: string; content: string } | null> {
  const response = await github(token, `/repos/${repo}/contents/${path}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(reason(response.status, repo));
  const body = (await response.json().catch(() => ({}))) as GithubFile;
  return {
    sha: body.sha,
    content: body.content
      ? Buffer.from(body.content, 'base64').toString('utf8')
      : '',
  };
}

async function writeFile(
  token: string,
  repo: string,
  path: string,
  content: string,
  message: string,
  sha?: string,
): Promise<void> {
  const response = await github(token, `/repos/${repo}/contents/${path}`, {
    method: 'PUT',
    body: JSON.stringify({
      message,
      content: Buffer.from(content, 'utf8').toString('base64'),
      ...(sha ? { sha } : {}),
    }),
  });
  if (!response.ok) throw new Error(reason(response.status, repo));
}

/** Replace the generated section, or append it when the marker is gone. */
function merge(current: string, generated: string): string {
  const start = current.indexOf(START);
  const end = current.indexOf(END);
  if (start === -1) return generated;
  if (end === -1) return `${current.slice(0, start).trimEnd()}\n\n${generated}`;
  return (
    `${current.slice(0, start).trimEnd()}\n\n${generated}${current
      .slice(end + END.length)
      .replace(/^\n+/, '\n')}`.trimEnd() + '\n'
  );
}

/**
 * Write the README to `${login}/${login}` (or `PROFILE_REPO`).
 *
 * The old README is copied to `README.previous.md` once, so the first save can
 * always be undone.
 */
export async function publishReadme(
  origin: string,
  settings: SiteSettings,
): Promise<PublishResult> {
  const token = process.env.GITHUB_TOKEN ?? '';
  if (!token) {
    return { updated: false, repo: null, error: 'GITHUB_TOKEN is not set' };
  }

  let repo: string | null = null;
  try {
    const me = await github(token, '/user');
    if (!me.ok) throw new Error(reason(me.status, 'GitHub'));
    const user = (await me.json()) as { login?: string };
    const login = (user.login ?? '').trim();
    if (!login) throw new Error('GitHub did not return a login for the token');

    repo = (process.env.PROFILE_REPO ?? `${login}/${login}`).trim();
    const data = await loadReadmeData(login).catch(() => null);
    const generated = buildReadme(origin, settings, data);

    const current = await readFile(token, repo, 'README.md');
    let next = generated;
    if (current?.content.includes(START)) {
      next = merge(current.content, generated);
    } else if (current?.content.trim()) {
      const backup = await readFile(token, repo, 'README.previous.md');
      if (!backup) {
        await writeFile(
          token,
          repo,
          'README.previous.md',
          current.content,
          'Keep the README from before the cards',
        );
      }
    }

    if (current?.content === next) {
      return { updated: false, repo, url: `https://github.com/${repo}` };
    }

    await writeFile(
      token,
      repo,
      'README.md',
      next,
      'Update the profile cards',
      current?.sha,
    );
    return { updated: true, repo, url: `https://github.com/${repo}` };
  } catch (error) {
    return {
      updated: false,
      repo,
      error:
        error instanceof Error ? error.message : 'Could not update the README',
    };
  }
}
