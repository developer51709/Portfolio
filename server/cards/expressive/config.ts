/**
 * Turn the saved README settings (plus preview query overrides) into the config
 * every block draws from.
 *
 * The admin page passes its unsaved values as query parameters, so the preview
 * comes from the same renderer as the README image.
 */
import type { ProfileCardSettings, SiteSettings } from '../../settings.ts';
import { SOCIALS_FILLS, type CardFill } from '../../settings.ts';
import {
  cardButtons,
  cardLinks,
  linkButtons,
  socialLinkItems,
} from './links.ts';
import {
  BLOCKS,
  PICKER_ICONS,
  PROJECT_ICONS,
  type BlockId,
  type CardConfig,
  type CardItem,
  type LinkButton,
  type LinkItem,
  type ProjectChoice,
  type StackGroup,
} from './render.ts';
import type { SchemeName, ShapeName } from './types.ts';

const USERNAME = 'developer51709';
const DEFAULT_SEED = '#4f7cff';
const HEX = /^#[0-9a-fA-F]{6}$/;
const SCHEMES: readonly SchemeName[] = [
  'tonalSpot',
  'vibrant',
  'expressive',
  'fidelity',
  'monochrome',
];
const SHAPES: readonly ShapeName[] = [
  'cookie',
  'cookie12',
  'clover',
  'sunny',
  'flower',
  'pill',
  'soft',
  'gem',
];

export const DEFAULT_ABOUT: CardItem[] = [
  { icon: 'person', label: 'Full-stack developer' },
  { icon: 'code', label: 'Discord infrastructure' },
  { icon: 'palette', label: 'Automation' },
];
export const DEFAULT_CHIPS: CardItem[] = [
  { icon: 'location_on', label: 'Earth' },
  { icon: 'code', label: 'TypeScript · Python' },
];
export const DEFAULT_STACK = ['TypeScript', 'React', 'Node.js', 'Python'];

/** `icon~label~url` from the admin preview. */
function cardLink(value: string): LinkItem {
  const first = value.indexOf('~');
  const second = value.indexOf('~', first + 1);
  const icon = first < 0 ? '' : value.slice(0, first).trim();
  const label =
    first < 0
      ? value
      : second < 0
        ? value.slice(first + 1)
        : value.slice(first + 1, second);
  return {
    icon: PICKER_ICONS.includes(icon) ? icon : '',
    label: label.trim().slice(0, 60),
    url: (second < 0 ? '' : value.slice(second + 1)).trim().slice(0, 200),
  };
}

/** `icon~label~url~style` from the admin preview. */
function cardButton(value: string): LinkButton {
  const parts = value.split('~');
  const styled = parts.length > 3;
  const icon = (parts[0] ?? '').trim();
  return {
    icon: PICKER_ICONS.includes(icon) ? icon : '',
    label: (parts[1] ?? '').trim().slice(0, 40),
    url: (styled ? parts.slice(2, -1) : parts.slice(2))
      .join('~')
      .trim()
      .slice(0, 200),
    style:
      (parts[parts.length - 1] ?? '').trim() === 'tonal' ? 'tonal' : 'filled',
  };
}

/** `icon~label` from the admin preview. */
function cardItem(value: string): CardItem {
  const cut = value.indexOf('~');
  const icon = cut < 0 ? '' : value.slice(0, cut).trim();
  const label = (cut < 0 ? value : value.slice(cut + 1)).trim();
  return {
    icon: PICKER_ICONS.includes(icon) ? icon : '',
    label: label.slice(0, 60),
  };
}

function list(value: string | null, fallback: string[], max: number): string[] {
  if (!value) return fallback;
  return value
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, max);
}

/** One `p0=repo,icon,shape` query value for the admin preview. */
function projectChoice(value: string | null): ProjectChoice | null {
  if (value === null) return null;
  const [repo = '', icon = '', shape = ''] = value.split(',');
  return {
    repo: repo.trim().slice(0, 100),
    icon: PROJECT_ICONS.includes(icon.trim()) ? icon.trim() : '',
    shape: SHAPES.includes(shape.trim() as ShapeName)
      ? (shape.trim() as ShapeName)
      : '',
  };
}

function savedChoice(entry: ProjectChoice | undefined): ProjectChoice {
  if (!entry) return { repo: '', icon: '', shape: '' };
  return {
    repo: entry.repo,
    icon: PROJECT_ICONS.includes(entry.icon) ? entry.icon : '',
    shape: SHAPES.includes(entry.shape as ShapeName) ? entry.shape : '',
  };
}

export function resolveConfig(
  settings: SiteSettings,
  query: URLSearchParams,
): CardConfig {
  const saved: ProfileCardSettings = settings.profileCard;
  const seedValue = (settings.appearance?.seed ?? '').trim();
  const schemeValue = (query.get('scheme') ?? saved.scheme).trim();
  const shapeValue = (query.get('shape') ?? saved.avatarShape).trim();
  const themeValue = (query.get('theme') ?? saved.theme).trim();
  const blocks = list(
    query.get('blocks'),
    [] as string[],
    BLOCKS.length,
  ).filter((id): id is BlockId => (BLOCKS as string[]).includes(id));
  const projects: ProjectChoice[] = [0, 1, 2, 3].map(
    (index) =>
      projectChoice(query.get(`p${index}`)) ??
      savedChoice(saved.projects[index]),
  );
  const text = (name: string, savedValue: string, max: number): string =>
    (query.get(name) ?? savedValue).trim().slice(0, max);
  const flag = (name: string, fallback: boolean): boolean => {
    const value = query.get(name);
    if (value === null) return fallback;
    return value !== '0' && value !== 'false';
  };
  const labels = (
    name: string,
    savedLabels: string[],
    count: number,
  ): string[] => {
    const raw = query.get(name);
    const items = raw === null ? savedLabels : raw.split('|');
    return Array.from({ length: count }, (_, index) =>
      (items[index] ?? '').trim().slice(0, 24),
    );
  };
  const fill = (query.get('sf') ?? saved.socialsFill).trim();
  const chips = (
    query.has('chip')
      ? query.getAll('chip').map(cardItem)
      : saved.chips.length
        ? saved.chips
        : DEFAULT_CHIPS
  )
    .filter((item) => item.label)
    .slice(0, 3);
  const about = (
    query.has('about')
      ? (query.get('about') ?? '').split('|').map(cardItem)
      : saved.about.length
        ? saved.about
        : DEFAULT_ABOUT
  )
    .filter((item) => item.label)
    .slice(0, 8);
  // The link list has no saved fallback when the preview sent its own rows, so
  // clearing every row in the admin page shows an empty card.
  const linkRows: LinkItem[] = query.has('lk')
    ? query
        .getAll('lk')
        .map(cardLink)
        .filter((item) => item.label)
    : saved.links.length
      ? saved.links
      : socialLinkItems(settings);
  // Same rule as the links card: the preview rows win, then the saved list,
  // then the website from the Socials page for older profiles.
  const buttonRows: LinkButton[] = query.has('bt')
    ? query.getAll('bt').map(cardButton)
    : saved.buttons.length
      ? saved.buttons
      : linkButtons(settings);
  const stackGroups: StackGroup[] = query.has('sg')
    ? query.getAll('sg').map((value) => {
        const cut = value.indexOf('~');
        const title = cut < 0 ? '' : value.slice(0, cut).trim();
        const rest = cut < 0 ? value : value.slice(cut + 1);
        return {
          title: title.slice(0, 24),
          items: rest
            .split(',')
            .map((item) => item.trim().slice(0, 40))
            .filter(Boolean)
            .slice(0, 14),
        };
      })
    : saved.stackGroups;

  return {
    seed: HEX.test(seedValue) ? seedValue.toLowerCase() : DEFAULT_SEED,
    scheme: SCHEMES.includes(schemeValue as SchemeName)
      ? (schemeValue as SchemeName)
      : 'tonalSpot',
    avatarShape: SHAPES.includes(shapeValue as ShapeName)
      ? (shapeValue as ShapeName)
      : 'cookie12',
    heroName: text('name', saved.heroName, 32),
    typing: flag('typing', saved.typing),
    greeting:
      (query.get('greeting') ?? saved.greeting).trim().slice(0, 40) ||
      "Hi, I'm",
    subtitle:
      (query.get('subtitle') ?? saved.subtitle).trim().slice(0, 140) ||
      'I build interfaces and small useful tools.',
    chips,
    about,
    stackGroups,
    links: cardLinks(linkRows),
    buttons: cardButtons(buttonRows),
    iconFill: flag('ifill', saved.iconFill),
    stack: list(
      query.get('stack'),
      saved.stack.length ? saved.stack : DEFAULT_STACK,
      10,
    ),
    blocks: blocks.length
      ? blocks
      : saved.blocks.length
        ? saved.blocks
        : [...BLOCKS],
    projects,
    titles: {
      about: text('atitle', saved.aboutTitle, 40),
      stack: text('stitle', saved.stackTitle, 40),
      stats: text('gtitle', saved.statsTitle, 40),
      streak: text('ktitle', saved.streakTitle, 40),
    },
    statsLabels: labels('slabels', saved.statsLabels, 4) as [
      string,
      string,
      string,
      string,
    ],
    showLanguages: flag('langs', saved.showLanguages),
    streakLabels: labels(
      'streaklabels',
      [saved.streakCurrent, saved.streakLongest],
      2,
    ) as [string, string],
    socials: {
      variant:
        (query.get('sv') ?? saved.socialsVariant) === 'icon' ? 'icon' : 'chip',
      fill: SOCIALS_FILLS.includes(fill as never)
        ? (fill as CardFill)
        : 'tonal',
      shape: SHAPES.includes(
        (query.get('ss') ?? saved.socialsShape) as ShapeName,
      )
        ? ((query.get('ss') ?? saved.socialsShape) as ShapeName)
        : 'cookie12',
      card: flag('scard', saved.socialsCard),
    },
    buttonsCard: flag('bcard', saved.buttonsCard),
    motion: flag('motion', saved.motion),
    showStats: flag('stats', saved.showStats),
    theme: themeValue === 'light' ? 'light' : 'dark',
    username:
      query.get('username')?.trim() ||
      settings.github.username.trim() ||
      USERNAME,
  };
}

export function isBlock(value: string): value is BlockId {
  return (BLOCKS as string[]).includes(value);
}
